import { computeFullMatchView } from './scorecard.js';

// Unmistakable abusive/profanity/threat patterns caught instantaneously before optional LLM checks.
const ABUSE_PATTERNS = [
  /\b(fuck|fucking|fucked|fucker|motherfucker|bitch|bitches|asshole|arsehole|bastard|cunt|whore|slut|dickhead|cocksucker|retard|retarded|nigger|nigga|faggot)\b/i,
  /\b(chutiya|madarchod|behenchod|bhosdike|haramkhor|gandu|randi)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|hope\s+you\s+die|i\s+will\s+kill\s+you|bomb\s+the\s+stadium)\b/i,
  /f[\W_]*u[\W_]*c[\W_]*k/i,
  /b[\W_]*[i1!][\W_]*t[\W_]*c[\W_]*h/i,
  /s[\W_]*h[\W_]*[i1!][\W_]*t[\W_]*h[\W_]*e[\W_]*a[\W_]*d/i
];

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|temperature|rain\s+tomorrow|humidity|forecast)\b/i,
  /\b(ticket\s+price|tickets\s+cost|salary|net\s+worth|contract|auction\s+price|sponsor|ownership)\b/i,
  /\b(age|birthday|born|wife|husband|girlfriend|height|weight)\b/i,
  /\b(career\s+runs|career\s+wickets|odi\s+average|test\s+average|world\s+cup\s+history|all[-\s]time\s+record)\b/i,
  /\b(who\s+will\s+win|predict\s+the\s+winner|prediction\s+for\s+final\s+winner|tomorrow'?s\s+match|next\s+series)\b/i,
  /\b(toss\s+winner|won\s+the\s+toss|umpire|third\s+umpire|referee|coach|pitch\s+curator|broadcaster)\b/i,
  /\b(bitcoin|crypto|stock\s+price|prime\s+minister|president|recipe|movie)\b/i
];

/**
 * Calls whichever LLM provider key is configured (Gemini, Groq, or OpenRouter) with a strict timeout.
 */
async function callConfiguredLlm(config, { systemPrompt, userPrompt, temperature = 0, timeoutMs = 4500 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.geminiApiKey) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature, maxOutputTokens: 220 }
        })
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    if (config.groqApiKey || config.openRouterApiKey) {
      const isGroq = Boolean(config.groqApiKey);
      const url = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const apiKey = isGroq ? config.groqApiKey : config.openRouterApiKey;
      const model = isGroq ? config.groqModel : config.openRouterModel;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: 220,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json?.choices?.[0]?.message?.content?.trim() || null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extracts all numeric literals from an arbitrary object graph into a Set of canonical strings.
 */
export function collectGroundedNumbers(value, targetSet = new Set()) {
  if (value === null || value === undefined) return targetSet;
  if (typeof value === 'number' && Number.isFinite(value)) {
    targetSet.add(String(value));
    targetSet.add(String(Math.trunc(value)));
    return targetSet;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) targetSet.add(m);
    }
    return targetSet;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectGroundedNumbers(item, targetSet);
    return targetSet;
  }
  if (typeof value === 'object') {
    for (const val of Object.values(value)) collectGroundedNumbers(val, targetSet);
  }
  return targetSet;
}

/**
 * Verifies every stat number in an LLM response is strictly grounded in stored match facts.
 */
export function areAnswerNumbersGrounded(answerText, groundedContext) {
  const allowed = collectGroundedNumbers(groundedContext, new Set(['0', '1', '2', '3', '4', '6']));
  // Ignore ordinal numbers like "1st", "2nd" and overs notation components separately checked.
  const tokens = answerText.match(/\d+(?:\.\d+)?/g) || [];
  for (const token of tokens) {
    if (allowed.has(token)) continue;
    // Allow matching components of "X.Y" overs notation when X.Y exists in allowed.
    if (token.includes('.')) {
      const [whole, frac] = token.split('.');
      if (allowed.has(whole) && allowed.has(frac)) continue;
    }
    return false;
  }
  return true;
}

/**
 * Builds deterministic 1-line ball commentary strictly from the single delivery's fields.
 */
export function buildDeterministicBallCommentary(ball) {
  const overTag = `${ball.overLabel}`;
  const matchup = `${ball.bowler} to ${ball.batsman}`;

  if (ball.isWicket) {
    const how = ball.dismissalType ? ball.dismissalType.replace('_', ' ') : 'out';
    const victim = ball.playerOut || ball.batsman;
    return `${overTag}: OUT! ${matchup} — ${victim} departs (${how})!`;
  }
  if (ball.extraType === 'wide') {
    return `${overTag}: Wide down the leg side by ${ball.bowler}, ${ball.runsExtras} extra${ball.runsExtras > 1 ? 's' : ''} added.`;
  }
  if (ball.extraType === 'noball') {
    return `${overTag}: No ball from ${ball.bowler}! ${ball.runsBat > 0 ? `${ball.batsman} collects ${ball.runsBat} off the bat plus ` : ''}free hit coming up.`;
  }
  if (ball.runsBat === 6) {
    return `${overTag}: SIX! ${matchup} — launched cleanly over the boundary rope by ${ball.batsman}!`;
  }
  if (ball.runsBat === 4) {
    return `${overTag}: FOUR! ${matchup} — crisp timing threads the gap to the fence.`;
  }
  if (ball.totalRuns === 0) {
    return `${overTag}: Dot ball! ${matchup} keeps it tight on a good length.`;
  }
  return `${overTag}: ${matchup}, ${ball.totalRuns} run${ball.totalRuns > 1 ? 's' : ''} pushed calmly into the outfield.`;
}

/**
 * Deterministic grounded match Q&A engine backed solely by stored DB match/ball rows.
 */
export function answerMatchQuestionDeterministic(matchView, rawQuestion) {
  const q = String(rawQuestion || '').trim();
  const lower = q.toLowerCase();

  if (!q) {
    return { answer: 'Please ask a specific question about this match.', refused: true };
  }

  for (const pattern of OUT_OF_SCOPE_PATTERNS) {
    if (pattern.test(lower)) {
      return {
        answer:
          'I cannot answer that from the stored match data. I only have recorded ball-by-ball deliveries, scores, overs, batting cards, bowling figures, and innings summaries for this match.',
        refused: true
      };
    }
  }

  const totalBalls =
    matchView.innings1.overSummary.length + matchView.innings2.overSummary.length;
  if (matchView.innings1.legalBalls === 0 && totalBalls === 0 && !/team|venue|title|status/.test(lower)) {
    return {
      answer: 'No deliveries have been bowled in this match yet, so match statistics are not available yet.',
      refused: false
    };
  }

  const allBatters = [...matchView.innings1.battingCard, ...matchView.innings2.battingCard].sort(
    (a, b) => b.runs - a.runs || a.balls - b.balls
  );
  const allBowlers = [...matchView.innings1.bowlingCard, ...matchView.innings2.bowlingCard].sort(
    (a, b) => b.wickets - a.wickets || a.runs - b.runs
  );

  // Specific player lookup
  for (const batter of allBatters) {
    const parts = batter.name.toLowerCase().split(/\s+/);
    const fullMatch = lower.includes(batter.name.toLowerCase());
    const lastMatch = parts.length > 1 && lower.includes(parts[parts.length - 1]);
    if (fullMatch || lastMatch) {
      const bowl = allBowlers.find((bw) => bw.name === batter.name);
      const batText = `${batter.name} has scored ${batter.runs} run${batter.runs === 1 ? '' : 's'} off ${batter.balls} ball${batter.balls === 1 ? '' : 's'} (${batter.fours}x4, ${batter.sixes}x6, SR ${batter.strikeRate}) and is ${batter.dismissal}.`;
      if (bowl && /wicket|bowl|economy|conceded|over/.test(lower)) {
        return {
          answer: `${bowl.name} has bowling figures of ${bowl.wickets}/${bowl.runs} in ${bowl.overs} overs (economy ${bowl.economy}). ${batText}`,
          refused: false
        };
      }
      return { answer: batText, refused: false };
    }
  }

  for (const bowler of allBowlers) {
    const parts = bowler.name.toLowerCase().split(/\s+/);
    const fullMatch = lower.includes(bowler.name.toLowerCase());
    const lastMatch = parts.length > 1 && lower.includes(parts[parts.length - 1]);
    if (fullMatch || lastMatch) {
      return {
        answer: `${bowler.name} has taken ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} for ${bowler.runs} runs in ${bowler.overs} overs (economy ${bowler.economy}).`,
        refused: false
      };
    }
  }

  if (/top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer/.test(lower)) {
    if (!allBatters[0]) {
      return { answer: 'No batting runs are recorded in this match yet.', refused: false };
    }
    const top = allBatters[0];
    return {
      answer: `The top scorer in the stored match data is ${top.name} with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, strike rate ${top.strikeRate}).`,
      refused: false
    };
  }

  if (/top\s*bowler|most\s*wickets|best\s*bowler|leading\s*wicket/.test(lower)) {
    if (!allBowlers[0]) {
      return { answer: 'No bowling figures are recorded in this match yet.', refused: false };
    }
    const topB = allBowlers[0];
    return {
      answer: `The top bowler in the stored match data is ${topB.name} with ${topB.wickets} wicket${topB.wickets === 1 ? '' : 's'} for ${topB.runs} runs in ${topB.overs} overs (economy ${topB.economy}).`,
      refused: false
    };
  }

  if (/who\s+won|winner|result/.test(lower)) {
    if (matchView.resultText) {
      return { answer: matchView.resultText, refused: false };
    }
    const sc = matchView.scorecard;
    return {
      answer: `The match is still ${matchView.status}, so no final winner exists yet. Currently ${sc.battingTeam} are ${sc.runs}/${sc.wickets} in ${sc.overs} overs.`,
      refused: false
    };
  }

  if (/run\s*rate|\brr\b|required\s*rate/.test(lower)) {
    const sc = matchView.scorecard;
    const reqPart =
      sc.requiredRunRate !== null
        ? ` Required run rate to reach ${sc.target} is ${sc.requiredRunRate}.`
        : '';
    return {
      answer: `${sc.battingTeam} currently have a run rate of ${sc.runRate} (${sc.runs}/${sc.wickets} in ${sc.overs} overs).${reqPart}`,
      refused: false
    };
  }

  if (/score|scoreboard|scorecard|status|how\s+many\s+runs|how\s+many\s+wickets|overs/.test(lower)) {
    const sc = matchView.scorecard;
    const i1 = matchView.innings1;
    const parts = [`${sc.battingTeam} are ${sc.runs}/${sc.wickets} in ${sc.overs} overs (run rate ${sc.runRate}).`];
    if (matchView.currentInnings === 2) {
      parts.unshift(`${i1.battingTeam} scored ${i1.runs}/${i1.wickets} in ${i1.overs} overs.`);
      if (sc.target !== null) {
        parts.push(`Target is ${sc.target} (${sc.runsNeeded} needed from ${sc.ballsRemaining} legal balls).`);
      }
    }
    if (matchView.resultText) parts.push(`Result: ${matchView.resultText}.`);
    return { answer: parts.join(' '), refused: false };
  }

  if (/six|fours|boundar/.test(lower)) {
    const sixes = allBatters.reduce((sum, b) => sum + b.sixes, 0);
    const fours = allBatters.reduce((sum, b) => sum + b.fours, 0);
    return {
      answer: `In the stored match data so far, batters have hit ${fours} four${fours === 1 ? '' : 's'} and ${sixes} six${sixes === 1 ? '' : 'es'}.`,
      refused: false
    };
  }

  if (/extras|wide|no\s*ball/.test(lower)) {
    const activeInn = matchView.currentInnings === 1 ? matchView.innings1 : matchView.innings2;
    const e = activeInn.extras;
    return {
      answer: `Innings ${matchView.currentInnings} has ${activeInn.totalExtras} extras (wides: ${e.wide}, no-balls: ${e.noball}, byes: ${e.bye}, leg-byes: ${e.legbye}).`,
      refused: false
    };
  }

  const overMatch = lower.match(/over\s*#?\s*(\d+)/);
  if (overMatch) {
    const overNum = Number(overMatch[1]);
    const activeInn = matchView.currentInnings === 1 ? matchView.innings1 : matchView.innings2;
    const found = activeInn.overSummary.find((o) => o.over === overNum);
    if (!found) {
      return {
        answer: `I cannot answer that from the stored match data because Over ${overNum} of Innings ${matchView.currentInnings} has not been bowled yet.`,
        refused: true
      };
    }
    return {
      answer: `In Over ${overNum} of Innings ${matchView.currentInnings}, ${found.runs} runs were scored and ${found.wickets} wicket${found.wickets === 1 ? '' : 's'} fell (${found.legalBalls} legal balls, bucket ${found.bucket}).`,
      refused: false
    };
  }

  if (/team|venue|where|match/.test(lower)) {
    return {
      answer: `${matchView.title} is taking place at ${matchView.venue} (${matchView.teamA} vs ${matchView.teamB}, ${matchView.maxOvers} overs per innings).`,
      refused: false
    };
  }

  // Ask the match MUST refuse questions whose concepts aren't tracked in the stored ball/match data.
  return {
    answer:
      'I cannot answer that from the stored match data. Try asking about the live score, top scorer, top bowler, run rate, overs, boundaries, extras, or a specific player who batted/bowled.',
    refused: true
  };
}

/**
 * Generates grounded 3-highlight summary at innings completion from stored stats.
 */
export function buildDeterministicInningsSummary(matchView, inningsNumber) {
  const inn = inningsNumber === 1 ? matchView.innings1 : matchView.innings2;
  const topBat = [...inn.battingCard].sort((a, b) => b.runs - a.runs)[0];
  const topBowl = [...inn.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const bestOver = [...inn.overSummary].sort((a, b) => b.runs - a.runs)[0];

  const highlights = [
    `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate}.`,
    topBat
      ? `Batting standout: ${topBat.name} led with ${topBat.runs} runs off ${topBat.balls} balls (${topBat.fours}x4, ${topBat.sixes}x6).`
      : `${inn.battingTeam} faced ${inn.legalBalls} legal deliveries in Innings ${inningsNumber}.`,
    topBowl
      ? `Bowling / Momentum highlight: ${topBowl.name} returned ${topBowl.wickets}/${topBowl.runs} (${topBowl.overs} ov)${bestOver ? `, while Over ${bestOver.over} produced ${bestOver.runs} runs` : ''}.`
      : `Innings ${inningsNumber} featured ${inn.totalExtras} extras.`
  ];

  const summaryText = `${inn.battingTeam} finished Innings ${inningsNumber} on ${inn.runs}/${inn.wickets} (${inn.overs} ov, RR ${inn.runRate}).`;
  return { summaryText, highlights };
}

/**
 * Creates the AI service supporting Gemini/Groq/OpenRouter with strict anti-hallucination guardrails.
 */
export function createAiService(config) {
  async function moderateMessage(text) {
    const cleaned = String(text || '').trim();
    if (!cleaned) {
      return { allowed: false, reason: 'Empty message' };
    }

    for (const pattern of ABUSE_PATTERNS) {
      if (pattern.test(cleaned)) {
        return { allowed: false, reason: 'Message contains abusive or harassing language.' };
      }
    }

    if (config.geminiApiKey || config.groqApiKey || config.openRouterApiKey) {
      const llmReply = await callConfiguredLlm(config, {
        systemPrompt:
          'You are a strict fan-chat moderator for a live cricket match. Block profanity, slurs, harassment, hate speech, threats, or severe toxicity. Allow passionate cricket cheers (even "destroy their bowling" or "kill the chase"). Reply strictly with JSON: {"allowed": true|false, "reason": "short string"}.',
        userPrompt: `Moderate this fan message:\n${cleaned}`,
        temperature: 0,
        timeoutMs: 3000
      });

      if (llmReply) {
        try {
          const jsonText = llmReply.replace(/^```json\s*|\s*```$/g, '').trim();
          const parsed = JSON.parse(jsonText);
          if (typeof parsed.allowed === 'boolean') {
            return {
              allowed: parsed.allowed,
              reason: parsed.reason || (parsed.allowed ? 'ok' : 'Flagged by AI moderation')
            };
          }
        } catch {
          // Ignore malformed LLM moderation JSON and honor local check pass.
        }
      }
    }

    return { allowed: true, reason: 'ok' };
  }

  async function generateBallCommentary(ball) {
    const hasKey = Boolean(config.geminiApiKey || config.groqApiKey || config.openRouterApiKey);
    if (!hasKey) {
      return buildDeterministicBallCommentary(ball);
    }

    const ballFactsOnly = {
      innings: ball.innings,
      overLabel: ball.overLabel,
      batsman: ball.batsman,
      bowler: ball.bowler,
      runsBat: ball.runsBat,
      runsExtras: ball.runsExtras,
      totalRuns: ball.totalRuns,
      extraType: ball.extraType,
      isWicket: ball.isWicket,
      dismissalType: ball.dismissalType,
      playerOut: ball.playerOut
    };

    const llmReply = await callConfiguredLlm(config, {
      systemPrompt:
        'Write ONE crisp, exciting sentence of live cricket ball-by-ball commentary using ONLY the JSON fields provided for this single delivery. Do not mention team totals, career stats, or anything outside this JSON.',
      userPrompt: JSON.stringify(ballFactsOnly),
      temperature: 0.3,
      timeoutMs: 4000
    });

    if (llmReply && llmReply.length <= 240 && !/```/.test(llmReply)) {
      return llmReply.replace(/\s+/g, ' ').trim();
    }

    return buildDeterministicBallCommentary(ball);
  }

  async function answerMatchQuestion({ db, matchRow, question }) {
    const ballRows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchRow.id, matchRow.current_cycle);
    const summaries = db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
      .all(matchRow.id, matchRow.current_cycle);

    const matchView = computeFullMatchView(matchRow, ballRows, summaries);
    const deterministic = answerMatchQuestionDeterministic(matchView, question);

    // If explicitly refused or no external LLM configured, return verified deterministic answer/refusal.
    const hasKey = Boolean(config.geminiApiKey || config.groqApiKey || config.openRouterApiKey);
    if (deterministic.refused || !hasKey) {
      return deterministic;
    }

    const groundedContext = {
      title: matchView.title,
      venue: matchView.venue,
      status: matchView.status,
      currentInnings: matchView.currentInnings,
      target: matchView.target,
      resultText: matchView.resultText,
      scorecard: matchView.scorecard,
      innings1: {
        runs: matchView.innings1.runs,
        wickets: matchView.innings1.wickets,
        overs: matchView.innings1.overs,
        runRate: matchView.innings1.runRate,
        extras: matchView.innings1.extras,
        battingCard: matchView.innings1.battingCard,
        bowlingCard: matchView.innings1.bowlingCard,
        overSummary: matchView.innings1.overSummary
      },
      innings2: {
        runs: matchView.innings2.runs,
        wickets: matchView.innings2.wickets,
        overs: matchView.innings2.overs,
        runRate: matchView.innings2.runRate,
        extras: matchView.innings2.extras,
        battingCard: matchView.innings2.battingCard,
        bowlingCard: matchView.innings2.bowlingCard,
        overSummary: matchView.innings2.overSummary
      },
      topScorer: matchView.topScorer,
      topBowler: matchView.topBowler
    };

    const llmAnswer = await callConfiguredLlm(config, {
      systemPrompt:
        'You are the Krikbuzz Live stats assistant. Answer ONLY using facts and numbers inside the JSON MATCH_DATA below. Never invent numbers, ages, career records, weather, or future winners. If the stored data cannot answer the question, respond starting with "I cannot answer that from the stored match data."',
      userPrompt: `MATCH_DATA:\n${JSON.stringify(groundedContext)}\n\nQUESTION: ${question}`,
      temperature: 0,
      timeoutMs: 4500
    });

    if (llmAnswer && areAnswerNumbersGrounded(llmAnswer, groundedContext)) {
      return {
        answer: llmAnswer,
        refused: /^I cannot answer that/i.test(llmAnswer)
      };
    }

    return deterministic;
  }

  async function generateInningsSummary(matchView, inningsNumber) {
    const fallback = buildDeterministicInningsSummary(matchView, inningsNumber);
    const hasKey = Boolean(config.geminiApiKey || config.groqApiKey || config.openRouterApiKey);
    if (!hasKey) return fallback;

    const inn = inningsNumber === 1 ? matchView.innings1 : matchView.innings2;
    const grounded = {
      team: inn.battingTeam,
      opponent: inn.bowlingTeam,
      innings: inningsNumber,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      battingCard: inn.battingCard,
      bowlingCard: inn.bowlingCard,
      overSummary: inn.overSummary
    };

    const llmReply = await callConfiguredLlm(config, {
      systemPrompt:
        'Produce JSON {"summaryText": "...", "highlights": ["...", "...", "..."]} with EXACTLY 3 highlights from the JSON innings stats provided. Every number MUST come from the JSON.',
      userPrompt: JSON.stringify(grounded),
      temperature: 0.2,
      timeoutMs: 4500
    });

    if (llmReply) {
      try {
        const cleaned = llmReply.replace(/^```json\s*|\s*```$/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (
          typeof parsed.summaryText === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          areAnswerNumbersGrounded(`${parsed.summaryText} ${parsed.highlights.join(' ')}`, grounded)
        ) {
          return {
            summaryText: parsed.summaryText,
            highlights: parsed.highlights.map(String)
          };
        }
      } catch {
        // Fallback safely to deterministic grounded summary.
      }
    }

    return fallback;
  }

  return {
    moderateMessage,
    generateBallCommentary,
    answerMatchQuestion,
    generateInningsSummary
  };
}
