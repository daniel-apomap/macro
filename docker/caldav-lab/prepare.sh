#!/bin/sh
# Seeds the running CalDAV lab and prints the env for the Rust lab tests.
# Idempotent. Start the lab first:
#   docker compose -p caldav-lab -f docker/caldav-lab/compose.yaml up -d
set -eu
lab_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
. "$lab_dir/common.sh"

alice="$CALDAV_LAB_ALICE_USER:$CALDAV_LAB_ALICE_PASSWORD"
bob="$CALDAV_LAB_BOB_USER:$CALDAV_LAB_BOB_PASSWORD"
admin="$CALDAV_LAB_ADMIN_USER:$CALDAV_LAB_ADMIN_PASSWORD"
xml='Content-Type: application/xml; charset=utf-8'

wait_http "$RADICALE_ORIGIN/"
wait_http "$BAIKAL_ORIGIN/"

# --- Radicale -------------------------------------------------------------
# mkcal <creds> <path> <display name> <component>; 405 = already exists.
mkcal() {
  code=$(dav_status "$1" MKCALENDAR "$RADICALE_ORIGIN$2" -H "$xml" --data-binary "$(mkcalendar_body "$3" "$4")")
  case $code in
    201|405) ;;
    *) die "radicale MKCALENDAR $2 answered $code" ;;
  esac
}
for creds in "$alice" "$bob"; do
  user=${creds%%:*}
  # Any authenticated request creates the principal collection /<user>/.
  code=$(dav_status "$creds" PROPFIND "$RADICALE_ORIGIN/$user/" -H 'Depth: 0')
  [ "$code" = 207 ] || die "radicale principal /$user/ answered $code"
  mkcal "$creds" "/$user/personal/" "Personal" VEVENT
done
mkcal "$alice" "/$CALDAV_LAB_ALICE_USER/tasks/" "Tasks" VTODO
# Read-only for its owner (radicale/rights); created and filled by labadmin.
mkcal "$admin" "/$CALDAV_LAB_ALICE_USER/readonly/" "Read only" VEVENT
code=$(ics_event caldav-lab-readonly-seed "Read-only seed" |
  dav_status "$admin" PUT "$RADICALE_ORIGIN/$CALDAV_LAB_ALICE_USER/readonly/readonly-seed.ics" \
    -H 'Content-Type: text/calendar; charset=utf-8' -H 'If-None-Match: *' --data-binary @-)
case $code in 201|204|412) ;; *) die "radicale seed event answered $code" ;; esac
echo "radicale: users and collections seeded"

# --- Baikal ---------------------------------------------------------------
tr -d '\r' < "$lab_dir/baikal/seed.sh" | lab_compose exec -T \
  -e CALDAV_LAB_BAIKAL_REALM="$CALDAV_LAB_BAIKAL_REALM" \
  -e CALDAV_LAB_BAIKAL_ADMIN_PASSWORD="$CALDAV_LAB_BAIKAL_ADMIN_PASSWORD" \
  -e CALDAV_LAB_ALICE_USER="$CALDAV_LAB_ALICE_USER" \
  -e CALDAV_LAB_ALICE_PASSWORD="$CALDAV_LAB_ALICE_PASSWORD" \
  -e CALDAV_LAB_ALICE_EMAIL="$CALDAV_LAB_ALICE_EMAIL" \
  -e CALDAV_LAB_BOB_USER="$CALDAV_LAB_BOB_USER" \
  -e CALDAV_LAB_BOB_PASSWORD="$CALDAV_LAB_BOB_PASSWORD" \
  -e CALDAV_LAB_BOB_EMAIL="$CALDAV_LAB_BOB_EMAIL" \
  baikal sh -s
for creds in "$alice" "$bob"; do
  user=${creds%%:*}
  code=$(dav_status "$creds" PROPFIND "$BAIKAL_ORIGIN$BAIKAL_DAV/calendars/$user/personal/" -H 'Depth: 0')
  [ "$code" = 207 ] || die "baikal calendar for $user answered $code"
done

# --- Env for the Rust lab tests ------------------------------------------
cat <<ENV

# Host (cargo test on this machine):
CALDAV_LAB=1
ENVIRONMENT=local
CALDAV_TEST_ORIGINS=$RADICALE_ORIGIN,$BAIKAL_ORIGIN
CALDAV_LAB_RADICALE_ORIGIN=$RADICALE_ORIGIN
CALDAV_LAB_BAIKAL_ORIGIN=$BAIKAL_ORIGIN
# In a container on the caldav-net network:
#   CALDAV_TEST_ORIGINS=http://radicale:5232,http://baikal
#   CALDAV_LAB_RADICALE_ORIGIN=http://radicale:5232
#   CALDAV_LAB_BAIKAL_ORIGIN=http://baikal
#   SMTP capture: mailpit:1025, API http://mailpit:8025
CALDAV_LAB_ALICE_USER=$CALDAV_LAB_ALICE_USER
CALDAV_LAB_ALICE_PASSWORD=$CALDAV_LAB_ALICE_PASSWORD
CALDAV_LAB_ALICE_EMAIL=$CALDAV_LAB_ALICE_EMAIL
CALDAV_LAB_BOB_USER=$CALDAV_LAB_BOB_USER
CALDAV_LAB_BOB_PASSWORD=$CALDAV_LAB_BOB_PASSWORD
CALDAV_LAB_BOB_EMAIL=$CALDAV_LAB_BOB_EMAIL
# Radicale paths (principal = calendar home):
#   /alice/  /alice/personal/ (VEVENT)  /alice/tasks/ (VTODO)
#   /alice/readonly/ (VEVENT, read-only for alice, one seeded event)
#   /bob/  /bob/personal/ (VEVENT)
# Baikal paths:
#   principals /dav.php/principals/alice/  /dav.php/principals/bob/
#   homes      /dav.php/calendars/alice/   /dav.php/calendars/bob/
#   /dav.php/calendars/alice/personal/ (VEVENT)  /dav.php/calendars/alice/tasks/ (VTODO)
#   /dav.php/calendars/bob/personal/ (VEVENT)
ENV
