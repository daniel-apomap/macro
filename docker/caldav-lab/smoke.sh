#!/bin/sh
# Proves the seeded lab speaks the CalDAV the client relies on and prints the
# observed facts (copy them into README.md). Writes only to the lab.
# Run after prepare.sh. Exit status is non-zero on the first failed check.
set -eu
lab_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
. "$lab_dir/common.sh"

alice="$CALDAV_LAB_ALICE_USER:$CALDAV_LAB_ALICE_PASSWORD"
bob="$CALDAV_LAB_BOB_USER:$CALDAV_LAB_BOB_PASSWORD"
xml='Content-Type: application/xml; charset=utf-8'
ics='Content-Type: text/calendar; charset=utf-8'
run_id=$(date +%s)$$

# http <user:password | -> <method> <url> [curl args...]
# Sets STATUS, HEADERS and BODY (CRs removed). No temp files, no redirects.
# "-" sends no credentials.
http() {
  creds=$1 method=$2 url=$3
  shift 3
  if [ "$creds" = - ]; then
    resp=$(curl -sS -i -X "$method" "$@" "$url" | tr -d '\r')
  else
    resp=$(curl -sS -i -u "$creds" -X "$method" "$@" "$url" | tr -d '\r')
  fi
  STATUS=$(printf '%s\n' "$resp" | sed -n '1s/^HTTP\/[0-9.]* \([0-9][0-9]*\).*/\1/p')
  HEADERS=$(printf '%s\n' "$resp" | sed '/^$/q')
  BODY=$(printf '%s\n' "$resp" | sed '1,/^$/d')
}
header() { printf '%s\n' "$HEADERS" | grep -i "^$1:" | head -n1 | sed 's/^[^:]*:[[:space:]]*//'; }
# Text of the first <prefix:name>text</prefix:name> in BODY.
elem_text() {
  printf '%s' "$BODY" | tr -d '\n' |
    sed -n "s/.*<\([^>/: ]*:\)\{0,1\}$1>\([^<][^<]*\)<\/\([^>/: ]*:\)\{0,1\}$1>.*/\2/p" | head -n1
}
# First href inside <prefix:name>.
prop_href() {
  printf '%s' "$BODY" | tr -d '\n' |
    sed -n "s/.*<\([^>/: ]*:\)\{0,1\}$1>[[:space:]]*<[^>]*href>\([^<]*\)<.*/\2/p" | head -n1
}
expect() { # <allowed statuses separated by |> <what>
  case "|$1|" in *"|$STATUS|"*) ;; *) die "$server: $2: expected $1, got ${STATUS:-none}" ;; esac
}
fact() { printf '  %-34s %s\n' "$1" "$2"; }
yes_no() { if [ -n "$1" ]; then echo yes; else echo no; fi; }

smoke() { # <server> <origin> <principal> <home> <calendar>
  server=$1 origin=$2 principal=$3 home=$4 cal=$5
  echo "== $server ($origin)"

  # 1. /.well-known/caldav (no auth) must redirect to the DAV root.
  # Only the path of Location is followed: an absolute Location built by a
  # proxy may name the container port instead of the published one.
  http - GET "$origin/.well-known/caldav"
  case $STATUS in 301|302|303|307|308) ;; *) die "$server: .well-known answered $STATUS" ;; esac
  wk_location=$(header Location)
  fact ".well-known/caldav" "$STATUS -> $wk_location"
  wk_path=$(printf '%s' "$wk_location" | sed 's#^[a-zA-Z][a-zA-Z]*://[^/]*##')
  dav_root=$origin${wk_path:-/}

  # 2. current-user-principal from the redirect target.
  http "$alice" PROPFIND "$dav_root" -H 'Depth: 0' -H "$xml" --data-binary \
    '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>'
  expect 207 "PROPFIND current-user-principal"
  got=$(prop_href current-user-principal)
  [ "$got" = "$principal" ] || die "$server: principal is '$got', expected '$principal'"
  fact "current-user-principal" "$got"

  # 3. calendar-home-set and scheduling URLs from the principal.
  http "$alice" PROPFIND "$origin$principal" -H 'Depth: 0' -H "$xml" --data-binary \
    '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/><c:calendar-user-address-set/><c:schedule-inbox-URL/><c:schedule-outbox-URL/></d:prop></d:propfind>'
  expect 207 "PROPFIND principal"
  got=$(prop_href calendar-home-set)
  [ "$got" = "$home" ] || die "$server: calendar home is '$got', expected '$home'"
  fact "calendar-home-set" "$got"
  fact "calendar-user-address-set" "$(prop_href calendar-user-address-set)"
  fact "schedule-inbox-URL" "$(yes_no "$(prop_href schedule-inbox-URL)")"

  # 4. DAV classes on the calendar.
  http "$alice" OPTIONS "$origin$cal"
  expect "200|204" "OPTIONS calendar"
  dav=$(header DAV)
  fact "DAV header" "$dav"
  case $dav in *calendar-auto-schedule*) auto=yes ;; *) auto=no ;; esac
  fact "calendar-auto-schedule in DAV" "$auto"

  # 5. Collection properties.
  http "$alice" PROPFIND "$origin$cal" -H 'Depth: 0' -H "$xml" --data-binary \
    '<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:prop><cs:getctag/><d:sync-token/><d:supported-report-set/></d:prop></d:propfind>'
  expect 207 "PROPFIND calendar"
  fact "getctag" "$(yes_no "$(elem_text getctag)")"
  fact "sync-token property" "$(yes_no "$(elem_text sync-token)")"
  case $BODY in *sync-collection*) sc=yes ;; *) sc=no ;; esac
  fact "sync-collection in report set" "$sc"
  case $BODY in *calendar-multiget*) mg=yes ;; *) mg=no ;; esac
  fact "calendar-multiget in report set" "$mg"

  # 6. Initial sync-collection.
  sync_body() {
    printf '<d:sync-collection xmlns:d="DAV:"><d:sync-token>%s</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>' "$1"
  }
  http "$alice" REPORT "$origin$cal" -H 'Depth: 1' -H "$xml" --data-binary "$(sync_body '')"
  expect 207 "REPORT sync-collection (initial)"
  token=$(elem_text sync-token)
  [ -n "$token" ] || die "$server: sync-collection returned no sync-token"
  fact "sync-collection initial" "207, token present"

  # 7. Create with If-None-Match: *.
  uid="caldav-lab-smoke-$run_id"
  href="$cal$uid.ics"
  http "$alice" PUT "$origin$href" -H "$ics" -H 'If-None-Match: *' --data-binary "$(ics_event "$uid" 'Smoke one')"
  expect "201|204" "PUT create"
  put_etag=$(header ETag)
  fact "PUT create" "$STATUS"
  fact "ETag on PUT" "${put_etag:-none}"
  case $put_etag in '') strong="n/a (no ETag)" ;; W/*) strong=no ;; *) strong=yes ;; esac
  fact "strong ETag on PUT" "$strong"
  fact "Location on PUT" "$(header Location || true)"
  fact "Schedule-Tag on PUT" "$(header Schedule-Tag || true)"

  # 8. A second create must not overwrite.
  http "$alice" PUT "$origin$href" -H "$ics" -H 'If-None-Match: *' --data-binary "$(ics_event "$uid" 'Smoke clobber')"
  expect 412 "PUT If-None-Match on existing"

  # 9. GET returns the resource and an ETag.
  http "$alice" GET "$origin$href"
  expect 200 "GET"
  etag1=$(header ETag)
  [ -n "$etag1" ] || die "$server: GET returned no ETag"
  case $BODY in *"UID:$uid"*) ;; *) die "$server: GET body lacks UID" ;; esac
  if [ -n "$put_etag" ]; then
    [ "$put_etag" = "$etag1" ] && same=yes || same=no
    fact "PUT ETag equals GET ETag" "$same"
  fi

  # 10. Conditional update with the current ETag.
  http "$alice" PUT "$origin$href" -H "$ics" -H "If-Match: $etag1" --data-binary "$(ics_event "$uid" 'Smoke two')"
  expect "200|201|204" "PUT If-Match current"
  http "$alice" GET "$origin$href"
  expect 200 "GET after update"
  etag2=$(header ETag)
  [ "$etag2" != "$etag1" ] || die "$server: ETag did not change on update"

  # 11. A stale ETag is rejected.
  http "$alice" PUT "$origin$href" -H "$ics" -H "If-Match: $etag1" --data-binary "$(ics_event "$uid" 'Smoke stale')"
  expect 412 "PUT If-Match stale"
  fact "If-Match stale ETag" "$STATUS"

  # 12. Incremental sync lists the change.
  http "$alice" REPORT "$origin$cal" -H 'Depth: 1' -H "$xml" --data-binary "$(sync_body "$token")"
  expect 207 "REPORT sync-collection (incremental)"
  case $BODY in *"$uid.ics"*) ;; *) die "$server: incremental sync misses $uid.ics" ;; esac
  fact "sync-collection incremental" "207, lists the change"

  # 13. Isolation: bob cannot read alice's calendar. sabre/dav (Baikal)
  # answers PROPFIND with 207 and a 403 for every property instead.
  http "$bob" PROPFIND "$origin$cal" -H 'Depth: 0'
  expect "207|403|404" "bob PROPFIND alice's calendar"
  if [ "$STATUS" = 207 ]; then
    case $BODY in *" 200 OK"*) die "$server: bob PROPFIND reads alice's calendar properties" ;; esac
  fi
  fact "other user PROPFIND" "$STATUS"
  http "$bob" GET "$origin$href"
  expect "403|404" "bob GET alice's event"
  fact "other user GET event" "$STATUS"

  # 14. Conditional delete.
  http "$alice" DELETE "$origin$href" -H "If-Match: $etag2"
  expect "200|204" "DELETE If-Match"
  http "$alice" GET "$origin$href"
  expect 404 "GET after DELETE"
  fact "DELETE If-Match" "ok"
}

smoke radicale "$RADICALE_ORIGIN" "/$CALDAV_LAB_ALICE_USER/" "/$CALDAV_LAB_ALICE_USER/" \
  "/$CALDAV_LAB_ALICE_USER/personal/"

# Radicale extras: the read-only and VTODO-only collections.
server=radicale
ro="/$CALDAV_LAB_ALICE_USER/readonly/"
http "$alice" GET "$RADICALE_ORIGIN${ro}readonly-seed.ics"
expect 200 "GET read-only seed"
http "$alice" PUT "$RADICALE_ORIGIN${ro}smoke-$run_id.ics" -H "$ics" -H 'If-None-Match: *' \
  --data-binary "$(ics_event "smoke-$run_id" 'Not allowed')"
expect 403 "PUT into read-only collection"
fact "PUT into read-only collection" "$STATUS"
http "$alice" PROPFIND "$RADICALE_ORIGIN/$CALDAV_LAB_ALICE_USER/tasks/" -H 'Depth: 0' -H "$xml" --data-binary \
  '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:supported-calendar-component-set/></d:prop></d:propfind>'
expect 207 "PROPFIND tasks components"
case $BODY in *VTODO*) ;; *) die "radicale: tasks collection does not declare VTODO" ;; esac
fact "tasks collection components" "VTODO"

smoke baikal "$BAIKAL_ORIGIN" "$BAIKAL_DAV/principals/$CALDAV_LAB_ALICE_USER/" \
  "$BAIKAL_DAV/calendars/$CALDAV_LAB_ALICE_USER/" "$BAIKAL_DAV/calendars/$CALDAV_LAB_ALICE_USER/personal/"

echo "smoke: all checks passed"
