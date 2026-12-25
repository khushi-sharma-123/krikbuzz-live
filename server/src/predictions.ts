
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import type { Simulator } from './simulator.js';
import { z } from 'zod';
import { pool } from './db.js';
import { authenticate } from './auth.js';
import { SIM_OVERS } from './config.js';
import {
  BALL_COLUMNS,
  computeScoreboard,
  overBucket,
  type BallDTO,
  type BallRow,
  type PredictionBucket,
} from './scoreboard.js';

const predictionBody = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(SIM_OVERS - 1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

type LatestBall = {
  game: number;
  innings: number;
};

function adjacentBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): boolean {
  const order: PredictionBucket[] = ['0-5', '6-10', '11+'];
  return Math.abs(order.indexOf(predicted) - order.indexOf(actual)) === 1;
}

/**
 * Called after a ball is persisted.
 * Scores predictions only when the over is complete or the innings ends.
 */
export async function settlePredictionForBall(ball: BallDTO): Promise<void> {
  const result = await pool.query<BallRow>(
    `select ${BALL_COLUMNS}
     from balls
     where match_id = $1 and game = $2 and innings = $3
     order by seq`,
    [ball.matchId, ball.game, ball.innings],
  );

  const inningsBalls = result.rows;

  let target: number | null = null;

  if (ball.innings === 2) {
    const firstInnings = await pool.query<{ runs: number }>(
      `select coalesce(sum(runs_bat + extras), 0)::int as runs
       from balls
       where match_id = $1 and game = $2 and innings = 1`,
      [ball.matchId, ball.game],
    );

    target = Number(firstInnings.rows[0]?.runs ?? 0) + 1;
  }

  const score = computeScoreboard(inningsBalls, {
    maxOvers: SIM_OVERS,
    target,
  });

  const legalBallsInOver = inningsBalls.filter(
    (b) => b.over === ball.over && b.is_legal,
  ).length;

  // An over is settled after six legal balls, or when the innings ends early.
  if (legalBallsInOver < 6 && !score.inningsComplete) {
    return;
  }

  if (score.inningsComplete) {
    // Settle every remaining prediction when an innings ends. The LEFT JOIN
    // treats an over that was never bowled as zero runs instead of Pending.
    await pool.query(
      `with predicted_over_runs as (
         select p.id, coalesce(sum(b.runs_bat + b.extras), 0)::int as runs
         from predictions p
         left join balls b
           on b.match_id = p.match_id
          and b.game = p.game
          and b.innings = p.innings
          and b.over = p.over
         where p.match_id = $1 and p.game = $2 and p.innings = $3
           and p.points is null
         group by p.id
       )
       update predictions p
       set points = case
         when p.bucket = case
           when r.runs <= 5 then '0-5'
           when r.runs <= 10 then '6-10'
           else '11+'
         end then 10
         when
           (p.bucket = '0-5' and r.runs between 6 and 10)
           or (p.bucket = '6-10' and r.runs <= 5)
           or (p.bucket = '6-10' and r.runs > 10)
           or (p.bucket = '11+' and r.runs between 6 and 10)
         then 3
         else 0
       end
       from predicted_over_runs r
       where p.id = r.id and p.points is null`,
      [ball.matchId, ball.game, ball.innings],
    );
  } else {
    const actualRuns = inningsBalls
      .filter((b) => b.over === ball.over)
      .reduce((sum, b) => sum + b.runs_bat + b.extras, 0);

    const actualBucket = overBucket(actualRuns);

    await pool.query(
      `update predictions
       set points = case
         when bucket = $5 then 10
         when
           (bucket = '0-5' and $5 = '6-10')
           or (bucket = '6-10' and $5 = '0-5')
           or (bucket = '6-10' and $5 = '11+')
           or (bucket = '11+' and $5 = '6-10')
         then 3
         else 0
       end
       where match_id = $1
         and game = $2
         and innings = $3
         and over = $4
         and points is null`,
      [ball.matchId, ball.game, ball.innings, ball.over, actualBucket],
    );
  }
}

export async function registerPredictionRoutes(
  app: FastifyInstance,
  sim: Simulator,
): Promise<void> {
  // Submit a prediction. Authentication is mandatory.
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/predictions',
    { preHandler: authenticate },
    async (req, reply) => {
      const parsed = predictionBody.safeParse(req.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: 'invalid_input',
          details: parsed.error.issues,
        });
      }

      const { innings, over, bucket } = parsed.data;
      const matchId = req.params.id;
      const userId = req.user.sub;

      let client: PoolClient | undefined;

      try {
        client = await pool.connect();
        await client.query('BEGIN');

        // Shared with the simulator: prevents a ball starting while
        // a prediction for that over is being submitted.
        await client.query(
          'select pg_advisory_xact_lock(hashtext($1)::bigint)',
          [matchId],
        );

        const match = await client.query(
          'select id from matches where id = $1',
          [matchId],
        );

        if (match.rows.length === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'match_not_found' });
        }

        const latestResult = await client.query<LatestBall>(
          `select game, innings
           from balls
           where match_id = $1
           order by seq desc
           limit 1`,
          [matchId],
        );

        const latest = latestResult.rows[0];
        // The simulator only drives its own demo match. Other matches keep their
        // game number from their own ball history (or start at game 1).
        const game = matchId === sim.matchId
          ? Math.max(sim.currentGame(), latest?.game ?? 1)
          : (latest?.game ?? 1);

        let activeInnings = 1;
        let expectedOver = 0;

        // If the current game already has balls, inspect its latest innings.
        if (latest && latest.game === game) {
          activeInnings = latest.innings;

          const inningsResult = await client.query<BallRow>(
            `select ${BALL_COLUMNS}
             from balls
             where match_id = $1 and game = $2 and innings = $3
             order by seq`,
            [matchId, game, activeInnings],
          );

          let target: number | null = null;

          if (activeInnings === 2) {
            const first = await client.query<{ runs: number }>(
              `select coalesce(sum(runs_bat + extras), 0)::int as runs
               from balls
               where match_id = $1 and game = $2 and innings = 1`,
              [matchId, game],
            );

            target = Number(first.rows[0]?.runs ?? 0) + 1;
          }

          const score = computeScoreboard(inningsResult.rows, {
            maxOvers: SIM_OVERS,
            target,
          });

          if (score.inningsComplete) {
            if (activeInnings === 1) {
              // First innings has ended; predictions can open for innings 2.
              activeInnings = 2;
              expectedOver = 0;
            } else {
              await client.query('ROLLBACK');
              return reply.code(409).send({
                error: 'innings_complete',
                message: 'There is no active over to predict.',
              });
            }
          } else {
            expectedOver = score.nextOver ?? -1;
          }
        }

        if (expectedOver < 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: 'no_active_over' });
        }

        // Check the requested over first so a prediction for an already-started
        // over receives the precise lock error, even if the next open over moved on.
        const started = await client.query(
          `select 1 from balls
           where match_id = $1 and game = $2
             and innings = $3 and over = $4
           limit 1`,
          [matchId, game, innings, over],
        );

        if (started.rows.length > 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'over_already_started',
          });
        }

        if (innings !== activeInnings || over !== expectedOver) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'prediction_not_open',
            message: 'Predictions are only accepted for the next over.',
            expected: {
              innings: activeInnings,
              over: expectedOver,
            },
          });
        }

        const inserted = await client.query(
          `insert into predictions
             (user_id, match_id, game, innings, over, bucket)
           values ($1, $2, $3, $4, $5, $6)
           returning id, game, innings, over, bucket, points, created_at`,
          [userId, matchId, game, innings, over, bucket],
        );

        await client.query('COMMIT');

        return reply.code(201).send({
          prediction: inserted.rows[0],
        });
      } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => undefined);

        const dbError = error as { code?: string };

        if (dbError.code === '23505') {
          return reply.code(409).send({
            error: 'already_predicted',
            message: 'You have already predicted for this over.',
          });
        }

        req.log.error({ err: error }, 'prediction submission failed');

        return reply.code(500).send({
          error: 'prediction_failed',
        });
      } finally {
        client?.release();
      }
    },
  );

    // Get the logged-in user's prediction for a particular over.
  app.get<{
    Params: { id: string };
    Querystring: {
      game: string;
      innings: string;
      over: string;
    };
  }>(
    '/api/matches/:id/predictions/me',
    { preHandler: authenticate },
    async (req, reply) => {
      const game = Number(req.query.game);
      const innings = Number(req.query.innings);
      const over = Number(req.query.over);

      if (
        !Number.isInteger(game) ||
        game < 1 ||
        !Number.isInteger(innings) ||
        innings < 1 ||
        innings > 2 ||
        !Number.isInteger(over) ||
        over < 0 ||
        over >= SIM_OVERS
      ) {
        return reply.code(400).send({ error: 'invalid_input' });
      }

      const result = await pool.query(
        `select id, game, innings, over, bucket, points, created_at
         from predictions
         where user_id = $1
           and match_id = $2
           and game = $3
           and innings = $4
           and over = $5
         limit 1`,
        [req.user.sub, req.params.id, game, innings, over],
      );

      return {
        prediction: result.rows[0] ?? null,
      };
    },
  );

  // Recent prediction history for the logged-in fan, including settled outcomes.
  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me/history',
    { preHandler: authenticate },
    async (req) => {
      const result = await pool.query(
        `select
           p.id, p.game, p.innings, p.over, p.bucket, p.points, p.created_at,
           case when p.points is null then null
             else coalesce(sum(b.runs_bat + b.extras), 0)::int
           end as actual_runs,
           case when p.points is null then null
             when coalesce(sum(b.runs_bat + b.extras), 0) <= 5 then '0-5'
             when coalesce(sum(b.runs_bat + b.extras), 0) <= 10 then '6-10'
             else '11+'
           end as actual_bucket
         from predictions p
         left join balls b
           on b.match_id = p.match_id
          and b.game = p.game
          and b.innings = p.innings
          and b.over = p.over
         where p.user_id = $1 and p.match_id = $2
         group by p.id
         order by p.game desc, p.innings desc, p.over desc
         limit 20`,
        [req.user.sub, req.params.id],
      );
      return { predictions: result.rows };
    },
  );

  // Public leaderboard for a match.
  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/leaderboard',
    async (req, reply) => {
      const match = await pool.query(
        'select id from matches where id = $1',
        [req.params.id],
      );

      if (match.rows.length === 0) {
        return reply.code(404).send({ error: 'match_not_found' });
      }

      const result = await pool.query(
        `select
           u.id as user_id,
           u.name,
           coalesce(sum(p.points), 0)::int as points,
           count(*)::int as predictions,
           count(*) filter (where p.points = 10)::int as exact_predictions
         from predictions p
         join users u on u.id = p.user_id
         where p.match_id = $1
         group by u.id, u.name
         order by points desc, exact_predictions desc, u.name asc
         limit 100`,
        [req.params.id],
      );

      const leaderboard = result.rows.map((row, index) => ({
        rank: index + 1,
        ...row,
      }));

      return { leaderboard };
    },
  );
}
