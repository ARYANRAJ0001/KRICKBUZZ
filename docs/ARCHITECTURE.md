# Krikbuzz Live — Architecture & Scaling Deep Dive

## 1. How a Reconnecting Fan Gets Missed Balls (Zero Gaps, Zero Duplicates)

When a fan's phone loses connectivity at ball `seq = 14` and reconnects later while balls `15`, `16` are in flight and ball `17` is being bowled concurrently:

1. **Client tracking (`useMatchSocket.js`):** Keeps `highestSeqRef.current` updated on every received `{ type: "ball", seq }` frame and connects to `/ws?matchId=demo&since=14` with exponential backoff.
2. **Subscribe-before-Replay ordering (`server/src/ws/hub.js`):**
   - Step A: The hub immediately sets `client.replaying = true` (`lastBallSeq = 14`) and registers `client` in the active room map so any live ball broadcast during catch-up pushes into `client.pendingLiveBuffer`.
   - Step B: Synchronously queries `SELECT * FROM balls WHERE match_id = ? AND seq > 14 ORDER BY seq ASC`, sending balls `15`, `16` and advancing `client.lastBallSeq = 16`.
   - Step C: Drains `client.pendingLiveBuffer`, discarding any `ball.seq <= client.lastBallSeq` (deduplicating ball `16` if it arrived mid-query) and sending ball `17` in strict order before flipping `client.replaying = false`.
3. **Monotonic demo loop (`simulator.js`):** Even when the `demo` match finishes Innings 2 and loops into a new match cycle, `matches.next_seq` **never resets backward**, preserving monotonic `?since=<seq>` contracts across loops forever.

---

## 2. How We Stop the AI From Inventing Stats

1. **Non-Blocking Single-Ball Commentary (M6a):**
   - `simulator.js` persists the ball in SQLite and publishes `{ type: "ball", seq, ... }` to WebSockets in **milliseconds**, completely decoupled from LLM latency.
   - `setImmediate()` invokes `ai.generateBallCommentary(ball)` passing **strictly that single ball's JSON** (no career history or team totals), updates SQLite, and pushes `{ type: "commentary", seq, commentary }`.
2. **Grounded "Ask the Match" Pipeline (`ai.js`):**
   - **Step 1 (Pre-computed truth):** Before any prompt runs, `computeFullMatchView()` builds the complete deterministic truth object (scorecard, batting cards, bowling figures, over-by-over totals, extras, boundaries) directly from SQLite `balls`.
   - **Step 2 (Pre-check Out-of-Scope Queries):** Questions matching external or unstored topics (weather, salaries, ages, career stats, future match winners, umpires, toss if unstored) are deterministically refused immediately (`I cannot answer that from the stored match data...`).
   - **Step 3 (Temperature-0 + Post-LLM Numeric Verification):** When an LLM key is enabled, the response goes through `areAnswerNumbersGrounded(answer, groundedContext)` which extracts every numeric token in the LLM's output and verifies that every stat number actually exists in the DB-derived JSON. If the LLM hallucinates any ungrounded number, the guardrail discards it and falls back cleanly to the verified deterministic answer or refusal.

---

## 3. What Breaks First at 100,000 Concurrent Fans?

If traffic jumps from 50 test clients to **100,000 concurrent fans** on a single match:

1. **First Failure — Single-Node Socket Descriptors & Event-Loop Serialization:**
   - One Node process hits ephemeral port / `ulimit -n` file descriptor ceilings (~65k default) and single-threaded JSON fan-out across 100,000 sockets (`100,000 * socket.send`) stalls the event loop beyond the 1s SLA.
   - **Fix (Already Started in G1):** Horizontal sharding across multiple WebSocket gateway instances connected via **Redis Pub/Sub (`services/bus.js`)** behind an L7 load balancer (~10–20k WS connections per gateway pod), encoding the JSON payload string **once** per match broadcast instead of per client.
2. **Second Failure — SQLite Single-Writer Lock & Replay Spike ("Thundering Herd"):**
   - If 50,000 mobile users drop offline simultaneously on a train tunnel and reconnect at once (`?since=100`), issuing 50,000 individual DB `SELECT` queries plus write contention from predictions/chat will saturate SQLite single-writer locks.
   - **Fix:** Swap SQLite for **PostgreSQL** (with read replicas / PgBouncer) + keep a **Redis Sorted Set / Ring Buffer (`ZADD match:demo:balls <seq> <json>`)** caching the last ~200 balls in RAM so 99% of WS reconnect replays read straight from Redis memory in microseconds without hitting Postgres, plus randomized **client reconnect jitter** (e.g. `backoff + random(0..1500ms)`) to smooth thundering-herd spikes.
3. **Third Failure — Client Re-fetch Stampede (`refreshMatchDetails`) & Slow Consumers:**
   - If all 100,000 React clients trigger an extra HTTP `GET /api/matches/:id` poll immediately on every ball event, REST endpoints get 100,000 req/ball!
   - **Fix:** Push authoritative incremental deltas over WS directly into client state (or serve cached scorecard snapshots from CDN / Redis at the edge with 1-second micro-caching) and drop/disconnect slow consumers whose `ws.bufferedAmount` exceeds memory bounds.
