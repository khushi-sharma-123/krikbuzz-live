import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from './db.js';
import { requireAdmin } from './auth.js';
import { SIM_OVERS } from './config.js';
import { BALL_COLUMNS, computeScoreboard, toBallDTO, type BallRow } from './scoreboard.js';
import { emitBall } from './events.js';
import { settlePredictionForBall } from './predictions.js';
import { notifyWicket } from './push.js';
import type { Simulator } from './simulator.js';

export const scoreBody = z.object({
  game: z.number().int().min(1),
  innings: z.number().int().min(1).max(2),
  batter: z.string().trim().min(1).max(80),
  bowler: z.string().trim().min(1).max(80),
  runsBat: z.number().int().min(0).max(6),
  extras: z.number().int().min(0).max(7).default(0),
  extraType: z.enum(['wide', 'noball', 'bye', 'legbye']).nullable().default(null),
  wicket: z.boolean().default(false),
  commentary: z.string().trim().max(500).nullable().optional(),
}).superRefine((v, ctx) => {
  if ((v.extraType === 'wide' || v.extraType === 'noball') && v.extras < 1) {
    ctx.addIssue({ code: 'custom', message: 'Wide and no-ball must include at least one extra run.', path: ['extras'] });
  }
  if (v.extraType === 'wide' && v.runsBat !== 0) {
    ctx.addIssue({ code: 'custom', message: 'Wide deliveries cannot be credited as batter runs.', path: ['runsBat'] });
  }
  if ((v.extraType === 'bye' || v.extraType === 'legbye') && v.runsBat !== 0) {
    ctx.addIssue({ code: 'custom', message: 'Byes and leg-byes cannot be batter runs.', path: ['runsBat'] });
  }
  if (v.extraType === null && v.extras !== 0) {
    ctx.addIssue({ code: 'custom', message: 'Choose an extra type when extras are recorded.', path: ['extraType'] });
  }
});

type MatchRow = { id: string };

export async function registerManualScoringRoutes(app: FastifyInstance, sim: Simulator) {
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/score',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const parsed = scoreBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'invalid_input', details: parsed.error.issues });
      }

      const matchId = req.params.id;
      const input = parsed.data;
      let client: PoolClient | undefined;
      let committedBall: ReturnType<typeof toBallDTO> | null = null;

      try {
        client = await pool.connect();
        // Stop the demo generator before manual scoring. The database lock below
        // also waits for any simulator delivery already in progress.
        if (matchId === sim.matchId) sim.stop();

        await client.query('BEGIN');
        await client.query('select pg_advisory_xact_lock(hashtext($1)::bigint)', [matchId]);

        const match = await client.query<MatchRow>('select id from matches where id = $1', [matchId]);
        if (match.rows.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'match_not_found' });
        }

        const latest = await client.query<{ game: number; innings: number }>(
          'select game, innings from balls where match_id = $1 order by seq desc limit 1',
          [matchId],
        );

        if (latest.rows[0]) {
          const current = latest.rows[0];
          if (input.game < current.game || input.game > current.game + 1) {
            await client.query('ROLLBACK');
            return reply.code(409).send({ error: 'game_not_current' });
          }
          if (input.game === current.game && input.innings < current.innings) {
            await client.query('ROLLBACK');
            return reply.code(409).send({ error: 'innings_not_current' });
          }
          if (input.game === current.game + 1 && (current.innings !== 2 || input.innings !== 1)) {
            await client.query('ROLLBACK');
            return reply.code(409).send({ error: 'game_not_ready' });
          }
          if (input.game === current.game && input.innings === current.innings + 1) {
            if (current.innings !== 1) {
              await client.query('ROLLBACK');
              return reply.code(409).send({ error: 'innings_not_ready' });
            }
            const previousInnings = await client.query<BallRow>(
              `select ${BALL_COLUMNS} from balls
               where match_id = $1 and game = $2 and innings = $3 order by seq`,
              [matchId, current.game, current.innings],
            );
            const previousScore = computeScoreboard(previousInnings.rows, { maxOvers: SIM_OVERS });
            if (!previousScore.inningsComplete) {
              await client.query('ROLLBACK');
              return reply.code(409).send({ error: 'innings_not_complete' });
            }
          }
          if (input.game === current.game + 1) {
            const previousInnings = await client.query<BallRow>(
              `select ${BALL_COLUMNS} from balls
               where match_id = $1 and game = $2 and innings = 2 order by seq`,
              [matchId, current.game],
            );
            const previousScore = computeScoreboard(previousInnings.rows, { maxOvers: SIM_OVERS });
            if (!previousScore.inningsComplete) {
              await client.query('ROLLBACK');
              return reply.code(409).send({ error: 'game_not_complete' });
            }
          }
        } else if (input.game !== 1 || input.innings !== 1) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: 'start_with_first_innings' });
        }

        const inningsResult = await client.query<BallRow>(
          `select ${BALL_COLUMNS} from balls
           where match_id = $1 and game = $2 and innings = $3 order by seq`,
          [matchId, input.game, input.innings],
        );

        let target: number | null = null;
        if (input.innings === 2) {
          const first = await client.query<{ runs: number }>(
            `select coalesce(sum(runs_bat + extras), 0)::int as runs
             from balls where match_id = $1 and game = $2 and innings = 1`,
            [matchId, input.game],
          );
          target = Number(first.rows[0]?.runs ?? 0) + 1;
        }

        const score = computeScoreboard(inningsResult.rows, { maxOvers: SIM_OVERS, target });
        if (score.inningsComplete) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: 'innings_complete' });
        }

        const legalBefore = score.legalBalls;
        const over = Math.floor(legalBefore / 6);
        const isLegal = input.extraType !== 'wide' && input.extraType !== 'noball';
        const ballInOver = isLegal ? (legalBefore % 6) + 1 : legalBefore % 6;
        const seqResult = await client.query<{ seq: number }>(
          'select coalesce(max(seq), 0)::int + 1 as seq from balls where match_id = $1',
          [matchId],
        );
        const seq = seqResult.rows[0].seq;

        const inserted = await client.query<BallRow>(
          `insert into balls
            (match_id, seq, game, innings, over, ball_in_over, batter, bowler,
             runs_bat, extras, extra_type, wicket, is_legal, commentary)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           returning ${BALL_COLUMNS}`,
          [
            matchId, seq, input.game, input.innings, over, ballInOver,
            input.batter, input.bowler, input.runsBat, input.extras,
            input.extraType, input.wicket, isLegal, input.commentary ?? null,
          ],
        );

        await client.query('COMMIT');
        committedBall = toBallDTO(matchId, inserted.rows[0]);
      } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => undefined);
        req.log.error({ err: error }, 'manual scoring failed');
        return reply.code(500).send({ error: 'score_submission_failed' });
      } finally {
        client?.release();
      }

      if (committedBall) {
        // Expose the exact server-side broadcast start for the local load-test harness.
        reply.header('x-ball-broadcast-at', String(Date.now()));
        emitBall(committedBall);
        if (committedBall.wicket) void notifyWicket(committedBall).catch((err) => req.log.error({ err }, 'wicket notification failed'));
        void settlePredictionForBall(committedBall).catch((err) => {
          req.log.error({ err }, 'prediction scoring failed after manual ball');
        });
        return reply.code(201).send({ ball: committedBall });
      }
      return reply.code(500).send({ error: 'score_submission_failed' });
    },
  );
}
