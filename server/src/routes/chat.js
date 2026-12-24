import { Router } from 'express';

/**
 * Real-time match fan chat with 5 messages / 10 seconds rate limiting and AI moderation (HTTP 422).
 */
export function createChatRouter({ db, auth, bus, ai, rateLimiter }) {
  const router = Router();

  router.get('/:id/chat', (req, res) => {
    const matchRow = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!matchRow) {
      return res.status(404).json({ error: `Match '${req.params.id}' not found` });
    }

    const rows = db
      .prepare(
        `SELECT * FROM (
           SELECT id, match_id, user_id, user_name, user_role, text, created_at
           FROM chat_messages
           WHERE match_id = ?
           ORDER BY id DESC
           LIMIT 100
         ) sub ORDER BY id ASC`
      )
      .all(req.params.id);

    const messages = rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      userRole: r.user_role,
      text: r.text,
      createdAt: r.created_at
    }));

    return res.json({ messages });
  });

  router.post('/:id/chat', auth.requireAuth, async (req, res) => {
    const matchId = req.params.id;
    const matchRow = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!matchRow) {
      return res.status(404).json({ error: `Match '${matchId}' not found` });
    }

    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Chat message text is required' });
    }
    if (text.length > 500) {
      return res.status(400).json({ error: 'Chat message must be 500 characters or fewer' });
    }

    // M5 Pre-check: reject 429 before invoking AI moderation if user already hit 5 messages / 10s.
    const preCheck = await rateLimiter.peek(`chat:${req.user.id}`);
    if (!preCheck.allowed) {
      res.set('Retry-After', String(preCheck.retryAfterSec));
      return res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 messages per 10 seconds',
        retryAfterSec: preCheck.retryAfterSec
      });
    }

    // M5 AI moderation: block abuse with HTTP 422 before consuming chat quota or saving.
    const moderation = await ai.moderateMessage(text);
    if (!moderation.allowed) {
      return res.status(422).json({
        error: 'Message blocked by moderation',
        reason: moderation.reason
      });
    }

    // Atomically consume chat quota (protects against concurrent bursts too).
    const rateCheck = await rateLimiter.checkAndConsume(`chat:${req.user.id}`);
    if (!rateCheck.allowed) {
      res.set('Retry-After', String(rateCheck.retryAfterSec));
      return res.status(429).json({
        error: 'Rate limit exceeded: maximum 5 messages per 10 seconds',
        retryAfterSec: rateCheck.retryAfterSec
      });
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(matchId, req.user.id, req.user.name, req.user.role, text, now);

    const message = {
      id: Number(info.lastInsertRowid),
      matchId,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
      createdAt: now
    };

    await bus.publish(matchId, {
      type: 'chat',
      matchId,
      message
    });

    return res.status(201).json({ message });
  });

  return router;
}
