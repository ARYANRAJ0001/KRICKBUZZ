import { Router } from 'express';

/**
 * Grounded "Ask the match" AI Q&A endpoint returning { answer } strictly from stored match data.
 */
export function createAskRouter({ db, auth, ai }) {
  const router = Router();

  router.post('/:id/ask', auth.optionalAuth, async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      if (!matchRow) {
        return res.status(404).json({ error: `Match '${matchId}' not found` });
      }

      const question = String(req.body?.question || '').trim();
      if (!question) {
        return res.status(400).json({ error: 'Question is required' });
      }

      const result = await ai.answerMatchQuestion({ db, matchRow, question });
      return res.json({
        answer: result.answer,
        refused: Boolean(result.refused)
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
