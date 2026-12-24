export const VALID_BUCKETS = ['0-5', '6-10', '11+'];

/**
 * Maps total runs conceded in a single over to one of the 3 prediction buckets.
 */
export function runsToBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Computes prediction points: 10 for exact bucket, 3 for adjacent bucket, 0 otherwise.
 */
export function scorePredictionBucket(predictedBucket, actualBucket) {
  const predIdx = VALID_BUCKETS.indexOf(predictedBucket);
  const actualIdx = VALID_BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) return 0;
  if (predIdx === actualIdx) return 10;
  if (Math.abs(predIdx - actualIdx) === 1) return 3;
  return 0;
}

/**
 * Formats legal ball counts into standard cricket overs notation (e.g., 14 legal balls -> "2.2").
 */
export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

/**
 * Calculates run rate accurately to the legal ball: (runs * 6) / legalBalls.
 */
export function calculateRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

/**
 * Builds complete innings scorecard (runs, wickets, legal-ball overs, RR, batting/bowling cards, over buckets).
 */
export function computeInningsStats(balls, battingTeam, bowlingTeam) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { wide: 0, noball: 0, bye: 0, legbye: 0 };
  const battingMap = new Map();
  const bowlingMap = new Map();
  const overMap = new Map();

  function ensureBatter(name) {
    if (!battingMap.has(name)) {
      battingMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: 'not out'
      });
    }
    return battingMap.get(name);
  }

  function ensureBowler(name) {
    if (!bowlingMap.has(name)) {
      bowlingMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        wides: 0,
        noballs: 0,
        economy: 0
      });
    }
    return bowlingMap.get(name);
  }

  for (const ball of balls) {
    const isLegal = Boolean(ball.is_legal ?? ball.isLegal);
    const extraType = ball.extra_type ?? ball.extraType ?? null;
    const runsBat = Number(ball.runs_bat ?? ball.runsBat ?? 0);
    const runsExtras = Number(ball.runs_extras ?? ball.runsExtras ?? 0);
    const totalRuns = Number(ball.total_runs ?? ball.totalRuns ?? (runsBat + runsExtras));
    const isWicket = Boolean(ball.is_wicket ?? ball.isWicket);
    const batsmanName = ball.batsman;
    const bowlerName = ball.bowler;
    const overNum = Number(ball.over_number ?? ball.over);

    runs += totalRuns;
    if (isWicket) wickets += 1;
    if (isLegal) legalBalls += 1;

    if (extraType && Object.prototype.hasOwnProperty.call(extras, extraType)) {
      extras[extraType] += runsExtras;
    }

    const batter = ensureBatter(batsmanName);
    batter.runs += runsBat;
    if (extraType !== 'wide') {
      batter.balls += 1;
    }
    if (runsBat === 4) batter.fours += 1;
    if (runsBat === 6) batter.sixes += 1;
    batter.strikeRate = batter.balls > 0 ? Number(((batter.runs * 100) / batter.balls).toFixed(1)) : 0;

    if (isWicket) {
      const outName = ball.player_out ?? ball.playerOut ?? batsmanName;
      const outBatter = ensureBatter(outName);
      outBatter.out = true;
      const dType = ball.dismissal_type ?? ball.dismissalType ?? 'out';
      outBatter.dismissal = `${dType} b ${bowlerName}`;
    }

    const bowler = ensureBowler(bowlerName);
    if (isLegal) bowler.legalBalls += 1;
    const bowlerRunsThisBall =
      extraType === 'bye' || extraType === 'legbye' ? 0 : totalRuns;
    bowler.runs += bowlerRunsThisBall;
    if (extraType === 'wide') bowler.wides += 1;
    if (extraType === 'noball') bowler.noballs += 1;
    if (isWicket && (ball.dismissal_type ?? ball.dismissalType) !== 'run_out') {
      bowler.wickets += 1;
    }
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy =
      bowler.legalBalls > 0 ? Number(((bowler.runs * 6) / bowler.legalBalls).toFixed(2)) : 0;

    if (!overMap.has(overNum)) {
      overMap.set(overNum, {
        over: overNum,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        complete: false,
        bucket: '0-5'
      });
    }
    const overRec = overMap.get(overNum);
    overRec.runs += totalRuns;
    if (isWicket) overRec.wickets += 1;
    if (isLegal) overRec.legalBalls += 1;
    overRec.complete = overRec.legalBalls >= 6;
    overRec.bucket = runsToBucket(overRec.runs);
  }

  const battingCard = Array.from(battingMap.values());
  const bowlingCard = Array.from(bowlingMap.values());
  const overSummary = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras,
    totalExtras: extras.wide + extras.noball + extras.bye + extras.legbye,
    battingCard,
    bowlingCard,
    overSummary
  };
}

/**
 * Determines which overs have started/locked in the given innings.
 * Over N is locked as soon as any ball with over_number >= N has been bowled.
 */
export function getStartedMaxOver(inningsBalls) {
  if (!inningsBalls || inningsBalls.length === 0) return 0;
  let maxOver = 0;
  for (const b of inningsBalls) {
    const o = Number(b.over_number ?? b.over);
    if (o > maxOver) maxOver = o;
  }
  return maxOver;
}

/**
 * Checks whether a prediction for (innings, over) is locked or invalid for a match.
 */
export function getPredictionLockReason(matchRow, cycleBalls, targetInnings, targetOver) {
  const maxOvers = Number(matchRow.max_overs);
  if (!Number.isInteger(targetInnings) || (targetInnings !== 1 && targetInnings !== 2)) {
    return 'Innings must be 1 or 2';
  }
  if (!Number.isInteger(targetOver) || targetOver < 1 || targetOver > maxOvers) {
    return `Over must be between 1 and ${maxOvers}`;
  }
  if (matchRow.status === 'completed') {
    return 'Match is completed; all overs are locked';
  }
  const currentInnings = Number(matchRow.current_innings);
  if (targetInnings < currentInnings) {
    return `Innings ${targetInnings} has already finished`;
  }
  if (targetInnings === currentInnings) {
    const inningsBalls = cycleBalls.filter((b) => Number(b.innings) === currentInnings);
    const startedMaxOver = getStartedMaxOver(inningsBalls);
    if (targetOver <= startedMaxOver) {
      return `Over ${targetOver} has already started and is locked for predictions`;
    }
  }
  return null;
}

/**
 * Aggregates full match scorecard, top performers, prediction windows, and recent balls.
 */
export function computeFullMatchView(matchRow, cycleBalls, summaries = []) {
  const innings1Balls = cycleBalls.filter((b) => Number(b.innings) === 1);
  const innings2Balls = cycleBalls.filter((b) => Number(b.innings) === 2);

  const innings1 = computeInningsStats(innings1Balls, matchRow.team_a, matchRow.team_b);
  const innings2 = computeInningsStats(innings2Balls, matchRow.team_b, matchRow.team_a);

  const activeInningsNum = Number(matchRow.current_innings);
  const active = activeInningsNum === 1 ? innings1 : innings2;
  const activeBalls = activeInningsNum === 1 ? innings1Balls : innings2Balls;

  const totalBallsLimit = Number(matchRow.max_overs) * 6;
  const target = matchRow.target ? Number(matchRow.target) : null;
  const runsNeeded = target !== null ? Math.max(0, target - innings2.runs) : null;
  const ballsRemaining = Math.max(0, totalBallsLimit - active.legalBalls);
  const requiredRunRate =
    activeInningsNum === 2 && target !== null && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : null;

  const allBatters = [...innings1.battingCard, ...innings2.battingCard].sort((a, b) => b.runs - a.runs);
  const allBowlers = [...innings1.bowlingCard, ...innings2.bowlingCard].sort(
    (a, b) => b.wickets - a.wickets || a.runs - b.runs
  );

  const startedMaxOver = getStartedMaxOver(activeBalls);
  const nextPredictableOver =
    matchRow.status === 'completed'
      ? null
      : startedMaxOver < Number(matchRow.max_overs)
        ? startedMaxOver + 1
        : activeInningsNum === 1
          ? 1
          : null;

  const nextPredictableInnings =
    matchRow.status === 'completed'
      ? null
      : startedMaxOver < Number(matchRow.max_overs)
        ? activeInningsNum
        : activeInningsNum === 1
          ? 2
          : null;

  return {
    id: matchRow.id,
    title: matchRow.title,
    venue: matchRow.venue,
    teamA: matchRow.team_a,
    teamB: matchRow.team_b,
    teamAShort: matchRow.team_a_short,
    teamBShort: matchRow.team_b_short,
    maxOvers: Number(matchRow.max_overs),
    status: matchRow.status,
    currentInnings: activeInningsNum,
    cycle: Number(matchRow.current_cycle),
    target,
    resultText: matchRow.result_text || null,
    scorecard: {
      innings: activeInningsNum,
      battingTeam: active.battingTeam,
      bowlingTeam: active.bowlingTeam,
      runs: active.runs,
      wickets: active.wickets,
      legalBalls: active.legalBalls,
      overs: active.overs,
      runRate: active.runRate,
      target,
      runsNeeded,
      ballsRemaining,
      requiredRunRate,
      lastBallSeq: cycleBalls.length > 0 ? Number(cycleBalls[cycleBalls.length - 1].seq) : 0,
      startedOver: startedMaxOver,
      nextPredictableInnings,
      nextPredictableOver,
      recentBalls: cycleBalls.slice(-6).map((b) => ({
        seq: Number(b.seq),
        label: b.is_wicket
          ? 'W'
          : b.extra_type === 'wide'
            ? `${b.runs_extras}Wd`
            : b.extra_type === 'noball'
              ? `${b.total_runs}Nb`
              : String(b.total_runs),
        isWicket: Boolean(b.is_wicket),
        isBoundary: Number(b.runs_bat) === 4 || Number(b.runs_bat) === 6
      }))
    },
    innings1,
    innings2,
    topScorer: allBatters[0] || null,
    topBowler: allBowlers[0] || null,
    inningsSummaries: summaries
  };
}
