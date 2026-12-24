import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRunRate,
  computeInningsStats,
  formatOvers,
  getPredictionLockReason,
  runsToBucket,
  scorePredictionBucket
} from '../services/scorecard.js';
import {
  answerMatchQuestionDeterministic,
  areAnswerNumbersGrounded
} from '../services/ai.js';

test('overs formatting and run rate count only legal balls', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');

  assert.equal(calculateRunRate(10, 0), 0);
  // 10 runs in 3 legal balls (0.5 overs) => RR = 20.0
  assert.equal(calculateRunRate(10, 3), 20);
  // 15 runs in 12 legal balls (2.0 overs) => RR = 7.5
  assert.equal(calculateRunRate(15, 12), 7.5);
});

test('wides and noballs add extras without incrementing legal overs; byes advance legal balls only', () => {
  const deliveries = [
    { over_number: 1, is_legal: 0, extra_type: 'wide', runs_bat: 0, runs_extras: 1, total_runs: 1, batsman: 'Rohit', bowler: 'Starc', is_wicket: 0 },
    { over_number: 1, is_legal: 1, extra_type: null, runs_bat: 4, runs_extras: 0, total_runs: 4, batsman: 'Rohit', bowler: 'Starc', is_wicket: 0 },
    { over_number: 1, is_legal: 0, extra_type: 'noball', runs_bat: 2, runs_extras: 1, total_runs: 3, batsman: 'Rohit', bowler: 'Starc', is_wicket: 0 },
    { over_number: 1, is_legal: 1, extra_type: 'bye', runs_bat: 0, runs_extras: 2, total_runs: 2, batsman: 'Rohit', bowler: 'Starc', is_wicket: 0 }
  ];

  const stats = computeInningsStats(deliveries, 'India', 'Australia');
  assert.equal(stats.runs, 10);
  assert.equal(stats.legalBalls, 2);
  assert.equal(stats.overs, '0.2');
  assert.equal(stats.runRate, 30);
  assert.equal(stats.totalExtras, 4);
  // Rohit batted 4+2 = 6 runs off 3 non-wide balls (4 + nb + bye).
  assert.equal(stats.battingCard[0].runs, 6);
  assert.equal(stats.battingCard[0].balls, 3);
  // Bowler conceded wide(1) + boundary(4) + nb(3) = 8; byes(2) do NOT charge bowler.
  assert.equal(stats.bowlingCard[0].runs, 8);
  assert.equal(stats.bowlingCard[0].overs, '0.2');
});

test('prediction bucket mapping and scoring rules (10 exact, 3 adjacent, 0 far)', () => {
  assert.equal(runsToBucket(0), '0-5');
  assert.equal(runsToBucket(5), '0-5');
  assert.equal(runsToBucket(6), '6-10');
  assert.equal(runsToBucket(10), '6-10');
  assert.equal(runsToBucket(11), '11+');

  assert.equal(scorePredictionBucket('6-10', '6-10'), 10);
  assert.equal(scorePredictionBucket('0-5', '6-10'), 3);
  assert.equal(scorePredictionBucket('11+', '6-10'), 3);
  assert.equal(scorePredictionBucket('0-5', '11+'), 0);
  assert.equal(scorePredictionBucket('11+', '0-5'), 0);
});

test('prediction locks the moment an over starts (even on a wide)', () => {
  const match = { max_overs: 5, status: 'live', current_innings: 1 };
  // Before any ball: over 1 open.
  assert.equal(getPredictionLockReason(match, [], 1, 1), null);
  // First delivery of Over 1 (even a wide) locks Over 1, leaves Over 2 open.
  const afterWide = [{ innings: 1, over_number: 1, is_legal: 0 }];
  assert.match(getPredictionLockReason(match, afterWide, 1, 1), /locked/i);
  assert.equal(getPredictionLockReason(match, afterWide, 1, 2), null);
  // After 6 legal balls of Over 1 finish, Over 2 is still open until ball 1 of Over 2 arrives.
  const afterOver1 = Array.from({ length: 6 }, () => ({ innings: 1, over_number: 1, is_legal: 1 }));
  assert.equal(getPredictionLockReason(match, afterOver1, 1, 2), null);
  // Once 1st delivery of Over 2 arrives, Over 2 is locked.
  const startedOver2 = [...afterOver1, { innings: 1, over_number: 2, is_legal: 1 }];
  assert.match(getPredictionLockReason(match, startedOver2, 1, 2), /locked/i);
});

test('AI grounding verifier rejects hallucinated numbers and deterministic resolver refuses external queries', () => {
  const matchView = {
    id: 'm1',
    title: 'IND vs AUS',
    venue: 'Mumbai',
    teamA: 'India',
    teamB: 'Australia',
    maxOvers: 5,
    status: 'live',
    currentInnings: 1,
    target: null,
    resultText: null,
    scorecard: { battingTeam: 'India', runs: 18, wickets: 1, overs: '1.3', runRate: 12 },
    innings1: {
      battingTeam: 'India',
      runs: 18,
      wickets: 1,
      overs: '1.3',
      runRate: 12,
      extras: { wide: 1, noball: 0, bye: 0, legbye: 0 },
      totalExtras: 1,
      battingCard: [
        { name: 'Virat Kohli', runs: 14, balls: 6, fours: 2, sixes: 1, strikeRate: 233.3, dismissal: 'not out' }
      ],
      bowlingCard: [
        { name: 'Mitchell Starc', overs: '1.3', runs: 18, wickets: 1, economy: 12 }
      ],
      overSummary: [{ over: 1, runs: 12, wickets: 1, legalBalls: 6, bucket: '11+' }]
    },
    innings2: { battingCard: [], bowlingCard: [], overSummary: [], extras: {} }
  };

  const qTop = answerMatchQuestionDeterministic(matchView, 'Who is the top scorer?');
  assert.equal(qTop.refused, false);
  assert.match(qTop.answer, /Virat Kohli/);
  assert.match(qTop.answer, /14 runs/);

  const qWeather = answerMatchQuestionDeterministic(matchView, 'What is the weather forecast tomorrow?');
  assert.equal(qWeather.refused, true);
  assert.match(qWeather.answer, /cannot answer/i);

  assert.equal(areAnswerNumbersGrounded('Virat Kohli has 14 runs off 6 balls.', matchView.innings1), true);
  assert.equal(areAnswerNumbersGrounded('Virat Kohli scored 99 runs in 42 balls.', matchView.innings1), false);
});
