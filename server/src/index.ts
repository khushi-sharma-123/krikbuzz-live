import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { migrate } from './schema.js';
import { authRoutes, seedAdmin } from './auth.js';
import { matchRoutes } from './matches.js';
import { Simulator } from './simulator.js';
import websocket from '@fastify/websocket';
import { wsHub } from './ws.js';
import { initRedisEvents } from './events.js';
import { pushRoutes } from './push.js';
import { cricketProviderRoutes } from './cricket-provider.js';


const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set in server/.env (at least 32 characters)');
}

// Only trust forwarded client IP headers when deployment explicitly sits behind a trusted proxy.
const app = Fastify({ logger: true, trustProxy: process.env.TRUST_PROXY === 'true' ? (_address, hop) => hop < 1 : false });

// Accept an empty body on JSON requests (e.g. POST /simulate with no payload).
app.removeContentTypeParser('application/json');
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
  const text = typeof body === 'string' ? body : body.toString();
  if (text.trim() === '') return done(null, {});
  try {
    done(null, JSON.parse(text));
  } catch {
    const err = new Error('Invalid JSON body') as Error & { statusCode?: number };
    err.statusCode = 400;
    done(err, undefined);
  }
});

await app.register(helmet);
const allowedOrigins = (process.env.FRONTEND_URL ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim());

await app.register(cors, {
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
});
await app.register(rateLimit, { global: false });
await app.register(jwt, { secret: jwtSecret });

await migrate();
await seedAdmin(app.log);

const sim = new Simulator('demo', app.log);
app.addHook('onClose', async () => sim.stop());

app.get('/api/health', async () => ({ status: 'ok' }));
await app.register(authRoutes);
await app.register(pushRoutes);
await app.register(cricketProviderRoutes);
await app.register(async (instance) => matchRoutes(instance, sim));

await app.register(websocket, { options: { maxPayload: 1024 } });
await app.register(wsHub);

// Connect Redis after the WebSocket hub has subscribed to the local event bus.
await initRedisEvents(app);

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });

// The demo match is always live. Set SIM_AUTOSTART=false to disable (e.g. in tests).
if (process.env.SIM_AUTOSTART !== 'false') {
  await sim.start();
}
