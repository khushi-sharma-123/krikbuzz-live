import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import webpush from 'web-push';
import { pool } from './db.js';
import { authenticate } from './auth.js';
import type { BallDTO } from './scoreboard.js';

const publicKey = process.env.VAPID_PUBLIC_KEY;
const privateKey = process.env.VAPID_PRIVATE_KEY;
const subject = process.env.VAPID_SUBJECT;
const configured = Boolean(publicKey && privateKey && subject);

if (configured) webpush.setVapidDetails(subject!, publicKey!, privateKey!);

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).refine((value) => value.startsWith('https://'), 'Push endpoint must use HTTPS'),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(20).max(256),
    auth: z.string().min(10).max(256),
  }),
});
const subscribeSchema = z.object({
  matchId: z.string().trim().min(1).max(100),
  subscription: subscriptionSchema,
});
const unsubscribeSchema = z.object({ endpoint: z.string().url().max(2048).refine((value) => value.startsWith('https://'), 'Push endpoint must use HTTPS') });

export async function pushRoutes(app: FastifyInstance) {
  app.get('/api/push/config', async () => ({
    enabled: configured,
    publicKey: configured ? publicKey : null,
  }));

  app.post('/api/push/subscribe', { preHandler: authenticate }, async (req, reply) => {
    if (!configured) return reply.code(503).send({ error: 'push_not_configured' });
    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_subscription' });
    const { matchId, subscription } = parsed.data;
    const match = await pool.query('select 1 from matches where id = $1', [matchId]);
    if (!match.rowCount) return reply.code(404).send({ error: 'match_not_found' });
    await pool.query(
      'insert into push_subscriptions (endpoint, user_id, match_id, subscription) values ($1, $2, $3, $4::jsonb) on conflict (endpoint) do update set user_id = excluded.user_id, match_id = excluded.match_id, subscription = excluded.subscription, updated_at = now()',
      [subscription.endpoint, req.user.sub, matchId, JSON.stringify(subscription)],
    );
    return reply.code(201).send({ subscribed: true });
  });

  app.delete('/api/push/subscribe', { preHandler: authenticate }, async (req, reply) => {
    const parsed = unsubscribeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_subscription' });
    await pool.query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [parsed.data.endpoint, req.user.sub]);
    return { subscribed: false };
  });
}

export async function notifyWicket(ball: BallDTO): Promise<void> {
  if (!ball.wicket || !configured) return;
  const { rows } = await pool.query<{ endpoint: string; subscription: unknown }>(
    'select endpoint, subscription from push_subscriptions where match_id = $1',
    [ball.matchId],
  );
  if (!rows.length) return;
  const payload = JSON.stringify({
    title: 'WICKET! • Krikbuzz Live',
    body: ball.batter + ' is out! ' + ball.bowler + ' takes the wicket.',
    tag: 'krikbuzz-' + ball.matchId + '-wicket-' + ball.seq,
    url: '/',
    matchId: ball.matchId,
    seq: ball.seq,
  });
  await Promise.all(rows.map(async (row) => {
    try {
      await webpush.sendNotification(row.subscription as webpush.PushSubscription, payload, { TTL: 120, urgency: 'high' });
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await pool.query('delete from push_subscriptions where endpoint = $1', [row.endpoint]);
      } else {
        console.error('Wicket push delivery failed:', error);
      }
    }
  }));
}
