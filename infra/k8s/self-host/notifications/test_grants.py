"""Check upstream notification queries and grants on disposable PostgreSQL."""

import argparse
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit
from uuid import uuid4


ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[3]
NOTIFICATION_REPO = REPO / "crates/notification/src/outbound/repository.rs"
CHANNEL_GRANTS = ROOT.parent / "connections/channel-writer-grants.sql"
STORAGE_GRANTS = ROOT.parent / "storage-api/runtime/grants.sql"
VIEWER = "macro|reader@example.com"
OTHER = "macro|other@example.com"
NONRECIPIENT = "macro|nonrecipient@example.test"


def repository_query(repo, method):
    # SQLx's alias extensions only supply Rust type/name information.
    source = re.split(rf"^    async fn {method}(?:\(|<)", repo.read_text(), maxsplit=1, flags=re.M)[1]
    query = source.split('r#"', 1)[1].split('"#', 1)[0]
    return re.sub(r' AS "(?P<name>[a-z_]+)[!?]?(?:: [^"]+)?"', r' AS \1', query, flags=re.I)


def run(dsn, scripts, repo):
    tag = uuid4().hex
    storage_role = "notif_fixture_storage_" + tag
    rest_role = "notif_fixture_rest_" + tag
    notif = str(uuid4())
    channel = str(uuid4())

    def psql(*args, sql=None, login=None, ok=True):
        command = ["psql", "-XqAt", "--set", "ON_ERROR_STOP=1"]
        if login is not None:
            command.extend(["--username", login])
        result = subprocess.run(
            [*command, dsn, *args],
            input=sql,
            encoding="utf-8",
            capture_output=True,
            check=False,
        )
        if ok and result.returncode:
            raise AssertionError(result.stderr)
        if not ok and (result.returncode == 0 or "permission denied" not in result.stderr):
            raise AssertionError("Expected PostgreSQL to deny this operation")
        return result.stdout.strip()

    psql(sql=f"CREATE ROLE {storage_role} NOINHERIT LOGIN; CREATE ROLE {rest_role} NOINHERIT LOGIN;")
    try:
        psql("-v", f"storage_role={storage_role}", "-f", STORAGE_GRANTS)
        psql("-v", f"storage_role={storage_role}", "-f", scripts / "storage-grants.sql")
        psql("-v", f"storage_role={storage_role}", "-f", CHANNEL_GRANTS)
        psql("-v", f"notification_role={rest_role}", "-f", scripts / "rest-grants.sql")
        psql(login=storage_role, sql=f"""
            INSERT INTO comms_channels (id, name, owner_id, channel_type)
            VALUES ('{channel}', 'Private notification fixture', '{OTHER}', 'private');
            INSERT INTO comms_channel_participants (channel_id, user_id, role)
            VALUES ('{channel}', '{VIEWER}', 'member'), ('{channel}', '{OTHER}', 'owner');
            INSERT INTO notification
                (id, event_item_id, event_item_type, notification_event_type, metadata, service_sender,
                 publication_complete)
            VALUES ('{notif}', '{channel}', 'channel', 'channel_mention',
                    '{{"message_content":"private fixture message"}}', 'notification', false)
            ON CONFLICT (id) DO NOTHING;
            INSERT INTO user_notification
                (notification_id, user_id, event_item_id, event_item_type, notification_event_type)
            VALUES ('{notif}', '{VIEWER}', '{channel}', 'channel', 'channel_mention'),
                   ('{notif}', '{OTHER}', '{channel}', 'channel', 'channel_mention');
            UPDATE notification SET publication_complete = true WHERE id = '{notif}';
        """)

        # These are the actual detail query and the list builder's SQL prefix.
        detail_query = repository_query(repo, "get_user_notification_by_id")
        list_prefix = repo.read_text().split("let mut builder = QueryBuilder::new(", 1)[1]
        list_query = list_prefix.split('r#"', 1)[1].split('"#', 1)[0]
        list_query += """$1 AND un.deleted_at IS NULL AND un.state = 'unseen'
                       ORDER BY un.created_at DESC, un.notification_id DESC LIMIT 1"""

        def detail(viewer, notification_id=notif, login=rest_role):
            return psql(login=login, sql=f"""
                PREPARE detail(text, uuid) AS {detail_query};
                EXECUTE detail('{viewer}', '{notification_id}');
            """)

        def latest(viewer, login=rest_role):
            return psql(login=login, sql=f"""
                PREPARE latest(text) AS {list_query};
                EXECUTE latest('{viewer}');
            """)

        assert "private fixture message" in detail(VIEWER)
        assert "private fixture message" in latest(VIEWER)
        assert f"|{notif}|{channel}|channel|f|unseen|" in detail(VIEWER)
        mark_done = repository_query(repo, "mark_notifications_done")

        def complete(viewer, notification_id, login):
            return psql(login=login, sql=f"""
                PREPARE mark_done(text, uuid[], bool) AS {mark_done};
                EXECUTE mark_done('{viewer}', ARRAY['{notification_id}']::uuid[], true);
            """)

        done = complete(VIEWER, notif, storage_role)
        assert done.startswith(f"{VIEWER}|{notif}|{channel}|channel|")
        assert f"|{notif}|{channel}|channel|f|done|" in detail(VIEWER)
        assert f"|{notif}|{channel}|channel|f|unseen|" in detail(OTHER)

        mark_seen = repository_query(repo, "mark_notifications_seen")
        seen = psql(login=rest_role, sql=f"""
            PREPARE mark_seen(text, uuid[]) AS {mark_seen};
            EXECUTE mark_seen('{OTHER}', ARRAY['{notif}']::uuid[]);
        """)
        assert f"|{notif}|{channel}|channel|f|seen|" in seen

        reopen = repository_query(repo, "reopen_notifications")
        reopened = psql(login=storage_role, sql=f"""
            PREPARE reopen(text, uuid[], uuid[]) AS {reopen};
            EXECUTE reopen('{VIEWER}', ARRAY['{notif}']::uuid[], ARRAY['{notif}']::uuid[]);
        """)
        assert reopened.startswith(f"{VIEWER}|{notif}|{channel}|channel|")
        assert f"|{notif}|{channel}|channel|f|unseen|" in detail(VIEWER)

        psql(login=storage_role, sql=f"""
            DELETE FROM comms_channel_participants
            WHERE channel_id = '{channel}' AND user_id = '{VIEWER}';
        """)
        for role in (storage_role, rest_role):
            assert "private fixture message" in detail(VIEWER, login=role)
            assert f"|{notif}|{channel}|channel|f|unseen|" in latest(VIEWER, role)
            assert not detail(NONRECIPIENT, login=role)
            assert not complete(NONRECIPIENT, notif, role)
        assert complete(VIEWER, notif, rest_role).startswith(f"{VIEWER}|{notif}|{channel}|channel|")
        assert f"|{notif}|{channel}|channel|f|seen|" in detail(OTHER)
        psql(login=storage_role, sql=f"UPDATE user_notification SET user_id = '{OTHER}';", ok=False)
        for sql in (
            "INSERT INTO user_notification (user_id) VALUES ('bogus');",
            "UPDATE notification SET publication_complete = false;",
            "DELETE FROM notification;",
            "SELECT left_at FROM comms_channel_participants;",
            "SELECT * FROM notification_user_device_registration;",
        ):
            psql(login=rest_role, sql=sql, ok=False)
        print("PostgreSQL: list, detail and state changes preserve delivered notifications for their recipients.")
    finally:
        psql(sql=f"""
            DELETE FROM notification WHERE id = '{notif}';
            DELETE FROM comms_channels WHERE id = '{channel}';
            DROP OWNED BY {storage_role}, {rest_role};
            DROP ROLE {storage_role}, {rest_role};
        """)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture_dsn", help="Disposable migrated loopback PostgreSQL database")
    parser.add_argument("--repository", type=Path, default=NOTIFICATION_REPO)
    args = parser.parse_args()
    url = urlsplit(args.fixture_dsn)
    if url.hostname not in ("127.0.0.1", "::1") or url.path != "/collaboration_test" or url.username:
        parser.error("Use a disposable loopback database named collaboration_test without a DSN username; set PGUSER")
    run(args.fixture_dsn, ROOT, args.repository)
