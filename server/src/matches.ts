import { registerPredictionRoutes } from './predictions.js';
import { registerManualScoringRoutes } from './manual-scoring.js';
import { registerChatRoutes } from './chat.js';
import { registerAiRoutes } from './ai.js';
import type { FastifyInstance } from 'fastify';

import { z } from 'zod';
import { pool } from './db.js';
import { requireAdmin } from './auth.js';
import { SIM_OVERS } from './config.js';
import {
  BALL_COLUMNS,
  computeScoreboard,
  toBallDTO,
  type BallRow,
  type Scoreboard,
} from './scoreboard.js';
import type { Simulator } from './simulator.js';

type MatchRow = { id: string; name: string; team_a: string; team_b: string; status: string };

export async function getScoreboard(matchId: string): Promise<Scoreboard> {
  const last = await pool.query<{ game: number; innings: number }>(
    'select game, innings from balls where match_id = $1 order by seq desc limit 1',
    [matchId],
  );
  if (last.rows.length === 0) {
    return computeScoreboard([], { maxOvers: SIM_OVERS });
  }
  const { game, innings } = last.rows[0];
  const cur = await pool.query<BallRow>(
    `select ${BALL_COLUMNS} from balls
     where match_id = $1 and game = $2 and innings = $3 order by seq`,
    [matchId, game, innings],
  );
  let target: number | null = null;
  if (innings === 2) {
    const first = await pool.query<{ runs: number }>(
      `select coalesce(sum(runs_bat + extras), 0)::int as runs from balls
       where match_id = $1 and game = $2 and innings = 1`,
      [matchId, game],
    );
    target = first.rows[0].runs + 1;
  }
  return computeScoreboard(cur.rows, { maxOvers: SIM_OVERS, target });
}

function matchSummary(m: MatchRow, score: Scoreboard) {
  const battingTeam =
    score.innings === null ? null : score.innings % 2 === 1 ? m.team_a : m.team_b;
  return {
    id: m.id,
    name: m.name,
    teamA: m.team_a,
    teamB: m.team_b,
    status: m.status,
    battingTeam,
    score,
  };
}

const ballsQuery = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100000).default(100000),
});

const simulateBody = z.object({
  action: z.enum(['start', 'stop', 'reset']).default('start'),
});

export async function matchRoutes(app: FastifyInstance, sim: Simulator) {
  app.get('/api/matches', async () => {
    const { rows } = await pool.query<MatchRow>(
      'select id, name, team_a, team_b, status from matches order by created_at',
    );
    const matches = await Promise.all(rows.map(async (m) => matchSummary(m, await getScoreboard(m.id))));
    return { matches };
   
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (req, reply) => {
    const { rows } = await pool.query<MatchRow>(
      'select id, name, team_a, team_b, status from matches where id = $1',
      [req.params.id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'match_not_found' });
    return { match: matchSummary(rows[0], await getScoreboard(rows[0].id)) };
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id/balls', async (req, reply) => {
    const q = ballsQuery.safeParse(req.query);
    if (!q.success) {
      return reply.code(400).send({ error: 'invalid_input', details: q.error.issues });
    }
    const exists = await pool.query('select 1 from matches where id = $1', [req.params.id]);
    if (exists.rows.length === 0) return reply.code(404).send({ error: 'match_not_found' });

    const { rows } = await pool.query<BallRow>(
      `select ${BALL_COLUMNS} from balls
       where match_id = $1 and seq > $2 order by seq asc limit $3`,
      [req.params.id, q.data.since, q.data.limit],
    );
    return { balls: rows.map((b) => toBallDTO(req.params.id, b)) };
  });

  // Admin only. onRequest runs before the body is parsed, so a fan or an
  // anonymous caller is rejected (403 / 401) no matter what they send.
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { onRequest: requireAdmin },
    async (req, reply) => {
      const body = simulateBody.safeParse(req.body ?? {});
      if (!body.success) {
        return reply.code(400).send({ error: 'invalid_input', details: body.error.issues });
      }
      const exists = await pool.query('select 1 from matches where id = $1', [req.params.id]);
      if (exists.rows.length === 0) return reply.code(404).send({ error: 'match_not_found' });
      if (req.params.id !== sim.matchId) {
        return reply.code(400).send({ error: 'match_not_simulated' });
      }

      const { action } = body.data;
      if (action === 'stop') sim.stop();
      else if (action === 'reset') {
        if (!sim.isRunning()) await sim.start();
        else sim.reset();
      } else await sim.start();

      return { status: sim.isRunning() ? 'running' : 'stopped', game: sim.currentGame() };
    },
  );
    // Register prediction and leaderboard endpoints.
  await registerPredictionRoutes(app, sim);
  await registerManualScoringRoutes(app, sim);
  await registerChatRoutes(app);
  await registerAiRoutes(app);
}