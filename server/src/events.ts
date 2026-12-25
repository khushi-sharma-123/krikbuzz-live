import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createClient } from 'redis';
import type { FastifyInstance } from 'fastify';
import type { BallDTO } from './scoreboard.js';
import type { ProviderMatchDTO } from './cricket-provider.js';

// Local delivery remains fast; Redis optionally forwards events to other instances.
export const bus = new EventEmitter();
bus.setMaxListeners(0);

// Per-instance WebSocket presence. In a multi-instance deployment, the instance
// that has viewers receives Redis-forwarded balls and can enqueue commentary.
const matchViewers = new Map<string, number>();

export function addMatchViewer(matchId: string): void {
  matchViewers.set(matchId, (matchViewers.get(matchId) ?? 0) + 1);
}

export function removeMatchViewer(matchId: string): void {
  const remaining = (matchViewers.get(matchId) ?? 0) - 1;
  if (remaining > 0) matchViewers.set(matchId, remaining);
  else matchViewers.delete(matchId);
}

export function hasMatchViewers(matchId: string): boolean {
  return (matchViewers.get(matchId) ?? 0) > 0;
}

export function watchedMatchIds(): string[] {
  return [...matchViewers.keys()];
}

export type ChatDTO = {
  type: 'chat';
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  ts: string;
};

export type CommentaryDTO = {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
};

type ProviderMatchEvent = { type: 'provider_match'; match: ProviderMatchDTO };

type SharedEvent =
  | { type: 'provider_match'; payload: ProviderMatchEvent }
  | { type: 'ball'; payload: BallDTO }
  | { type: 'chat'; payload: ChatDTO }
  | { type: 'commentary'; payload: CommentaryDTO };

type RedisEnvelope = SharedEvent & { origin: string };

const CHANNEL = 'krikbuzz:live-events';
const instanceId = randomUUID();

let publisher: ReturnType<typeof createClient> | null = null;

function publish(event: SharedEvent): void {
  if (!publisher?.isReady) return;

  const envelope: RedisEnvelope = { ...event, origin: instanceId };
  void publisher.publish(CHANNEL, JSON.stringify(envelope)).catch((err: unknown) => {
    // Local delivery has already happened; Redis is only the cross-instance layer.
    console.error('Redis event publish failed:', err);
  });
}

export function emitProviderMatch(match: ProviderMatchDTO): void {
  bus.emit('provider_match', { type: 'provider_match', match } satisfies ProviderMatchEvent);
  publish({ type: 'provider_match', payload: { type: 'provider_match', match } });
}

export function emitBall(ball: BallDTO): void {
  bus.emit('ball', ball);
  publish({ type: 'ball', payload: ball });
}

export function emitChat(message: ChatDTO): void {
  bus.emit('chat', message);
  publish({ type: 'chat', payload: message });
}

export function emitCommentary(message: CommentaryDTO): void {
  bus.emit('commentary', message);
  publish({ type: 'commentary', payload: message });
}

/**
 * Enables cross-instance fan-out when REDIS_URL is configured.
 * Incoming messages are delivered directly to the local bus (not emit*),
 * preventing a Redis publish loop. The origin check prevents self-echo.
 */
export async function initRedisEvents(app: FastifyInstance): Promise<void> {
  const url = process.env.REDIS_URL;
  if (!url) {
    app.log.info('REDIS_URL not set; using the single-instance in-process event bus');
    return;
  }

  const pub = createClient({ url });
  const sub = pub.duplicate();

  pub.on('error', (err) => app.log.error({ err }, 'Redis publisher error'));
  sub.on('error', (err) => app.log.error({ err }, 'Redis subscriber error'));

  try {
    await Promise.all([pub.connect(), sub.connect()]);
    await sub.subscribe(CHANNEL, (raw) => {
      try {
        const event = JSON.parse(raw) as RedisEnvelope;
        if (event.origin === instanceId) return;

        if (event.type === 'provider_match') bus.emit('provider_match', event.payload);
        else if (event.type === 'ball') bus.emit('ball', event.payload);
        else if (event.type === 'chat') bus.emit('chat', event.payload);
        else if (event.type === 'commentary') bus.emit('commentary', event.payload);
      } catch (err) {
        app.log.warn({ err }, 'Ignoring invalid Redis live event');
      }
    });

    publisher = pub;
    app.log.info('Redis Pub/Sub connected; live events are shared across instances');

    app.addHook('onClose', async () => {
      publisher = null;
      await Promise.allSettled([sub.unsubscribe(CHANNEL)]);
      await Promise.allSettled([pub.quit(), sub.quit()]);
    });
  } catch (err) {
    await Promise.allSettled([
      pub.isOpen ? pub.quit() : Promise.resolve(),
      sub.isOpen ? sub.quit() : Promise.resolve(),
    ]);
    throw new Error('REDIS_URL is configured but Redis could not be connected', { cause: err });
  }
}
