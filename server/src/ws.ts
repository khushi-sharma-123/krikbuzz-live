import type { FastifyInstance } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import { pool } from './db.js';
import {
  bus,
  addMatchViewer,
  removeMatchViewer,
  emitProviderMatch,
  type ChatDTO,
  type CommentaryDTO,
} from './events.js';
import { getProviderMatches, refreshProviderMatches, type ProviderMatchDTO } from './cricket-provider.js';
import { BALL_COLUMNS, toBallDTO, type BallDTO, type BallRow } from './scoreboard.js';

type Client = {
  socket: WebSocket;
  matchId: string;
  lastSeq: number;
  pending: BallDTO[] | null;
  alive: boolean;
  provider: boolean;
};

type ProviderMatchMessage = { type: 'provider_match'; match: ProviderMatchDTO };

const PAGE = 500;
const MAX_BUFFERED = 5 * 1024 * 1024;
const PROVIDER_REFRESH_MS = 60 * 60 * 1000;

export async function wsHub(app: FastifyInstance) {
  const clients = new Set<Client>();

  const onChat = (message: ChatDTO) => {
    const payload = JSON.stringify(message);
    for (const c of clients) {
      if (!c.provider && c.matchId === message.matchId && c.socket.readyState === 1) {
        if (c.socket.bufferedAmount > MAX_BUFFERED) c.socket.terminate();
        else c.socket.send(payload);
      }
    }
  };

  const onCommentary = (message: CommentaryDTO) => {
    const payload = JSON.stringify(message);
    for (const c of clients) {
      if (!c.provider && c.matchId === message.matchId && c.socket.readyState === 1) {
        if (c.socket.bufferedAmount > MAX_BUFFERED) c.socket.terminate();
        else c.socket.send(payload);
      }
    }
  };

  const onProviderMatch = (message: ProviderMatchMessage) => {
    const payload = JSON.stringify(message);
    for (const c of clients) {
      if (!c.provider || c.matchId !== `provider:${message.match.id}` || c.socket.readyState !== 1) continue;
      if (c.socket.bufferedAmount > MAX_BUFFERED) c.socket.terminate();
      else c.socket.send(payload);
    }
  };

  const onBall = (ball: BallDTO) => {
    const msg = JSON.stringify(ball);
    for (const c of clients) {
      if (c.provider || c.matchId !== ball.matchId) continue;
      if (c.pending) c.pending.push(ball);
      else deliver(c, ball, msg);
    }
  };

  function deliver(c: Client, ball: BallDTO, msg = JSON.stringify(ball)) {
    if (ball.seq <= c.lastSeq || c.socket.readyState !== 1) return;
    if (c.socket.bufferedAmount > MAX_BUFFERED) return c.socket.terminate();
    c.socket.send(msg);
    c.lastSeq = ball.seq;
  }

  async function replay(c: Client) {
    let after = c.lastSeq;
    while (c.socket.readyState === 1) {
      const { rows } = await pool.query<BallRow>(
        `select ${BALL_COLUMNS} from balls
         where match_id = $1 and seq > $2 order by seq limit $3`,
        [c.matchId, after, PAGE],
      );
      for (const row of rows) deliver(c, toBallDTO(c.matchId, row));
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1].seq;
    }
  }

  bus.on('ball', onBall);
  bus.on('chat', onChat);
  bus.on('commentary', onCommentary);
  bus.on('provider_match', onProviderMatch);

  // Provider currentMatches is a shared snapshot, not a per-fan feed. Refresh
  // at most once an hour while at least one provider match is being watched.
  const providerRefresh = setInterval(async () => {
    const activeIds = new Set(
      [...clients].filter((client) => client.provider).map((client) => client.matchId.slice('provider:'.length)),
    );
    if (!activeIds.size) return;
    try {
      const matches = await refreshProviderMatches();
      for (const match of matches) {
        if (activeIds.has(match.id)) emitProviderMatch(match);
      }
    } catch (err) {
      app.log.warn({ err }, 'Provider WebSocket refresh failed; clients retain the last known score');
    }
  }, PROVIDER_REFRESH_MS);

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.socket.terminate();
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }, 30_000);

  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    clearInterval(providerRefresh);
    bus.off('ball', onBall);
    bus.off('chat', onChat);
    bus.off('commentary', onCommentary);
    bus.off('provider_match', onProviderMatch);
  });

  app.get<{ Querystring: { matchId?: string; since?: string } }>(
    '/ws',
    { websocket: true },
    (socket, req) => {
      const requestedMatchId = req.query.matchId ?? 'demo';
      const isProvider = requestedMatchId.startsWith('provider:');
      const matchId = isProvider ? requestedMatchId.slice('provider:'.length) : requestedMatchId;
      const since = req.query.since === undefined ? null : Number(req.query.since);

      if (isProvider && (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(matchId) || since !== null)) {
        socket.close(1008, 'invalid provider subscription');
        return;
      }
      if (!isProvider && since !== null && (!Number.isSafeInteger(since) || since < 0)) {
        socket.close(1008, 'invalid since');
        return;
      }

      const c: Client = {
        socket,
        matchId: isProvider ? `provider:${matchId}` : matchId,
        lastSeq: since ?? 0,
        pending: !isProvider && since !== null ? [] : null,
        alive: true,
        provider: isProvider,
      };
      clients.add(c);
      if (!isProvider) addMatchViewer(matchId);
      socket.on('pong', () => (c.alive = true));
      socket.on('close', () => {
        clients.delete(c);
        if (!isProvider) removeMatchViewer(matchId);
      });
      socket.on('error', () => socket.terminate());

      if (isProvider) {
        void getProviderMatches()
          .then((result) => {
            if (socket.readyState !== 1) return;
            const selected = result.matches.find((item) => item.id === matchId);
            if (!selected) {
              socket.send(JSON.stringify({ type: 'provider_match_unavailable', matchId }));
              socket.close(1008, 'provider match unavailable');
              return;
            }
            socket.send(JSON.stringify({ type: 'provider_match', match: selected }));
          })
          .catch((err) => {
            req.log.warn({ err, matchId }, 'Unable to send initial provider match snapshot');
            if (socket.readyState === 1) socket.close(1011, 'provider snapshot unavailable');
          });
        return;
      }

      if (since === null) return;
      replay(c)
        .then(() => {
          const held = c.pending ?? [];
          c.pending = null;
          for (const heldBall of held) deliver(c, heldBall);
        })
        .catch((err) => {
          req.log.error({ err }, 'replay failed');
          socket.close(1011, 'replay failed');
        });
    },
  );
}
