import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import WebSocket from 'ws';
import Redis from 'ioredis';
import { createServerInstance } from '../app.js';

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = predicate();
    if (res) return res;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

async function isRedisAvailable(url) {
  const client = new Redis(url, { lazyConnect: true, retryStrategy: () => null });
  client.on('error', () => {});
  try {
    await client.connect();
    await client.ping();
    await client.quit();
    return true;
  } catch {
    client.disconnect();
    return false;
  }
}

test('50 concurrent WebSocket clients receive every ball <1s and recover missed balls seamlessly on reconnect', async () => {
  const srv = await createServerInstance({
    PORT: 0,
    DB_PATH: ':memory:',
    ENABLE_DEMO_LOOP: 'false'
  });
  const { baseUrl, wsUrl } = await srv.start();

  const clients = [];
  const receivedPerClient = [];

  try {
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'AdminPass123!' })
    });
    const { token } = await adminLogin.json();

    // Connect 50 concurrent WebSocket clients on /ws?matchId=demo&since=0
    await Promise.all(
      Array.from({ length: 50 }, (_, idx) => {
        return new Promise((resolve, reject) => {
          const ws = new WebSocket(`${wsUrl}?matchId=demo&since=0`);
          const bag = [];
          receivedPerClient[idx] = bag;
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString());
            if (msg.type === 'ball') bag.push(msg);
          });
          ws.on('open', resolve);
          ws.on('error', reject);
          clients[idx] = ws;
        });
      })
    );

    // Emit 3 balls and measure exact fan-out latency across ALL 50 clients
    for (let step = 1; step <= 3; step += 1) {
      const t0 = Date.now();
      const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(simRes.status, 200);
      const { ball } = await simRes.json();

      await waitFor(
        () => receivedPerClient.every((bag) => bag.some((b) => b.seq === ball.seq)),
        1000
      );
      const elapsedMs = Date.now() - t0;
      assert.ok(elapsedMs < 1000, `Expected <1000ms fan-out to 50 clients, got ${elapsedMs}ms`);
    }

    // Disconnect 10 clients at seq=3, simulate 5 missed balls (seq 4..8), reconnect with ?since=3
    const disconnectedIdx = Array.from({ length: 10 }, (_, i) => i);
    for (const idx of disconnectedIdx) {
      clients[idx].close();
    }
    await new Promise((r) => setTimeout(r, 80));

    for (let m = 0; m < 5; m += 1) {
      const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(simRes.status, 200);
    }

    // Reconnect the 10 clients sending ?since=3 and immediately bowl ball #9 live
    const reconnectedBags = new Map();
    await Promise.all(
      disconnectedIdx.map((idx) => {
        return new Promise((resolve, reject) => {
          const bag = [];
          reconnectedBags.set(idx, bag);
          const ws = new WebSocket(`${wsUrl}?matchId=demo&since=3`);
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString());
            if (msg.type === 'ball') bag.push(msg.seq);
          });
          ws.on('open', resolve);
          ws.on('error', reject);
          clients[idx] = ws;
        });
      })
    );

    const live9 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(live9.status, 200);

    await waitFor(() =>
      disconnectedIdx.every((idx) => reconnectedBags.get(idx).includes(9))
    );

    for (const idx of disconnectedIdx) {
      assert.deepEqual(reconnectedBags.get(idx), [4, 5, 6, 7, 8, 9]);
    }
  } finally {
    for (const ws of clients) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    await srv.stop();
  }
});

test('G1 multi-instance horizontal scaling: ball emitted on Instance 1 fans out via Redis Pub/Sub to WS client on Instance 2', async (t) => {
  const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  const available = await isRedisAvailable(redisUrl);
  if (!available) {
    t.skip(`Redis server not running on ${redisUrl}; skipping multi-instance pub/sub check`);
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-scale-'));
  const sharedDbPath = path.join(tmpDir, 'shared.db');

  const inst1 = await createServerInstance({
    PORT: 0,
    DB_PATH: sharedDbPath,
    REDIS_URL: redisUrl,
    ENABLE_DEMO_LOOP: 'false',
    INSTANCE_ID: 'inst-1'
  });
  const inst2 = await createServerInstance({
    PORT: 0,
    DB_PATH: sharedDbPath,
    REDIS_URL: redisUrl,
    ENABLE_DEMO_LOOP: 'false',
    INSTANCE_ID: 'inst-2'
  });

  const info1 = await inst1.start();
  const info2 = await inst2.start();
  let wsOnInst2 = null;

  try {
    const loginRes = await fetch(`${info1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'AdminPass123!' })
    });
    const { token } = await loginRes.json();

    wsOnInst2 = new WebSocket(`${info2.wsUrl}?matchId=demo&since=0`);
    const inst2Balls = [];
    wsOnInst2.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') inst2Balls.push(msg.seq);
    });
    await new Promise((resolve) => wsOnInst2.on('open', resolve));

    const simRes = await fetch(`${info1.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(simRes.status, 200);
    const { ball } = await simRes.json();

    await waitFor(() => inst2Balls.includes(ball.seq), 1000);
    assert.ok(inst2Balls.includes(ball.seq));
  } finally {
    wsOnInst2?.close();
    await inst1.stop();
    await inst2.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
