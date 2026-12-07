# Shared helpers for prepare.sh and smoke.sh (POSIX sh, sourced).
. "$lab_dir/lab-vars.sh"

RADICALE_ORIGIN=${CALDAV_LAB_RADICALE_ORIGIN:-http://127.0.0.1:${CALDAV_LAB_RADICALE_PORT:-5232}}
BAIKAL_ORIGIN=${CALDAV_LAB_BAIKAL_ORIGIN:-http://127.0.0.1:${CALDAV_LAB_BAIKAL_PORT:-8081}}
# Baikal's DAV root; Radicale serves DAV at /.
BAIKAL_DAV=/dav.php

lab_compose() {
  (cd "$lab_dir" && docker compose -p caldav-lab -f compose.yaml "$@")
}

die() { echo "error: $*" >&2; exit 1; }

# dav_status <user:password> <method> <url> [curl args...]
# Prints only the HTTP status code; the body is discarded.
dav_status() {
  creds=$1 method=$2 url=$3
  shift 3
  curl -sS -o /dev/null -w '%{http_code}' -u "$creds" -X "$method" "$@" "$url"
}

# wait_http <url>: waits up to 90 s for any HTTP answer.
wait_http() {
  i=0
  while [ "$i" -lt 90 ]; do
    code=$(curl -s -o /dev/null -w '%{http_code}' "$1" || true)
    case $code in 000|"") ;; *) return 0 ;; esac
    i=$((i + 1))
    sleep 1
  done
  die "no HTTP answer from $1 after 90 s (is the lab up?)"
}

# ics_event <uid> <summary>: a minimal VEVENT with CRLF line endings.
ics_event() {
  printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Macro//CalDAV lab//EN\r\nBEGIN:VEVENT\r\nUID:%s\r\nDTSTAMP:20261201T090000Z\r\nDTSTART:20261210T090000Z\r\nDTEND:20261210T100000Z\r\nSUMMARY:%s\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' "$1" "$2"
}

mkcalendar_body() { # <display name> <component>
  printf '<?xml version="1.0" encoding="utf-8"?>
<C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
 <D:set><D:prop>
  <D:displayname>%s</D:displayname>
  <C:supported-calendar-component-set><C:comp name="%s"/></C:supported-calendar-component-set>
 </D:prop></D:set>
</C:mkcalendar>' "$1" "$2"
}
