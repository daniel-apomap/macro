// Run against a disposable HTTPS workspace with its own Mailpit. Real WebRTC
// peers send synthetic camera/microphone tracks through the deployed SFU.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { enterEmailCode, required, signIn } from './browser.mjs';

const origin = required('WORKSPACE_E2E_ORIGIN');
const turn = required('WORKSPACE_E2E_TURN_DOMAIN');
const mailpit = required('WORKSPACE_E2E_MAILPIT');
const owner = required('WORKSPACE_E2E_OWNER_EMAIL');
const peer = required('WORKSPACE_E2E_EDITOR_EMAIL');
const third = required('WORKSPACE_E2E_THIRD_EMAIL');
assert.equal(new Set([owner, peer, third]).size, 3);
const relay = process.env.WORKSPACE_E2E_RELAY_ONLY === 'true';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const outside = new Set();
async function participant() {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
    permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
  });
  // Observe actual RTP counters, not the local camera preview. For the relay
  // test disallow all direct candidates and all non-TLS TURN servers.
  await ctx.addInitScript(
    ({ relay }) => {
      const pcs = [];
      window.testIceUrls = new Set();
      function config(input = {}) {
        const servers = input.iceServers ?? [];
        for (const server of servers) {
          for (const url of [server.urls].flat()) window.testIceUrls.add(url);
        }
        if (!relay) return input;
        return {
          ...input,
          iceTransportPolicy: 'relay',
          iceServers: servers
            .map((s) => ({
              ...s,
              urls: [s.urls].flat().filter((u) => u.startsWith('turns:')),
            }))
            .filter((s) => s.urls.length),
        };
      }
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(options) {
          super(config(options));
          pcs.push(this);
        }
        setConfiguration(options) {
          super.setConfiguration(config(options));
        }
      };
      window.receivingMeetingMedia = async () => {
        const audio = new Set(),
          video = new Set();
        let relayed = false;
        for (const pc of pcs.filter((p) => p.connectionState === 'connected')) {
          const stats = await pc.getStats();
          for (const row of stats.values()) {
            if (row.type === 'inbound-rtp' && row.packetsReceived > 0) {
              if (row.kind === 'audio' && row.totalSamplesReceived > 0)
                audio.add(row.trackIdentifier);
              if (row.kind === 'video' && row.framesDecoded > 0)
                video.add(row.trackIdentifier);
            }
            if (row.type === 'transport' && row.selectedCandidatePairId) {
              const pair = stats.get(row.selectedCandidatePairId);
              relayed ||=
                stats.get(pair?.localCandidateId)?.candidateType === 'relay';
            }
          }
        }
        return audio.size >= 2 && video.size >= 2 && (!relay || relayed);
      };
    },
    { relay },
  );
  const page = await ctx.newPage();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (/^https?:$/.test(u.protocol) && u.origin !== origin)
      outside.add(u.host);
  });
  page.on('websocket', (ws) => {
    if (new URL(ws.url()).host !== new URL(origin).host)
      outside.add(new URL(ws.url()).host);
  });
  return page;
}

try {
  const a = await participant(),
    b = await participant(),
    c = await participant();
  await signIn(a, origin, mailpit, owner);
  await signIn(b, origin, mailpit, peer);
  await a.goto(`${origin}/app/home`, { waitUntil: 'domcontentloaded' });
  await a.getByRole('link', { name: 'Start a video meeting' }).click();
  await a.getByRole('button', { name: 'Turn on camera', exact: true }).click();
  const created = a.waitForResponse(
    (r) =>
      r.url() === `${origin}/dss/call/meetings` &&
      r.request().method() === 'POST',
  );
  await a.getByRole('button', { name: 'Start call', exact: true }).click();
  const meeting = await (await created).json();
  assert.ok(meeting.id);
  await a.getByRole('button', { name: 'Copy Meeting Url' }).click();
  const link = await a.evaluate(() => navigator.clipboard.readText());
  assert.ok(
    link === `${origin}/app/meet/join/${meeting.shareToken}`,
    'Expected a same-origin invitation',
  );
  const endpoint = `/dss/call/meetings/join/${meeting.shareToken}`;
  const anon = await browser.newContext({
    ignoreHTTPSErrors: process.env.WORKSPACE_E2E_DISPOSABLE_CA === 'true',
  });
  assert.equal(
    (
      await anon.request.post(origin + endpoint, {
        headers: { Origin: origin },
      })
    ).status(),
    401,
  );
  assert.equal(
    (
      await anon.request.get(`${origin}/dss/call/join/${meeting.shareToken}`)
    ).status(),
    401,
  );
  assert.equal(
    (
      await anon.request.post(`${origin}/dss/call/join/${meeting.shareToken}`)
    ).status(),
    405,
  );
  await anon.close();
  assert.equal(
    await b.evaluate(
      async (path) =>
        (
          await fetch(path, {
            method: 'POST',
            headers: { 'x-macro-code-execution': '1' },
          })
        ).status,
      endpoint,
    ),
    403,
  );
  for (const page of [b, c]) {
    await page.goto(link, { waitUntil: 'domcontentloaded' });
    if (page === c) {
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await enterEmailCode(page, origin, mailpit, third);
      // Signing in via an invitation must bring the user back to that room.
      await page.waitForURL((url) => url.href === link, {
        waitUntil: 'domcontentloaded',
      });
    }
    await page
      .getByRole('button', { name: 'Turn on camera', exact: true })
      .click();
    await page.getByRole('button', { name: 'Join call', exact: true }).click();
  }
  for (const page of [a, b, c]) {
    await page.waitForFunction(() => window.receivingMeetingMedia(), null, {
      timeout: 45000,
    });
    for (const url of await page.evaluate(() => [...window.testIceUrls])) {
      const host = new URL(url.replace(/^(stun|turn|turns):/, 'https://'))
        .hostname;
      // The bundled UDP TURN candidate is the SFU's own IP. The test
      // namespace supplies its exact address; no external STUN is permitted.
      assert.ok(
        host === turn || host === required('WORKSPACE_E2E_SFU_IP'),
        `Unexpected ICE server: ${host}`,
      );
    }
  }
  const cancel = (page) =>
    page.evaluate(
      async (id) =>
        (await fetch(`/dss/call/meetings/${id}`, { method: 'DELETE' })).status,
      meeting.id,
    );
  assert.equal(await cancel(b), 403);
  for (const [page, ended] of [
    [c, false],
    [b, false],
    [a, true],
  ]) {
    const leaving = page.waitForResponse((r) =>
      r.url().endsWith(`/${meeting.shareToken}/leave`),
    );
    await page.getByRole('button', { name: 'Leave call', exact: true }).click();
    const res = await leaving;
    assert.equal(res.status(), 200);
    assert.equal((await res.json()).callEnded, ended);
    await page.waitForURL('**/app/home');
  }
  await a.getByRole('button', { name: 'Manage meeting links' }).click();
  const row = a.locator('input[readonly]').filter({ visible: true });
  const index = (
    await row.evaluateAll((inputs) => inputs.map((i) => i.value))
  ).indexOf(link);
  assert.notEqual(index, -1);
  const actions = row.nth(index).locator('..');
  await actions.getByRole('button', { name: 'Revoke link' }).click();
  const revoked = a.waitForResponse(
    (r) =>
      r.request().method() === 'DELETE' &&
      r.url().endsWith(`/meetings/${meeting.id}`),
  );
  await actions.getByRole('button', { name: 'Revoke link' }).click();
  assert.equal((await revoked).status(), 204);
  assert.equal(
    await b.evaluate(
      async (path) => (await fetch(path, { method: 'POST' })).status,
      endpoint,
    ),
    404,
  );
  assert.deepEqual([...outside], []);
  console.log(
    `PASS: each of three employees received audio and decoded video from both coworkers (${relay ? 'TURN/TLS only' : 'normal ICE'}); guest denial, leave, cancellation and no external hosts.`,
  );
} finally {
  await browser.close();
}
