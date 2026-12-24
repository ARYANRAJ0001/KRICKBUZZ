import { Router } from 'express';
import { runTransaction } from '../db/database.js';
import { VALID_BUCKETS, getPredictionLockReason } from '../services/scorecard.js';

/**
 * Over-by-over prediction endpoints: lock when over starts, 1 prediction per fan per over, live leaderboard.
 */
export function createPredictionsRouter({ db, auth }) {
  const router = Router();

  router.post('/:id/predictions', auth.requireAuth, (req, res) => {
    const matchId = req.params.id;
    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = String(req.body?.bucket || '').trim();

    if (!VALID_BUCKETS.includes(bucket)) {
      return res.status(400).json({
        error: `Invalid bucket '${bucket}'. Allowed values: ${VALID_BUCKETS.join(', ')}`
      });
    }

    try {
      const prediction = runTransaction(db, () => {
        const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
        if (!matchRow) {
          const err = new Error(`Match '${matchId}' not found`);
          err.status = 404;
          throw err;
        }

        const cycle = Number(matchRow.current_cycle);
        const cycleBalls = db
          .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
          .all(matchId, cycle);

        const lockReason = getPredictionLockReason(matchRow, cycleBalls, innings, over);
        if (lockReason) {
          const err = new Error(lockReason);
          err.status = 409;
          throw err;
        }

        const duplicate = db
          .prepare(
            `SELECT id FROM predictions
             WHERE match_id = ? AND cycle = ? AND user_id = ? AND innings = ? AND over = ?`
          )
          .get(matchId, cycle, req.user.id, innings, over);

        if (duplicate) {
          const err = new Error('You have already submitted a prediction for this over');
          err.status = 409;
          throw err;
        }

        const now = new Date().toISOString();
        const info = db
          .prepare(
            `INSERT INTO predictions (match_id, cycle, user_id, innings, over, bucket, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(matchId, cycle, req.user.id, innings, over, bucket, now);

        const created = db.prepare('SELECT * FROM predictions WHERE id = ?').get(info.lastInsertRowid);
        return {
          id: created.id,
          matchId: created.match_id,
          cycle: created.cycle,
          userId: created.user_id,
          innings: created.innings,
          over: created.over,
          bucket: created.bucket,
          points: created.points,
          actualRuns: created.actual_runs,
          actualBucket: created.actual_bucket,
          createdAt: created.created_at
        };
      });

      return res.status(201).json({ prediction });
    } catch (err) {
      if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint/i.test(err?.message || '')) {
        return res.status(409).json({ error: 'You have already submitted a prediction for this over' });
      }
      return res.status(err.status || 400).json({ error: err.message });
    }
  });

  router.get('/:id/predictions/me', auth.requireAuth, (req, res) => {
    const matchRow = db.prepare('SELECT id, current_cycle FROM matches WHERE id = ?').get(req.params.id);
    if (!matchRow) {
      return res.status(404).json({ error: `Match '${req.params.id}' not found` });
    }

    const rows = db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND cycle = ? AND user_id = ?
         ORDER BY innings DESC, over DESC`
      )
      .all(matchRow.id, matchRow.current_cycle, req.user.id);

    const predictions = rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      innings: r.innings,
      over: r.over,
      bucket: r.bucket,
      points: r.points,
      actualRuns: r.actual_runs,
      actualBucket: r.actual_bucket,
      createdAt: r.created_at
    }));

    return res.json({ predictions });
  });

  router.get('/:id/leaderboard', (req, res) => {
    const matchRow = db.prepare('SELECT id, current_cycle FROM matches WHERE id = ?').get(req.params.id);
    if (!matchRow) {
      return res.status(404).json({ error: `Match '${req.params.id}' not found` });
    }

    const rows = db
      .prepare(
        `SELECT
          u.id AS userId,
          u.name AS name,
          SUM(COALESCE(p.points, 0)) AS totalPoints,
          COUNT(p.id) AS predictionsCount,
          SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exactHits,
          SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS closeHits
        FROM predictions p
        JOIN users u ON u.id = p.user_id
        WHERE p.match_id = ? AND p.cycle = ?
        GROUP BY u.id, u.name
        ORDER BY totalPoints DESC, exactHits DESC, closeHits DESC, u.name ASC`
      )
      .all(matchRow.id, matchRow.current_cycle);

    const leaderboard = rows.map((r, index) => ({
      rank: index + 1,
      userId: Number(r.userId),
      name: r.name,
      totalPoints: Number(r.totalPoints),
      predictionsCount: Number(r.predictionsCount),
      exactHits: Number(r.exactHits),
      closeHits: Number(r.closeHits)
    }));

    return res.json({ leaderboard });
  });

  return router;
}
