import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { attachCabDeckRemoteBridge } from './wsServer.mjs';

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const waiters = [];

    ws.addEventListener('message', (ev) => {
      const parsed = JSON.parse(String(ev.data));
      if (waiters.length > 0) {
        const next = waiters.shift();
        next(parsed);
      } else {
        messages.push(parsed);
      }
    });

    ws.nextMessage = (timeoutMs = 2000) => {
      if (messages.length > 0) {
        return Promise.resolve(messages.shift());
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          res(msg);
        });
      });
    };

    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });
}

test('CabDeck remote bridge authenticates host & Android clients over WebSocket and HTTP JSON', async () => {
  let bridge;
  const server = http.createServer((req, res) => {
    if (bridge.handleHttpRequest(req, res)) return;
    res.writeHead(404);
    res.end();
  });
  bridge = attachCabDeckRemoteBridge(server, { wsPath: '/ws/remote' });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseHttp = `http://127.0.0.1:${port}`;
  const baseWs = `ws://127.0.0.1:${port}/ws/remote`;
  const info = bridge.getInfo(port);

  try {
    // 1. Ping works without PIN
    const pingRes = await fetch(`${baseHttp}/api/remote/ping`);
    assert.equal(pingRes.status, 200);
    const pingJson = await pingRes.json();
    assert.equal(pingJson.ok, true);
    assert.equal(pingJson.app, 'CabDeck');
    assert.equal(pingJson.hostReady, false);

    // 2. Wrong PIN rejected on HTTP GET/POST
    const badStateRes = await fetch(`${baseHttp}/api/remote/state`, {
      headers: { 'X-CabDeck-Pin': '000000' },
    });
    assert.equal(badStateRes.status, 401);

    const badCmdRes = await fetch(`${baseHttp}/api/remote/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CabDeck-Pin': '000000' },
      body: JSON.stringify({ action: 'play' }),
    });
    assert.equal(badCmdRes.status, 401);

    // 3. Host connects and publishes state
    const hostWs = await openWs(`${baseWs}?role=host&hostToken=${encodeURIComponent(info.hostSecret)}`);
    const initialPresence = await hostWs.nextMessage();
    assert.equal(initialPresence.type, 'presence');
    assert.equal(initialPresence.androidClients, 0);

    const sampleState = {
      selectedSongId: 'demo-1',
      songName: 'Demo Song',
      isPlaying: false,
      bpm: 130,
    };
    hostWs.send(JSON.stringify({ type: 'state', payload: sampleState }));

    // 4. Android client connects using query PIN -> gets welcome + state + host gets presence=1
    const androidWs = await openWs(`${baseWs}?pin=${encodeURIComponent(info.pin)}`);
    const welcome = await androidWs.nextMessage();
    assert.equal(welcome.type, 'welcome');
    assert.equal(welcome.state.bpm, 130);

    const presenceOne = await hostWs.nextMessage();
    assert.equal(presenceOne.type, 'presence');
    assert.equal(presenceOne.androidClients, 1);

    // 5. Android sends command over WS -> reaches host
    androidWs.send(JSON.stringify({ type: 'command', action: 'setBpm', bpm: 145 }));
    const relayedCmd = await hostWs.nextMessage();
    assert.equal(relayedCmd.type, 'command');
    assert.equal(relayedCmd.payload.action, 'setBpm');
    assert.equal(relayedCmd.payload.bpm, 145);

    // 6. Android HTTP POST command with valid PIN -> reaches host
    const okCmdRes = await fetch(`${baseHttp}/api/remote/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CabDeck-Pin': info.pin },
      body: JSON.stringify({ action: 'setTranspose', transpose: 3 }),
    });
    assert.equal(okCmdRes.status, 200);
    const httpRelayed = await hostWs.nextMessage();
    assert.equal(httpRelayed.type, 'command');
    assert.equal(httpRelayed.payload.action, 'setTranspose');
    assert.equal(httpRelayed.payload.transpose, 3);

    // 7. Second Android client connects without query PIN -> auth_required -> sends auth JSON
    const androidWs2 = await openWs(baseWs);
    const authReq = await androidWs2.nextMessage();
    assert.equal(authReq.type, 'auth_required');
    androidWs2.send(JSON.stringify({ type: 'auth', pin: info.pin }));
    const welcome2 = await androidWs2.nextMessage();
    assert.equal(welcome2.type, 'welcome');

    // 8. Regenerating PIN disconnects existing Android clients and updates PIN
    const newPin = bridge.regeneratePin();
    assert.notEqual(newPin, info.pin);
    assert.equal(newPin.length, 6);

    hostWs.close();
    androidWs.close();
    androidWs2.close();
  } finally {
    server.close();
  }
});
