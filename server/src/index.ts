import 'dotenv/config';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';

const app = Fastify({ logger: true });
await app.register(helmet);

app.get('/api/health', async () => ({ status: 'ok' }));

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });