import type { FastifyInstance } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import { pool } from './db.js';
import { bus, type ChatDTO, type CommentaryDTO } from './events.js';
import { BALL_COLUMNS, toBallDTO, type BallDTO, type BallRow } from './scoreboard.js';

type Client = {
  socket: WebSocket;
  matchId: string;
  lastSeq: number;
  pending: BallDTO[] | null; // holds live balls while a replay is running
  alive: boolean;
};

const PAGE = 500;
const MAX_BUFFERED = 5 * 1024 * 1024; // drop clients that stop reading

export async function wsHub(app: FastifyInstance) {
  const clients = new Set<Client>();

  const onChat = (message: ChatDTO) => {
    const payload = JSON.stringify(message);
    for (const c of clients) {
      if (c.matchId === message.matchId && c.socket.readyState === 1) {
        if (c.socket.bufferedAmount > MAX_BUFFERED) c.socket.terminate();
        else c.socket.send(payload);
      }
    }
  };

  const onCommentary = (message: CommentaryDTO) => {
    const payload = JSON.stringify(message);
    for (const c of clients) {
      if (c.matchId === message.matchId && c.socket.readyState === 1) {
        if (c.socket.bufferedAmount > MAX_BUFFERED) c.socket.terminate();
        else c.socket.send(payload);
      }
    }
  };

  const onBall = (ball: BallDTO) => {
    const msg = JSON.stringify(ball); // serialise once for everyone
    for (const c of clients) {
      if (c.matchId !== ball.matchId) continue;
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
    bus.off('ball', onBall);
    bus.off('chat', onChat);
    bus.off('commentary', onCommentary);
  });

  app.get<{ Querystring: { matchId?: string; since?: string } }>(
    '/ws',
    { websocket: true },
    (socket, req) => {
      const since = req.query.since === undefined ? null : Number(req.query.since);
      if (since !== null && (!Number.isSafeInteger(since) || since < 0)) {
        socket.close(1008, 'invalid since');
        return;
      }
      const c: Client = {
        socket,
        matchId: req.query.matchId ?? 'demo',
        lastSeq: since ?? 0,
        pending: since === null ? null : [], // register BEFORE reading the database
        alive: true,
      };
      clients.add(c);
      socket.on('pong', () => (c.alive = true));
      socket.on('close', () => clients.delete(c));
      socket.on('error', () => socket.terminate());

      if (since === null) return;
      replay(c)
        .then(() => {
          const held = c.pending ?? [];
          c.pending = null;
          for (const ball of held) deliver(c, ball);
        })
        .catch((err) => {
          req.log.error({ err }, 'replay failed');
          socket.close(1011, 'replay failed'); // client reconnects with its last seq
        });
    },
  );
}