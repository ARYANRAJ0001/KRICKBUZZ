# Krikbuzz Live · AI Cricket Match Centre

A mobile-first, real-time live cricket match centre featuring sub-second WebSocket fan-out, race-free ordered reconnect replay (`?since=<seq>`), exact over-by-over predictions & live leaderboard, rate-limited & AI-moderated fan chat, non-blocking ball-by-ball AI commentary, grounded match Q&A (`Ask the match`), Redis Pub/Sub horizontal scaling, AI innings summaries, offline PWA scorecard support, wicket push notifications, and voice Q&A.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.5.0`** (verified on Node `v24.2.0`, uses built-in `node:sqlite` — zero native C++ build steps!)
- Optional: **Redis** (`REDIS_URL=redis://127.0.0.1:6379`) for multi-instance WebSocket scaling (G1)
- Optional: `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY` for live LLM commentary, moderation, Q&A, and innings highlights (falls back cleanly to deterministic grounded engines if omitted)

### 1. Install Dependencies & Build Frontend
```bash
npm install
npm run install:all
npm run build
```

### 2. Configure Environment (Optional)
```bash
cp .env.example .env
```

### 3. Run in Production / Single-Server Mode
```bash
npm start
# Open http://localhost:3001
```

### 4. Run in Development (Hot Reload Server + Vite Proxy)
```bash
npm run dev
# Frontend: http://localhost:5173 (proxies /api and /ws -> localhost:3001)
```

### 5. Run Full Test Suite (Unit + Contract + 50-Client Realtime)
```bash
npm test
```

### Seeded Accounts
- **Admin (`admin`)**: `admin@krikbuzz.live` / `AdminPass123!`
- **Fan (`fan`)**: `fan@krikbuzz.live` / `FanPass123!`
- Note: Public `/api/auth/signup` **always** enforces `role = "fan"` server-side.

---

## API & WebSocket Contract

| Method / Protocol | Endpoint | Description | Auth |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Returns `{ "status": "ok" }` | Public |
| `POST` | `/api/auth/signup` | `{ email, password, name }` -> `{ token, user }` (role forced `fan`) | Public |
| `POST` | `/api/auth/login` | `{ email, password }` -> `{ token, user }` | Public |
| `GET` | `/api/matches` | Lists matches with live scorecard, batting/bowling cards & summaries | Public |
| `GET` | `/api/matches/:id/balls?since=<seq>` | `{ balls: [...] }` strictly after `seq` ascending | Public |
| `WS` | `/ws?matchId=<id>&since=<seq>` | JSON frames `{ type: "ball", seq, ... }` (missed replay before live) | Public |
| `POST` | `/api/matches/:id/predictions` | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). Locked once over starts; 1 per fan/over | Bearer (`fan`/`admin`) |
| `GET` | `/api/matches/:id/leaderboard` | Match prediction leaderboard (`10` exact, `3` adjacent) | Public |
| `GET` | `/api/matches/:id/chat` | Last 100 chat messages | Public |
| `POST` | `/api/matches/:id/chat` | `{ text }` — sliding limit 5/10s (`429`), AI abuse block (`422`) | Bearer (`fan`/`admin`) |
| `POST` | `/api/matches/:id/ask` | `{ question }` -> `{ answer, refused }` strictly from stored match data | Optional Bearer |
| `POST` | `/api/matches/:id/simulate` | Bowl simulated/custom delivery or `start`/`stop`/`reset` loop | Bearer (`admin` only) |

---

## Key Engineering Highlights & Walkthrough Q&A

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for full details covering:
1. **How a reconnecting fan gets missed balls (without race gaps or duplicates)**
2. **How we stop the AI from inventing stats (Strict Grounding + Numeric Guardrails)**
3. **What breaks first at 100,000 concurrent fans & how the architecture scales**
