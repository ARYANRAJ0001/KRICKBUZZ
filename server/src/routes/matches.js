import { Router } from 'express';
import { serializeBall } from '../db/database.js';
import { computeFullMatchView } from '../services/scorecard.js';
import { DEMO_TEAM_A, DEMO_TEAM_B } from '../db/seed.js';

/**
 * Match listing, scorecard, ball replay (?since=), push registration, and admin simulation routes.
 */
export function createMatchesRouter({ db, auth, simulator }) {
  const router = Router();

  function loadSummaries(matchId, cycle) {
    return db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
      .all(matchId, cycle)
      .map((row) => ({
        innings: Number(row.innings),
        summaryText: row.summary_text,
        highlights: JSON.parse(row.highlights_json),
        createdAt: row.created_at
      }));
  }

  router.get('/', (_req, res) => {
    const rows = db.prepare('SELECT * FROM matches ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, created_at DESC').all('demo');
    const matches = rows.map((row) => {
      const cycleBalls = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
        .all(row.id, row.current_cycle);
      const summaries = loadSummaries(row.id, row.current_cycle);
      return computeFullMatchView(row, cycleBalls, summaries);
    });
    res.json({ matches });
  });

  router.get('/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
    if (!row) {
      return res.status(404).json({ error: `Match '${req.params.id}' not found` });
    }
    const cycleBalls = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(row.id, row.current_cycle);
    const summaries = loadSummaries(row.id, row.current_cycle);
    return res.json({ match: computeFullMatchView(row, cycleBalls, summaries) });
  });

  router.get('/:id/balls', (req, res) => {
    const matchRow = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!matchRow) {
      return res.status(404).json({ error: `Match '${req.params.id}' not found` });
    }

    const sinceRaw = req.query.since;
    const sinceParsed = sinceRaw !== undefined && sinceRaw !== '' ? Number(sinceRaw) : 0;
    const since = Number.isFinite(sinceParsed) && sinceParsed >= 0 ? Math.floor(sinceParsed) : 0;

    const ballRows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(req.params.id, since);

    return res.json({ balls: ballRows.map(serializeBall) });
  });

  router.get('/:id/summary', (req, res) => {
    const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
    if (!matchRow) {
      return res.status(404).json({ error: `Match '${req.params.id}' not found` });
    }
    return res.json({ summaries: loadSummaries(matchRow.id, matchRow.current_cycle) });
  });

  router.post('/', auth.requireAuth, auth.requireRole('admin'), (req, res) => {
    const id = String(req.body?.id || `match-${Date.now()}`).trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const title = String(req.body?.title || `${DEMO_TEAM_A.name} vs ${DEMO_TEAM_B.name}`).trim();
    const venue = String(req.body?.venue || 'M. Chinnaswamy Stadium, Bengaluru').trim();
    const teamA = String(req.body?.teamA || DEMO_TEAM_A.name).trim();
    const teamB = String(req.body?.teamB || DEMO_TEAM_B.name).trim();
    const teamAShort = String(req.body?.teamAShort || teamA.slice(0, 3).toUpperCase()).trim();
    const teamBShort = String(req.body?.teamBShort || teamB.slice(0, 3).toUpperCase()).trim();
    const maxOvers = Math.max(1, Math.min(50, Math.floor(Number(req.body?.maxOvers ?? 5))));

    const exists = db.prepare('SELECT id FROM matches WHERE id = ?').get(id);
    if (exists) {
      return res.status(409).json({ error: `Match '${id}' already exists` });
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO matches (
        id, title, venue, team_a, team_b, team_a_short, team_b_short,
        team_a_players, team_b_players, max_overs, status,
        current_innings, current_cycle, next_seq, target, result_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      title,
      venue,
      teamA,
      teamB,
      teamAShort,
      teamBShort,
      JSON.stringify(req.body?.teamAPlayers || DEMO_TEAM_A.players),
      JSON.stringify(req.body?.teamBPlayers || DEMO_TEAM_B.players),
      maxOvers,
      'live',
      1,
      1,
      1,
      null,
      null,
      now
    );

    const created = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    return res.status(201).json({ match: computeFullMatchView(created, []) });
  });

  router.post('/:id/simulate', auth.requireAuth, auth.requireRole('admin'), async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const action = req.body?.action || 'step';

      if (action === 'start') {
        if (matchId === 'demo') simulator.startDemoLoop();
        const outcome = await simulator.bowlDelivery(matchId, req.body?.ball || null);
        return res.json({
          ok: true,
          action: 'start',
          demoLoopRunning: simulator.isDemoRunning(),
          ball: outcome.ball,
          scorecard: outcome.view.scorecard
        });
      }

      if (action === 'stop') {
        if (matchId === 'demo') simulator.stopDemoLoop();
        return res.json({
          ok: true,
          action: 'stop',
          demoLoopRunning: simulator.isDemoRunning()
        });
      }

      if (action === 'reset') {
        const view = await simulator.resetMatchCycle(matchId);
        return res.json({
          ok: true,
          action: 'reset',
          match: view
        });
      }

      const customBall = req.body?.ball || (
        req.body && (req.body.runsBat !== undefined || req.body.isWicket !== undefined || req.body.extraType !== undefined)
          ? req.body
          : null
      );
      const outcome = await simulator.bowlDelivery(matchId, customBall);
      return res.json({
        ok: true,
        action: 'step',
        ball: outcome.ball,
        scorecard: outcome.view.scorecard
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/:id/push-subscribe', auth.optionalAuth, (req, res) => {
    const matchId = req.params.id;
    const subscription = req.body?.subscription;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Valid push subscription object is required' });
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO push_subscriptions (user_id, match_id, endpoint, subscription_json, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET match_id = excluded.match_id, subscription_json = excluded.subscription_json`
    ).run(req.user?.id ?? null, matchId, subscription.endpoint, JSON.stringify(subscription), now);

    return res.status(201).json({ ok: true });
  });

  return router;
}
