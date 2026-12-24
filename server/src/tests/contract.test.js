import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServerInstance } from '../app.js';

function collectMessages(ws) {
  const list = [];
  ws.on('message', (raw) => {
    try {
      list.push(JSON.parse(raw.toString()));
    } catch {
      // ignore
    }
  });
  return list;
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for condition');
}

test('full HTTP & WebSocket contract verification', async () => {
  const srv = await createServerInstance({
    PORT: 0,
    DB_PATH: ':memory:',
    ENABLE_DEMO_LOOP: 'false',
    JWT_SECRET: 'contract-test-secret'
  });
  const { baseUrl, wsUrl } = await srv.start();

  try {
    // 1. Health contract
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { status: 'ok' });

    // 2. Signup enforces role='fan' even if client attempts role='admin'
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan1@test.com',
        password: 'password123',
        name: 'Fan One',
        role: 'admin'
      })
    });
    assert.equal(signupRes.status, 201);
    const signupData = await signupRes.json();
    assert.ok(signupData.token);
    assert.equal(signupData.user.role, 'fan');

    // Login seeded admin
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'AdminPass123!' })
    });
    assert.equal(adminLoginRes.status, 200);
    const adminData = await adminLoginRes.json();
    assert.equal(adminData.user.role, 'admin');

    // 3. Role guard on /simulate (401 unauth, 403 fan, 200 admin)
    const unauthSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(unauthSim.status, 401);

    const fanSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}` }
    });
    assert.equal(fanSim.status, 403);

    // 4. Create controlled 1-over test match as admin
    const createMatchRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminData.token}`
      },
      body: JSON.stringify({
        id: 't1',
        title: 'Test T1 Match',
        teamA: 'Mumbai',
        teamB: 'Chennai',
        maxOvers: 2
      })
    });
    assert.equal(createMatchRes.status, 201);

    // Fan predicts Over 1 bucket '6-10' BEFORE Over 1 starts
    const pred1Res = await fetch(`${baseUrl}/api/matches/t1/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupData.token}`
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' })
    });
    assert.equal(pred1Res.status, 201);

    // Double prediction on same over blocked with 409
    const doublePredRes = await fetch(`${baseUrl}/api/matches/t1/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupData.token}`
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' })
    });
    assert.equal(doublePredRes.status, 409);

    // 5. Simulate 2 balls of Over 1 (including 1 wide = non-legal, 1 four = legal)
    await fetch(`${baseUrl}/api/matches/t1/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminData.token}`
      },
      body: JSON.stringify({ action: 'step', ball: { extraType: 'wide', runsExtras: 1, batsman: 'Rohit Sharma', bowler: 'Deepak' } })
    });
    await fetch(`${baseUrl}/api/matches/t1/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminData.token}`
      },
      body: JSON.stringify({ action: 'step', ball: { runsBat: 4, batsman: 'Rohit Sharma', bowler: 'Deepak' } })
    });

    // Attempting to predict Over 1 AFTER Over 1 started must fail with 409
    const lockedPredRes = await fetch(`${baseUrl}/api/matches/t1/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminData.token}`
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' })
    });
    assert.equal(lockedPredRes.status, 409);

    // REST replay ?since=1 returns strictly seq > 1
    const ballsSince1Res = await fetch(`${baseUrl}/api/matches/t1/balls?since=1`);
    assert.equal(ballsSince1Res.status, 200);
    const ballsSince1 = await ballsSince1Res.json();
    assert.equal(ballsSince1.balls.length, 1);
    assert.equal(ballsSince1.balls[0].seq, 2);

    // 6. Connect WebSocket with ?matchId=t1&since=1 -> must receive missed seq 2 in order before live seq 3..7
    const ws = new WebSocket(`${wsUrl}?matchId=t1&since=1`);
    const wsMsgs = collectMessages(ws);
    await new Promise((resolve) => ws.on('open', resolve));

    await waitFor(() => wsMsgs.some((m) => m.type === 'ball' && m.seq === 2));

    // Fan predicts Over 2 exact '6-10' too? Let's score Over 1 first!
    // Complete remaining 5 legal balls of Over 1 (total runs = 1 + 4 + 1+1+1+1+0 = 9 -> bucket '6-10' -> +10 pts!)
    const remainingRuns = [1, 1, 1, 1, 0];
    for (const r of remainingRuns) {
      const simR = await fetch(`${baseUrl}/api/matches/t1/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminData.token}`
        },
        body: JSON.stringify({ action: 'step', ball: { runsBat: r, batsman: 'Rohit Sharma', bowler: 'Deepak' } })
      });
      assert.equal(simR.status, 200);
    }

    await waitFor(() => wsMsgs.filter((m) => m.type === 'ball').length === 6);
    const wsBallSeqs = wsMsgs.filter((m) => m.type === 'ball').map((b) => b.seq);
    assert.deepEqual(wsBallSeqs, [2, 3, 4, 5, 6, 7]);

    // Wait briefly for non-blocking AI commentary update
    await waitFor(() => wsMsgs.some((m) => m.type === 'commentary' && m.seq === 7));

    // Verify leaderboard awarded 10 pts for exact '6-10' prediction on Over 1 (actual 9 runs)
    const lbRes = await fetch(`${baseUrl}/api/matches/t1/leaderboard`);
    const lbData = await lbRes.json();
    assert.equal(lbData.leaderboard.length, 1);
    assert.equal(lbData.leaderboard[0].totalPoints, 10);

    // 7. Fan chat: moderation 422 & rate limit (5 per 10s -> 6th gets 429)
    const abuseRes = await fetch(`${baseUrl}/api/matches/t1/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupData.token}`
      },
      body: JSON.stringify({ text: 'You are an absolute motherfucker!' })
    });
    assert.equal(abuseRes.status, 422);

    for (let i = 1; i <= 5; i += 1) {
      const okChat = await fetch(`${baseUrl}/api/matches/t1/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.token}`
        },
        body: JSON.stringify({ text: `Go Mumbai! Cheer #${i}` })
      });
      assert.equal(okChat.status, 201);
    }

    const rateLimitedRes = await fetch(`${baseUrl}/api/matches/t1/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupData.token}`
      },
      body: JSON.stringify({ text: 'Sixth message within 10s!' })
    });
    assert.equal(rateLimitedRes.status, 429);

    // 8. Grounded Ask the match (answer + refusal)
    const askTop = await fetch(`${baseUrl}/api/matches/t1/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' })
    });
    assert.equal(askTop.status, 200);
    const askTopJson = await askTop.json();
    assert.match(askTopJson.answer, /Rohit Sharma/);
    assert.match(askTopJson.answer, /8 runs/);

    const askWeather = await fetch(`${baseUrl}/api/matches/t1/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather tomorrow in Mumbai?' })
    });
    const askWeatherJson = await askWeather.json();
    assert.equal(askWeatherJson.refused, true);
    assert.match(askWeatherJson.answer, /cannot answer/i);

    // 9. Complete Over 2 of Innings 1 (6 balls) to trigger G2 AI innings summary (3 highlights)
    for (let i = 0; i < 6; i += 1) {
      const ballBody = i === 5 ? { isWicket: true, dismissalType: 'caught' } : { runsBat: 1 };
      const simRes = await fetch(`${baseUrl}/api/matches/t1/simulate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminData.token}`
        },
        body: JSON.stringify({ action: 'step', ball: ballBody })
      });
      assert.equal(simRes.status, 200);
    }

    await waitFor(
      () => wsMsgs.some((m) => m.type === 'innings_summary' && m.innings === 1 && m.highlights.length === 3),
      3000
    );
    const sumRes = await fetch(`${baseUrl}/api/matches/t1/summary`);
    const sumData = await sumRes.json();
    assert.equal(sumData.summaries.length, 1);
    assert.equal(sumData.summaries[0].highlights.length, 3);

    ws.close();
  } finally {
    await srv.stop();
  }
});

test('always-live demo match simulator emits balls automatically <= 3s', async () => {
  const srv = await createServerInstance({
    PORT: 0,
    DB_PATH: ':memory:',
    ENABLE_DEMO_LOOP: 'true',
    DEMO_BALL_INTERVAL_MS: 600
  });
  const { baseUrl } = await srv.start();
  try {
    await new Promise((r) => setTimeout(r, 1500));
    const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.balls.length >= 2, `Expected >=2 demo balls emitted automatically, got ${data.balls.length}`);
  } finally {
    await srv.stop();
  }
});
