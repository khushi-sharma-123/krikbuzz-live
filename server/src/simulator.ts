import type { FastifyBaseLogger } from 'fastify';
import type { PoolClient } from 'pg';
import { pool } from './db.js';
import { SIM_BALL_MS, SIM_OVERS } from './config.js';
import { MatchEngine } from './engine.js';
import { BALL_COLUMNS, toBallDTO, type BallRow } from './scoreboard.js';
import { emitBall } from './events.js';
import { settlePredictionForBall } from './predictions.js';
import { notifyWicket } from './push.js';

/**
 * Drives the always-live demo match: stores one ball every SIM_BALL_MS,
 * then publishes it on the event bus. When a game ends a new one starts,
 * so it loops forever. seq keeps increasing across games and restarts.
 */
export class Simulator {
  private timer: NodeJS.Timeout | null = null;
  private engine: MatchEngine | null = null;
  private seq = 0;
  private game = 0;
  private busy = false;

  constructor(
    readonly matchId: string,
    private readonly log: FastifyBaseLogger,
  ) {}

  isRunning(): boolean {
    return this.timer !== null;
  }

  currentGame(): number {
    return this.engine?.game ?? this.game;
  }

  private newEngine(teamA: string, teamB: string): MatchEngine {
    this.game += 1;
    return new MatchEngine({ game: this.game, maxOvers: SIM_OVERS, teamA, teamB });
  }

  private teams: { a: string; b: string } = { a: 'India', b: 'Australia' };

  async start(): Promise<void> {
    if (this.timer) return;
    const m = await pool.query('select team_a, team_b from matches where id = $1', [this.matchId]);
    if (m.rows[0]) this.teams = { a: m.rows[0].team_a, b: m.rows[0].team_b };

    // Resume numbering from the database. A restart begins a fresh game.
    const r = await pool.query(
      'select coalesce(max(seq), 0)::int as seq, coalesce(max(game), 0)::int as game from balls where match_id = $1',
      [this.matchId],
    );
    this.seq = r.rows[0].seq;
    this.game = r.rows[0].game;
    this.engine = this.newEngine(this.teams.a, this.teams.b);

    this.timer = setInterval(() => void this.tick(), SIM_BALL_MS);
    this.log.info({ match: this.matchId, game: this.game }, 'simulator started');
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.log.info('simulator stopped');
  }

  /** Abandon the current game and begin a fresh one. */
  reset(): void {
    this.engine = this.newEngine(this.teams.a, this.teams.b);
  }

 
private async tick(): Promise<void> {
  if (this.busy || !this.engine) return;

  this.busy = true;

  let client: PoolClient | undefined;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    // Same lock used by prediction submissions.
    await client.query(
      'select pg_advisory_xact_lock(hashtext($1)::bigint)',
      [this.matchId],
    );

    const engine = this.engine;
    const { delivery: d, gameEnded } = engine.next();
    const seq = this.seq + 1;

    const { rows } = await client.query<BallRow>(
      `insert into balls
         (match_id, seq, game, innings, over, ball_in_over, batter, bowler,
          runs_bat, extras, extra_type, wicket, is_legal)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       returning ${BALL_COLUMNS}`,
      [
        this.matchId,
        seq,
        d.game,
        d.innings,
        d.over,
        d.ballInOver,
        d.batter,
        d.bowler,
        d.runsBat,
        d.extras,
        d.extraType,
        d.wicket,
        d.isLegal,
      ],
    );

    await client.query('COMMIT');

    this.seq = seq;

    const ball = toBallDTO(this.matchId, rows[0]);

    // Publish immediately; prediction scoring runs independently.
    emitBall(ball);
    if (ball.wicket) void notifyWicket(ball).catch((err) => this.log.error({ err }, 'wicket notification failed'));

    void settlePredictionForBall(ball).catch((err) => {
      this.log.error({ err }, 'prediction scoring failed');
    });

    if (gameEnded && this.engine === engine) {
      this.engine = this.newEngine(this.teams.a, this.teams.b);
    }
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => undefined);
    this.log.error({ err }, 'simulator tick failed');
  } finally {
    client?.release();
    this.busy = false;
  }
}

}