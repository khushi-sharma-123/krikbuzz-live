import 'dotenv/config';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { migrate } from './schema.js';
import { authRoutes, seedAdmin } from './auth.js';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set in server/.env (at least 32 characters)');
}

const app = Fastify({ logger: true, trustProxy: true });

await app.register(helmet);
await app.register(rateLimit, { global: false });
await app.register(jwt, { secret: jwtSecret });

await migrate();
await seedAdmin(app.log);

app.get('/api/health', async () => ({ status: 'ok' }));
await app.register(authRoutes);

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });