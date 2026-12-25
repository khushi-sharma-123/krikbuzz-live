import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from './db.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; role: 'fan' | 'admin' };
    user: { sub: string; role: 'fan' | 'admin' };
  }
}

const signupBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72),
  name: z.string().trim().min(1).max(60),
});

const loginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(72),
});

type UserRow = { id: string; email: string; name: string; role: 'fan' | 'admin'; password_hash: string };

function publicUser(u: UserRow) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

// Stable rate-limit key for authenticated routes. Invalid or absent tokens fall back to IP.
export async function userRateLimitKey(req: FastifyRequest): Promise<string> {
  try {
    await req.jwtVerify();
    return `user:${req.user.sub}`;
  } catch {
    return `ip:${req.ip}`;
  }
}

// Use as preHandler on routes that need a logged-in user.
export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  try {
    await req.jwtVerify();
  } catch {
    return reply.code(401).send({ error: 'unauthorized' });
  }
}

// Use as preHandler on admin-only routes. Role is re-checked in the DB,
// so a stale or forged token claim can never grant admin access.
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  try {
    await req.jwtVerify();
  } catch {
    return reply.code(401).send({ error: 'unauthorized' });
  }
  const { rows } = await pool.query('select role from users where id = $1', [req.user.sub]);
  if (rows[0]?.role !== 'admin') {
    return reply.code(403).send({ error: 'forbidden' });
  }
}

export async function seedAdmin(log: FastifyInstance['log']) {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    log.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set, skipping admin seed');
    return;
  }
  const hash = await bcrypt.hash(password, 10);
  await pool.query(
    `insert into users (email, name, password_hash, role)
     values ($1, 'Admin', $2, 'admin')
     on conflict (email) do update set role = 'admin', password_hash = excluded.password_hash`,
    [email, hash],
  );
  log.info('admin account ready');
}

export async function authRoutes(app: FastifyInstance) {
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/api/auth/signup', limit, async (req, reply) => {
    const parsed = signupBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_input', details: parsed.error.issues });
    }
    const { email, password, name } = parsed.data;
    const hash = await bcrypt.hash(password, 10);
    // Role is never read from the request: signups are always fans.
    const { rows } = await pool.query<UserRow>(
      `insert into users (email, name, password_hash, role)
       values ($1, $2, $3, 'fan')
       on conflict (email) do nothing
       returning id, email, name, role, password_hash`,
      [email, name, hash],
    );
    if (rows.length === 0) {
      return reply.code(409).send({ error: 'email_taken' });
    }
    const user = rows[0];
    const token = app.jwt.sign({ sub: user.id, role: user.role }, { expiresIn: '7d' });
    return reply.code(201).send({ token, user: publicUser(user) });
  });

  app.post('/api/auth/login', limit, async (req, reply) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_input', details: parsed.error.issues });
    }
    const { email, password } = parsed.data;
    const { rows } = await pool.query<UserRow>(
      'select id, email, name, role, password_hash from users where email = $1',
      [email],
    );
    const user = rows[0];
    // Same error for unknown email and wrong password, so accounts can't be enumerated.
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !ok) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    const token = app.jwt.sign({ sub: user.id, role: user.role }, { expiresIn: '7d' });
    return { token, user: publicUser(user) };
  });

  app.get('/api/me', { preHandler: authenticate }, async (req) => {
    const { rows } = await pool.query<UserRow>(
      'select id, email, name, role, password_hash from users where id = $1',
      [req.user.sub],
    );
    return { user: publicUser(rows[0]) };
  });

  // Temporary route to verify the admin check. Delete once /simulate exists.
  app.get('/api/admin/ping', { preHandler: requireAdmin }, async () => ({ ok: true }));
}