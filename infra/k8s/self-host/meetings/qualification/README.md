# Disposable call qualification

`check_calls.py` uses real LiveKit clients, the rendered nginx gateway, DSS,
Redis, Kafka, PostgreSQL and synthetic workspace sessions. It checks an
ordinary standalone call, chat in both directions, guest identity redaction,
guest departure, last-member archiving and private channel admission. With
`--ringing`, it also requires the real connection gateway and waits for
`meeting_invited` and `meeting_answered` on the member's socket. The check
does not validate the browser's audio cue or page navigation.

Use the [disposable storage fixture](../../storage-api/qualification/README.md)
for roles, MacroDB users and the auth verifier. This probe creates and changes
its own private channel; apply the channel writer and notification grants.
Use the same revision for the binary and the gateway. Configure a local SFU
with room auto-creation off and signed webhooks to the private DSS port.
Render `meetings/` with `meetings/storage`, `storage-api`,
`storage-api/browser-graphql`, `storage-api/route-all`, `connections/browser`
and `notifications`. A ringing check also needs the real `connections` service.
Create the [Kafka startup topics](../../storage-deps/README.md#pilot-checks-and-limits)
before booting DSS. Do not enable provider credentials or real media devices.

To consume a prebuilt local DSS tag, start it as the storage backend of that
disposable Docker network. `DSS_ENV_FILE` and `DSS_SECRET_DIR` must contain
only freshly generated local values, not the pilot's config. The gateway must
resolve `workspace-storage` after this container starts.

```sh
docker run -d --pull=never --name "${FIXTURE_NETWORK}-storage" \
  --network "$FIXTURE_NETWORK" --network-alias workspace-storage \
  --env-file "$DSS_ENV_FILE" \
  --mount "type=bind,source=$DSS_SECRET_DIR,target=/secrets,readonly" "$DSS_IMAGE"
```

Inside that network, install `livekit` (the runtime from the worker's
`requirements-selfhost.txt` is sufficient), `uuid-utils` and `websockets`.
Pass the same origin that the fixture signer verifies. Keep the cookie pipe
private:

```sh
bun session-fixture.mjs cookies |
  python3 check_calls.py http://workspace-gateway:8080 https://workspace.example.test --ringing
```

For the recording profile, add `--capture` on a disposable installation with
the local Egress worker and bucket. This asserts that guests see the pending
status and that a guest, ordinary participant or program cannot start capture. The
two organizer requests must produce one durable attempt. It never requests
transcription. With Egress offline, check the banner reports unconfirmed
capture and leaves join/hangup usable. Repeat with Egress and generated media
to verify `Active`, the late-join notice, and playback.

With the same disposable workspace, repeat with a current admin who did not
start the channel call. Their browser must not show the button before joining.
After they connect, the button appears. Demote them to member or remove their
channel membership before starting, then try their existing session. DSS must
refuse capture. Restoring the role alone must not restore channel admission.

Separately, on the exact browser bundle, hang up as a guest, as a member
while someone stays, and as the last member. Verify the guest returns to the
public path, a continuing standalone call returns the member to **Calls**,
and a finished call opens its record for the last member. Hang up from the
channel tab and check it stays in the same channel.
