#!/bin/sh
# Runs INSIDE the Baikal container (prepare.sh pipes it to `sh -s`).
# Replaces Baikal's interactive install step: writes config/baikal.yaml,
# creates the SQLite schema shipped with Baikal and seeds the lab users and
# calendars. Idempotent. Credentials arrive as CALDAV_LAB_* variables.
set -eu

root=/var/www/baikal
cfg="$root/config/baikal.yaml"
db="$root/Specific/db/db.sqlite"
realm="$CALDAV_LAB_BAIKAL_REALM"

hex_md5() { printf '%s' "$1" | md5sum | cut -d' ' -f1; }
hex_sha256() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }
sql_quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"; }

version=$(sed -n 's/^define("BAIKAL_VERSION", "\([^"]*\)");.*/\1/p' "$root/Core/Distrib.php")
[ -n "$version" ] || { echo "cannot read BAIKAL_VERSION" >&2; exit 1; }

mkdir -p "$(dirname "$db")"
admin_hash=$(hex_sha256 "admin:$realm:$CALDAV_LAB_BAIKAL_ADMIN_PASSWORD")
# A stable key keeps the file identical across runs; it only signs lab
# admin sessions.
encryption_key=$(hex_md5 "caldav-lab:$CALDAV_LAB_BAIKAL_ADMIN_PASSWORD")
cat > "$cfg" <<YAML
system:
  configured_version: '$version'
  timezone: 'UTC'
  card_enabled: false
  cal_enabled: true
  dav_auth_type: 'Basic'
  admin_passwordhash: '$admin_hash'
  failed_access_message: 'user %u authentication failure for Baikal'
  auth_realm: '$realm'
  base_uri: ''
  invite_from: 'baikal@caldav-lab.test'
database:
  backend: 'sqlite'
  sqlite_file: '$db'
  mysql_host: ''
  mysql_dbname: ''
  mysql_username: ''
  mysql_password: ''
  pgsql_host: ''
  pgsql_dbname: ''
  pgsql_username: ''
  pgsql_password: ''
  encryption_key: '$encryption_key'
YAML

if ! sqlite3 "$db" "SELECT 1 FROM users LIMIT 1;" >/dev/null 2>&1; then
  sqlite3 "$db" < "$root/Core/Resources/Db/SQLite/db.sql"
fi

# user principal: seed_user <name> <password> <email> <display name>
seed_user() {
  digest=$(hex_md5 "$1:$realm:$2")
  sqlite3 "$db" <<SQL
INSERT INTO users (username, digesta1) VALUES ($(sql_quote "$1"), '$digest')
  ON CONFLICT(username) DO UPDATE SET digesta1 = excluded.digesta1;
INSERT INTO principals (uri, email, displayname)
  VALUES ($(sql_quote "principals/$1"), $(sql_quote "$3"), $(sql_quote "$4"))
  ON CONFLICT(uri) DO UPDATE SET email = excluded.email, displayname = excluded.displayname;
SQL
}

# seed_calendar <user> <uri> <display name> <components>
seed_calendar() {
  owner=$(sql_quote "principals/$1")
  uri=$(sql_quote "$2")
  sqlite3 "$db" <<SQL
BEGIN;
INSERT INTO calendars (synctoken, components)
  SELECT 1, $(sql_quote "$4")
  WHERE NOT EXISTS (SELECT 1 FROM calendarinstances WHERE principaluri = $owner AND uri = $uri);
INSERT INTO calendarinstances
  (calendarid, principaluri, access, displayname, uri, description, calendarorder, calendarcolor, transparent, share_invitestatus)
  SELECT (SELECT max(id) FROM calendars), $owner, 1, $(sql_quote "$3"), $uri, '', 0, '', 0, 2
  WHERE NOT EXISTS (SELECT 1 FROM calendarinstances WHERE principaluri = $owner AND uri = $uri);
COMMIT;
SQL
}

seed_user "$CALDAV_LAB_ALICE_USER" "$CALDAV_LAB_ALICE_PASSWORD" "$CALDAV_LAB_ALICE_EMAIL" "Alice Lab"
seed_user "$CALDAV_LAB_BOB_USER" "$CALDAV_LAB_BOB_PASSWORD" "$CALDAV_LAB_BOB_EMAIL" "Bob Lab"
for u in "$CALDAV_LAB_ALICE_USER" "$CALDAV_LAB_BOB_USER"; do
  seed_calendar "$u" personal "Personal" "VEVENT"
done
seed_calendar "$CALDAV_LAB_ALICE_USER" tasks "Tasks" "VTODO"

# php-fpm runs as nginx and Baikal requires a writable config and database.
chown -R nginx:nginx "$root/config" "$root/Specific"
echo "baikal: configured $version, users and calendars seeded"
