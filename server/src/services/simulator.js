import { runTransaction, serializeBall } from '../db/database.js';
import {
  computeFullMatchView,
  computeInningsStats,
  runsToBucket,
  scorePredictionBucket
} from './scorecard.js';

/**
 * Picks a realistic random T5/T20 cricket delivery outcome weighted by cricket probabilities.
 */
function pickWeightedDeliveryOutcome() {
  const r = Math.random();
  if (r < 0.26) return { runsBat: 0, runsExtras: 0, extraType: null, isWicket: false };
  if (r < 0.56) return { runsBat: 1, runsExtras: 0, extraType: null, isWicket: false };
  if (r < 0.68) return { runsBat: 2, runsExtras: 0, extraType: null, isWicket: false };
  if (r < 0.81) return { runsBat: 4, runsExtras: 0, extraType: null, isWicket: false };
  if (r < 0.89) return { runsBat: 6, runsExtras: 0, extraType: null, isWicket: false };
  if (r < 0.93) {
    const dismissals = ['caught', 'bowled', 'lbw', 'run_out'];
    return {
      runsBat: 0,
      runsExtras: 0,
      extraType: null,
      isWicket: true,
      dismissalType: dismissals[Math.floor(Math.random() * dismissals.length)]
    };
  }
  if (r < 0.97) return { runsBat: 0, runsExtras: 1, extraType: 'wide', isWicket: false };
  return { runsBat: 1, runsExtras: 1, extraType: 'noball', isWicket: false };
}

/**
 * Selects realistic active striker, non-striker/dismissals, and bowler based on innings state.
 */
function pickParticipants(matchRow, inningsBalls) {
  const teamAPlayers = JSON.parse(matchRow.team_a_players);
  const teamBPlayers = JSON.parse(matchRow.team_b_players);
  const isFirst = Number(matchRow.current_innings) === 1;
  const battingOrder = isFirst ? teamAPlayers : teamBPlayers;
  const bowlingUnit = isFirst ? teamBPlayers.slice(-5) : teamAPlayers.slice(-5);

  let wickets = 0;
  let legalBalls = 0;
  for (const b of inningsBalls) {
    if (b.is_wicket) wickets += 1;
    if (b.is_legal) legalBalls += 1;
  }

  const strikerIdx = Math.min(wickets + (legalBalls % 2), battingOrder.length - 1);
  const bowlerIdx = Math.floor(legalBalls / 6) % bowlingUnit.length;

  return {
    batsman: battingOrder[strikerIdx],
    bowler: bowlingUnit[bowlerIdx]
  };
}

/**
 * Manages simulated/admin cricket deliveries, prediction scoring at over end,
 * innings summaries (G2), and the forever-looping 'demo' match.
 */
export function createSimulatorService({ db, bus, ai, config }) {
  let demoTimer = null;
  let demoRunning = false;
  let loopCooldownTicks = 0;

  async function finalizeInningsSummary(matchId, cycle, inningsNumber) {
    const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!matchRow) return;
    const cycleBalls = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchId, cycle);

    const view = computeFullMatchView(matchRow, cycleBalls);
    const { summaryText, highlights } = await ai.generateInningsSummary(view, inningsNumber);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT OR IGNORE INTO innings_summaries
       (match_id, cycle, innings, summary_text, highlights_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(matchId, cycle, inningsNumber, summaryText, JSON.stringify(highlights), now);

    await bus.publish(matchId, {
      type: 'innings_summary',
      matchId,
      cycle,
      innings: inningsNumber,
      summaryText,
      highlights
    });
  }

  /**
   * Bowls and persists exactly ONE delivery inside an atomic SQLite transaction,
   * scores completed overs, updates match/innings progression, and fans out immediately via WS/Redis.
   */
  async function bowlDelivery(matchId, customBall = null) {
    const outcome = runTransaction(db, () => {
      const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      if (!matchRow) {
        const err = new Error(`Match '${matchId}' not found`);
        err.status = 404;
        throw err;
      }

      // If match already completed on 'demo' cycle, start fresh next cycle while keeping seq monotonic!
      if (matchRow.status === 'completed') {
        const nextCycle = Number(matchRow.current_cycle) + 1;
        db.prepare(
          `UPDATE matches
           SET status = 'live', current_innings = 1, current_cycle = ?, target = NULL, result_text = NULL
           WHERE id = ?`
        ).run(nextCycle, matchId);
        matchRow.status = 'live';
        matchRow.current_innings = 1;
        matchRow.current_cycle = nextCycle;
        matchRow.target = null;
        matchRow.result_text = null;
      }

      const cycle = Number(matchRow.current_cycle);
      const innings = Number(matchRow.current_innings);
      const inningsBalls = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? ORDER BY seq ASC')
        .all(matchId, cycle, innings);

      let legalBefore = 0;
      let wicketsBefore = 0;
      let runsBefore = 0;
      for (const b of inningsBalls) {
        if (b.is_legal) legalBefore += 1;
        if (b.is_wicket) wicketsBefore += 1;
        runsBefore += Number(b.total_runs);
      }

      const overNumber = Math.floor(legalBefore / 6) + 1;
      const picked = customBall || pickWeightedDeliveryOutcome();
      const extraType = picked.extraType ?? null;
      const isLegal = extraType !== 'wide' && extraType !== 'noball';
      const ballInOver = isLegal ? (legalBefore % 6) + 1 : (legalBefore % 6) + 1;

      const runsBat = Number(picked.runsBat ?? 0);
      const runsExtras =
        picked.runsExtras !== undefined
          ? Number(picked.runsExtras)
          : extraType === 'wide' || extraType === 'noball'
            ? 1
            : 0;
      const totalRuns = runsBat + runsExtras;
      const isWicket = Boolean(picked.isWicket);
      const dismissalType = isWicket ? picked.dismissalType || 'caught' : null;
      const participants = pickParticipants(matchRow, inningsBalls);
      const batsman = picked.batsman || participants.batsman;
      const bowler = picked.bowler || participants.bowler;
      const playerOut = isWicket ? picked.playerOut || batsman : null;

      const seq = Number(matchRow.next_seq);
      const now = new Date().toISOString();

      const insertRes = db
        .prepare(
          `INSERT INTO balls (
            match_id, cycle, seq, innings, over_number, ball_in_over, is_legal,
            batsman, bowler, runs_bat, runs_extras, total_runs, extra_type,
            is_wicket, dismissal_type, player_out, commentary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          matchId,
          cycle,
          seq,
          innings,
          overNumber,
          ballInOver,
          isLegal ? 1 : 0,
          batsman,
          bowler,
          runsBat,
          runsExtras,
          totalRuns,
          extraType,
          isWicket ? 1 : 0,
          dismissalType,
          playerOut,
          null,
          now
        );

      db.prepare('UPDATE matches SET next_seq = ? WHERE id = ?').run(seq + 1, matchId);

      const newBallRow = db.prepare('SELECT * FROM balls WHERE id = ?').get(insertRes.lastInsertRowid);
      const updatedInningsBalls = [...inningsBalls, newBallRow];

      const legalAfter = legalBefore + (isLegal ? 1 : 0);
      const wicketsAfter = wicketsBefore + (isWicket ? 1 : 0);
      const runsAfter = runsBefore + totalRuns;
      const maxLegalBalls = Number(matchRow.max_overs) * 6;

      // Check if an over just completed (6th legal ball in this over) or innings finished while in over.
      const overFinished = isLegal && legalAfter % 6 === 0;
      const inningsFinished =
        wicketsAfter >= 10 ||
        legalAfter >= maxLegalBalls ||
        (innings === 2 && matchRow.target !== null && runsAfter >= Number(matchRow.target));

      let scoredOverInfo = null;
      if (overFinished || inningsFinished) {
        const overTotal = updatedInningsBalls
          .filter((b) => Number(b.over_number) === overNumber)
          .reduce((sum, b) => sum + Number(b.total_runs), 0);
        const actualBucket = runsToBucket(overTotal);

        const pendingPreds = db
          .prepare(
            `SELECT id, bucket FROM predictions
             WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? AND points IS NULL`
          )
          .all(matchId, cycle, innings, overNumber);

        const updatePredStmt = db.prepare(
          'UPDATE predictions SET points = ?, actual_runs = ?, actual_bucket = ? WHERE id = ?'
        );
        for (const p of pendingPreds) {
          const pts = scorePredictionBucket(p.bucket, actualBucket);
          updatePredStmt.run(pts, overTotal, actualBucket, p.id);
        }

        scoredOverInfo = {
          innings,
          over: overNumber,
          actualRuns: overTotal,
          actualBucket,
          scoredCount: pendingPreds.length
        };
      }

      let endedInningsNumber = null;
      if (inningsFinished) {
        endedInningsNumber = innings;
        if (innings === 1) {
          const target = runsAfter + 1;
          db.prepare(
            'UPDATE matches SET current_innings = 2, target = ?, status = ? WHERE id = ?'
          ).run(target, 'live', matchId);
        } else {
          const target = Number(matchRow.target || 0);
          let resultText;
          if (runsAfter >= target) {
            resultText = `${matchRow.team_b} won by ${10 - wicketsAfter} wickets`;
          } else if (runsAfter === target - 1) {
            resultText = 'Match tied';
          } else {
            resultText = `${matchRow.team_a} won by ${target - 1 - runsAfter} runs`;
          }
          db.prepare('UPDATE matches SET status = ?, result_text = ? WHERE id = ?').run(
            'completed',
            resultText,
            matchId
          );
        }
      }

      const freshMatchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      const allCycleBalls = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
        .all(matchId, cycle);

      return {
        ball: serializeBall(newBallRow),
        cycle,
        scoredOverInfo,
        endedInningsNumber,
        view: computeFullMatchView(freshMatchRow, allCycleBalls)
      };
    });

    // 1. Immediately fan out the live ball over WebSockets/Redis (never blocked by AI!).
    await bus.publish(matchId, {
      ...outcome.ball,
      scorecard: outcome.view.scorecard
    });

    // 2. Emit wicket push alert + over-scored notification cleanly.
    if (outcome.ball.isWicket) {
      await bus.publish(matchId, {
        type: 'wicket_alert',
        matchId,
        seq: outcome.ball.seq,
        title: `WICKET! ${outcome.ball.playerOut} (${outcome.ball.dismissalType})`,
        body: `${outcome.ball.bowler} strikes! ${outcome.view.scorecard.battingTeam} ${outcome.view.scorecard.runs}/${outcome.view.scorecard.wickets} (${outcome.view.scorecard.overs})`,
        scorecard: outcome.view.scorecard
      });
    }

    if (outcome.scoredOverInfo) {
      await bus.publish(matchId, {
        type: 'over_scored',
        matchId,
        ...outcome.scoredOverInfo,
        scorecard: outcome.view.scorecard
      });
    }

    // 3. Fire-and-forget AI commentary generation (never blocks real-time delivery!).
    setImmediate(() => {
      ai.generateBallCommentary(outcome.ball)
        .then(async (commentary) => {
          db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?').run(
            commentary,
            matchId,
            outcome.ball.seq
          );
          await bus.publish(matchId, {
            type: 'commentary',
            matchId,
            seq: outcome.ball.seq,
            commentary
          });
        })
        .catch(() => {
          // Non-blocking commentary error ignored safely.
        });

      if (outcome.endedInningsNumber) {
        finalizeInningsSummary(matchId, outcome.cycle, outcome.endedInningsNumber).catch(() => {
          // Non-blocking innings summary failure ignored safely.
        });
      }
    });

    return outcome;
  }

  /**
   * Resets a match cycle while strictly preserving monotonically increasing `next_seq`.
   */
  async function resetMatchCycle(matchId) {
    const updated = runTransaction(db, () => {
      const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      if (!m) {
        const err = new Error(`Match '${matchId}' not found`);
        err.status = 404;
        throw err;
      }
      const nextCycle = Number(m.current_cycle) + 1;
      db.prepare(
        `UPDATE matches
         SET status = 'live', current_innings = 1, current_cycle = ?, target = NULL, result_text = NULL
         WHERE id = ?`
      ).run(nextCycle, matchId);
      const fresh = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      return computeFullMatchView(fresh, []);
    });

    await bus.publish(matchId, {
      type: 'match_reset',
      matchId,
      cycle: updated.cycle,
      scorecard: updated.scorecard
    });

    return updated;
  }

  function startDemoLoop() {
    if (demoTimer) return;
    demoRunning = true;

    const tick = async () => {
      if (!demoRunning) return;
      try {
        const demoMatch = db.prepare('SELECT * FROM matches WHERE id = ?').get('demo');
        if (demoMatch) {
          // Pause briefly (~2 ticks = 5s) when completed so fans see result before looping cleanly.
          if (demoMatch.status === 'completed' && loopCooldownTicks < 2) {
            loopCooldownTicks += 1;
          } else {
            loopCooldownTicks = 0;
            await bowlDelivery('demo');
          }
        }
      } catch {
        // Keep demo loop resilient across transient errors.
      }
    };

    const intervalMs = Math.max(500, Math.min(2900, config.demoBallIntervalMs || 2500));
    demoTimer = setInterval(tick, intervalMs);
    demoTimer.unref?.();

    // Ensure 'demo' has an opening ball quickly if brand-new DB.
    const existingDemoBalls = db
      .prepare('SELECT COUNT(*) as cnt FROM balls WHERE match_id = ?')
      .get('demo');
    if (Number(existingDemoBalls?.cnt || 0) === 0) {
      bowlDelivery('demo').catch(() => {});
    }
  }

  function stopDemoLoop() {
    demoRunning = false;
    if (demoTimer) {
      clearInterval(demoTimer);
      demoTimer = null;
    }
  }

  return {
    bowlDelivery,
    resetMatchCycle,
    startDemoLoop,
    stopDemoLoop,
    isDemoRunning: () => demoRunning
  };
}
