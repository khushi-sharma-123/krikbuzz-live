# Krikbuzz Live

A full-stack live cricket match centre with real-time ball updates, fan predictions, moderated chat, and AI-assisted commentary and match Q&A.

## Features

- Fan signup and login with JWT authentication and bcrypt password hashing.
- Fan and admin roles, with database-backed admin checks on protected scoring routes.
- Live scorecards and ball-by-ball history.
- WebSocket delivery of ball events, chat messages, and commentary.
- Sequence-numbered ball replay on reconnect.
- Optional Redis Pub/Sub for sharing live events across multiple backend instances.
- Over predictions, points, and leaderboard.
- Authenticated fan chat with rate limiting and AI moderation.
- Asynchronous AI commentary with factual local fallback.
- Ask Match answers grounded in stored match data.
- Admin simulator controls and manual scoring.
- Browser push notifications for wicket alerts, backed by persisted subscriptions and a service worker.
- Installable Progressive Web App (PWA) with offline app shell and cached last-known match scorecards.
- Responsive React interface and admin scoring console.

## Tech stack

- Frontend: React, TypeScript, Vite, Tailwind CSS, Framer Motion.
- Backend: Node.js, TypeScript, Fastify, WebSockets.
- Database: PostgreSQL using pg and SQL schema setup.
- Live event distribution: in-process event bus, with optional Redis Pub/Sub for multi-instance fan-out.
- AI: Google Gemini is primary for Ask Match and innings summaries. Batched ball commentary prefers Groq to conserve Gemini quota and falls back to Gemini if Groq is unavailable or rate-limited. Groq also handles chat moderation.
- Validation and tests: Zod and Node.js built-in test runner.

## Repository layout

~~~text
krikbuzz-live/
├── frontend/       # React + Vite application
└── server/         # Fastify API, WebSocket hub, database and tests
~~~

## Requirements

- Node.js 20 or newer (use a current LTS release).
- npm.
- PostgreSQL database.
- Groq API key for chat moderation and AI fallback.
- Gemini API key for primary Ask Match and AI commentary responses.
- Redis is optional for local single-instance development and required for shared live-event fan-out across multiple backend instances.

## Local setup

### 1. Configure the backend

Open a terminal in the server directory and install dependencies:

~~~bash
cd server
npm install
~~~

Create server/.env (do not commit this file):

~~~env
PORT=3000
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
JWT_SECRET=replace-with-a-random-secret-at-least-32-characters
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=replace-with-a-strong-admin-password
GROQ_API_KEY=your-groq-api-key
GROQ_MODERATION_MODEL=openai/gpt-oss-120b
# Groq handles chat moderation and is preferred for batched commentary; Gemini remains its fallback
GROQ_AI_MODEL=openai/gpt-oss-120b
GEMINI_API_KEY=your-gemini-api-key
# Gemini is primary for Ask Match and innings summaries, and fallback for batched commentary
GEMINI_AI_MODEL=gemini-3.5-flash-lite
# Optional: enable cross-instance live events with a Redis connection URL
# REDIS_URL=rediss://default:YOUR_PASSWORD@YOUR_REDIS_HOST:6379
SIM_AUTOSTART=true
# Enable only behind a trusted reverse proxy; otherwise keep false
TRUST_PROXY=false
SIM_OVERS=5
SIM_BALL_MS=2000
# Optional: configure browser push notifications (generate with: npx web-push generate-vapid-keys)
# VAPID_PUBLIC_KEY=your-public-key
# VAPID_PRIVATE_KEY=your-private-key
# VAPID_SUBJECT=mailto:admin@example.com
~~~

The database schema is initialized by the server at startup. If admin credentials are configured, the matching account is created or updated with the admin role at startup. Keep these credentials private.

When REDIS_URL is absent, the server uses its existing in-process event bus (suitable for one backend instance). When REDIS_URL is set, the server connects to Redis Pub/Sub and forwards ball, chat, and commentary events to other instances. All instances that should share events must use the same Redis deployment and channel configuration. If Redis is configured but unavailable at startup, the server exits rather than silently running without cross-instance fan-out.

Start the backend:

~~~bash
npm run dev
~~~

The API listens on http://localhost:3000. Check GET /api/health; the expected response is:

~~~json
{ "status": "ok" }
~~~

### 2. Configure and start the frontend

In a second terminal:

~~~bash
cd frontend
npm install
npm run dev
~~~

Open the local URL printed by Vite (normally http://localhost:5173). The Vite development server proxies /api and /ws requests to the backend on port 3000. The app registers a service worker, caches the app shell and latest match/ball responses for offline viewing, and can be installed from a supported browser's install prompt or menu. Load the match while online at least once before testing its saved scorecard offline.

## Useful commands

Run commands from the relevant directory.

| Directory | Command | Purpose |
|---|---|---|
| server/ | npm run dev | Start backend in watch mode |
| server/ | npm run build | Compile backend TypeScript |
| server/ | npm test | Run API and WebSocket tests |
| server/ | npm start | Start compiled backend |
| frontend/ | npm run dev | Start Vite development server |
| frontend/ | npm run build | Type-check and build frontend |
| frontend/ | npm run preview | Preview production frontend build |

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/health | Health check |
| POST | /api/auth/signup | Register a fan |
| POST | /api/auth/login | Log in |
| GET | /api/me | Get authenticated user |
| GET | /api/push/config | Check whether browser push is configured |
| POST | /api/push/subscribe | Save an authenticated browser push subscription |
| DELETE | /api/push/subscribe | Remove the current user's push subscription |
| GET | /api/matches | List matches and scorecards |
| GET | /api/matches/:id | Match details |
| GET | /api/matches/:id/balls?since=SEQ | Replay balls after a sequence |
| POST | /api/matches/:id/predictions | Submit an over prediction |
| GET | /api/matches/:id/leaderboard | Get prediction leaderboard |
| POST | /api/matches/:id/chat | Send a moderated chat message |
| GET | /api/matches/:id/chat | Read chat history |
| POST | /api/matches/:id/ask | Ask a question about the match |
| POST | /api/matches/:id/simulate | Admin simulator controls |
| POST | /api/matches/:id/score | Admin manual scoring |

Protected HTTP endpoints use the Authorization: Bearer <token> header.

The WebSocket endpoint is /ws?matchId=<match-id>&since=<last-sequence>. Ball events contain an increasing seq value. A reconnecting client supplies its last processed sequence so the server can replay missed balls before continuing with live events.

## Tests

From server/:

~~~bash
npm test
~~~

The automated suite covers authentication, push configuration and subscription authorization, admin-only scoring and simulation authorization, match and ball replay APIs, cricket scoring and extras validation, prediction validation and leaderboard, chat validation/history/rate limiting/moderation parsing, and grounded Ask Match refusal cases. WebSocket delivery and reconnect replay are checked by the separate integration commands below.

For live WebSocket integration checks (backend running, PostgreSQL configured, and admin credentials in `server/.env`):

~~~bash
npm run test:websocket
npm run test:websocket:load
npm run test:predictions
~~~

The first command verifies reconnect replay and two-client fan-out. The second connects 50 clients and reports delivery count, p95/max latency measured from the server's broadcast start to client receipt, and duplicate deliveries. The prediction command pauses the demo simulator, creates a temporary match, checks simultaneous duplicate submissions, concurrent submissions by different fans, and rejection after an over starts, then cleans up and restarts the simulator. These integration checks require the backend running and `DATABASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` configured in `server/.env`. Run `npm run test:redis` separately to verify cross-instance Redis fan-out.

## Deployment notes

- Configure environment variables in the hosting provider; never upload .env or expose API keys in the frontend.
- Use managed PostgreSQL and a strong, unique JWT_SECRET of at least 32 characters.
- For multiple backend instances, configure the same REDIS_URL on every instance to share live ball, chat, and commentary events. Run the demo simulator on one designated instance only (`SIM_AUTOSTART=true`); set `SIM_AUTOSTART=false` on replicas and do not start another simulator through their admin controls. Redis Pub/Sub provides event fan-out, not simulator leader election.
- Route HTTP /api requests and WebSocket /ws upgrades to the backend. Serve the frontend on the same origin or use a reverse proxy that preserves these paths.
- Enable HTTPS/WSS in production. Browser push requires HTTPS (localhost is allowed for development) and the VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT environment variables. Generate a key pair with `npx web-push generate-vapid-keys`; keep the private key secret. Users must enable notifications in their browser.
- Redis Pub/Sub distributes live events but is not a durable message queue. PostgreSQL ball history remains the source for reconnect replay; chat history is read from PostgreSQL.
- Load-test before making concurrency or availability claims. The automated WebSocket test checks correctness; it does not prove support for 100,000 concurrent connections.
- Set SIM_AUTOSTART=false when the demo simulator should not start automatically. In a multi-instance deployment, enable it on one designated instance only.
- Keep TRUST_PROXY=false unless requests arrive through a reverse proxy whose forwarded headers are controlled by infrastructure you trust. Set TRUST_PROXY=true only in that deployment topology.

## Current scope and limitations

This project currently uses a demo match simulator and is not connected to an official live cricket data provider. Team/player directory entries are reference content, not a verified live squad feed. AI output is best-effort and falls back to factual local commentary when the provider is unavailable or rate-limited.
