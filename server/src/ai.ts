import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { SIM_OVERS } from './config.js';
import { authenticate, userRateLimitKey } from './auth.js';
import {
  bus,
  emitCommentary,
  hasMatchViewers,
  watchedMatchIds,
  type CommentaryDTO,
} from './events.js';
import type { BallDTO } from './scoreboard.js';

const askSchema = z.object({ question: z.string().trim().min(3).max(500) });

class AiProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

function retryAfterMilliseconds(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

export function createProviderCooldown(now: () => number = Date.now) {
  const cooldowns = new Map<string, number>();
  return {
    remainingMs(provider: string) {
      return Math.max(0, (cooldowns.get(provider) ?? 0) - now());
    },
    coolDown(provider: string, durationMs: number) {
      cooldowns.set(provider, now() + Math.max(0, durationMs));
    },
    clear(provider: string) {
      cooldowns.delete(provider);
    },
  };
}

export function commentaryRetryDelaySeconds(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(15 * 60, 30 * (2 ** Math.min(safeAttempt - 1, 10)));
}

const providerCooldown = createProviderCooldown();
const providerRateLimitCounts = new Map<string, number>();

async function groq(prompt: string, maxTokens = 120): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY is not configured');
  const model = process.env.GROQ_AI_MODEL ?? process.env.GROQ_MODERATION_MODEL ?? 'openai/gpt-oss-120b';
  const reasoning = model.includes('gpt-oss');
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      // Leave room for reasoning tokens, otherwise the answer can come back empty.
      max_completion_tokens: reasoning ? maxTokens + 1000 : maxTokens,
      ...(reasoning ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'system', content: 'You are the concise AI assistant for a live cricket match centre. Use only the factual data supplied in the user message. Never invent players, scores, events, records, or statistics. If the data does not contain the answer, clearly say: "I cannot verify that from the available match data."' }, { role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new AiProviderError(
      `Groq returned HTTP ${response.status}`,
      response.status,
      retryAfterMilliseconds(response.headers.get('retry-after')),
    );
  }
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const answer = data.choices?.[0]?.message?.content?.trim();
  if (!answer) throw new Error('Groq returned an empty answer');
  return answer.slice(0, 1200);
}


async function gemini(prompt: string, maxTokens = 300): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
  const model = process.env.GEMINI_AI_MODEL ?? 'gemini-3.8-flash';
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new AiProviderError(
      `Gemini returned HTTP ${response.status}`,
      response.status,
      retryAfterMilliseconds(response.headers.get('retry-after')),
    );
  }
  const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const answer = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
  if (!answer) throw new Error('Gemini returned an empty answer');
  return answer.slice(0, 1200);
}

// Use Gemini first and Groq as fallback. A provider returning 429 is cooled down
// so every queued ball does not immediately repeat a request against an exhausted quota.
async function answerWithAi(prompt: string, maxTokens = 300, preferred?: 'Gemini' | 'Groq'): Promise<string> {
  const errors: string[] = [];
  const providers: Array<{ name: string; configured: boolean; run: () => Promise<string> }> = [
    { name: 'Gemini', configured: Boolean(process.env.GEMINI_API_KEY), run: () => gemini(prompt, maxTokens) },
    { name: 'Groq', configured: Boolean(process.env.GROQ_API_KEY), run: () => groq(prompt, maxTokens) },
  ];
  if (preferred) providers.sort((a, b) => Number(b.name === preferred) - Number(a.name === preferred));

  for (const provider of providers) {
    if (!provider.configured) continue;
    const remaining = providerCooldown.remainingMs(provider.name);
    if (remaining > 0) {
      errors.push(`${provider.name} cooling down for ${Math.ceil(remaining / 1000)}s`);
      continue;
    }
    try {
      const answer = await provider.run();
      providerRateLimitCounts.delete(provider.name);
      providerCooldown.clear(provider.name);
      return answer;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      if (error instanceof AiProviderError && (error.status === 429 || error.status === 503)) {
        const count = (providerRateLimitCounts.get(provider.name) ?? 0) + 1;
        providerRateLimitCounts.set(provider.name, count);
        const backoff = Math.min(5 * 60_000, 60_000 * (2 ** Math.min(count - 1, 4)));
        providerCooldown.coolDown(provider.name, Math.max(backoff, error.retryAfterMs ?? 0));
      }
    }
  }
  throw new Error(errors.length ? errors.join('; ') : 'No AI provider API key is configured');
}

function fallbackCommentary(ball: BallDTO): string {
  const player = ball.batter || 'The batter';
  const bowler = ball.bowler || 'The bowler';
  if (ball.wicket) return `Wicket! ${bowler} gets ${player}; the delivery is recorded as a wicket.`;
  if (ball.extraType === 'wide') return `Wide ball from ${bowler}; ${ball.extras} extra run(s) added.`;
  if (ball.extraType === 'noball') return `No-ball from ${bowler}; ${ball.runs} run(s) added on the delivery.`;
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') return `${ball.extras} ${ball.extraType === 'bye' ? 'bye' : 'leg-bye'} run(s) added; ${player} faced ${bowler}.`;
  if (ball.runsBat === 6) return `Six! ${player} sends ${bowler}'s delivery for six.`;
  if (ball.runsBat === 4) return `Four! ${player} finds the boundary off ${bowler}.`;
  if (ball.runsBat === 0) return `Dot ball: ${bowler} keeps ${player} scoreless.`;
  return `${player} takes ${ball.runsBat} run(s) off ${bowler}.`;
}

async function saveAndBroadcastCommentary(ball: BallDTO, commentary: string): Promise<void> {
  const result = await pool.query(
    'update balls set commentary = $1 where match_id = $2 and seq = $3 and commentary is null returning seq',
    [commentary, ball.matchId, ball.seq],
  );
  if (result.rowCount) emitCommentary({ type: 'commentary', matchId: ball.matchId, seq: ball.seq, commentary });
}

async function enqueueCommentary(ball: BallDTO): Promise<void> {
  await pool.query(
    `insert into commentary_jobs (match_id, seq, payload)
     values ($1, $2, $3::jsonb)
     on conflict (match_id, seq) do nothing`,
    [ball.matchId, ball.seq, JSON.stringify(ball)],
  );
}

function commentaryPrompt(ball: BallDTO): string {
  return `Write one lively, factual cricket commentary line in no more than 25 words for this delivery. Use only the supplied facts. Do not invent field placements, intent, pressure, partnerships or match situation. Return only the commentary line. Delivery facts: ${JSON.stringify({
    innings: ball.innings, over: ball.over + 1, ball: ball.ballInOver,
    batter: ball.batter, bowler: ball.bowler, runs: ball.runs,
    runsBat: ball.runsBat, extras: ball.extras, extraType: ball.extraType,
    wicket: ball.wicket, legal: ball.isLegal, result: ball.label,
  })}`;
}

type CommentaryJob = { match_id: string; seq: number; payload: BallDTO; attempts: number };

// One request covers several balls, so free-tier quotas last far longer.
const COMMENTARY_INTERVAL_MS = Number(process.env.COMMENTARY_AI_INTERVAL_MS ?? 20000);
const COMMENTARY_BATCH_SIZE = 10;
const COMMENTARY_MAX_ATTEMPTS = 3;
let lastCommentaryCallAt = 0;

function batchPrompt(jobs: CommentaryJob[]): string {
  // Sequence numbers are unique only within a match. Use a batch-local ID so
  // two watched matches with the same seq cannot receive each other's line.
  const deliveries = jobs.map((job, index) => commentaryPrompt(job.payload).split('Delivery facts: ')[1]
    .replace('{', `{"id":${index + 1},`));
  return `For EACH delivery below, write one lively, factual cricket commentary line of no more than 25 words. Use only the supplied facts. Do not invent field placements, intent, pressure, partnerships or match situation. Reply with exactly one row per delivery in the form id|commentary and nothing else.\n${deliveries.join('\n')}`;
}

export function parseCommentaryBatch(generated: string): Map<number, string> {
  const lines = new Map<number, string>();
  for (const row of generated.split('\n')) {
    const found = row.match(/^\s*(\d+)\s*\|\s*(.+)$/);
    if (found) lines.set(Number(found[1]), found[2].trim().split(/\s+/).slice(0, 25).join(' '));
  }
  return lines;
}

async function processCommentaryJob(): Promise<void> {
  const activeMatches = watchedMatchIds();
  if (!activeMatches.length || Date.now() - lastCommentaryCallAt < COMMENTARY_INTERVAL_MS) return;

  let jobs: CommentaryJob[] = [];
  try {
    // Every query is inside the error boundary: a database outage must not crash the server.
    // Discard never-started jobs that are too old to matter.
    await pool.query(
      `update commentary_jobs
       set status = 'completed', completed_at = now(), last_error = 'Skipped: too old'
       where status = 'pending' and attempts = 0
         and created_at < now() - interval '60 seconds'`,
    );
    // Claim and lock in one statement, newest balls first.
    const claimed = await pool.query<CommentaryJob>(
      `update commentary_jobs
       set status = 'processing', attempts = attempts + 1,
           locked_until = now() + interval '60 seconds'
       where (match_id, seq) in (
         select match_id, seq from commentary_jobs
         where match_id = any($1::text[])
           and ((status = 'pending' and available_at <= now())
             or (status = 'processing' and locked_until < now()))
         order by created_at desc
         limit $2
         for update skip locked)
       returning match_id, seq, payload, attempts`,
      [activeMatches, COMMENTARY_BATCH_SIZE],
    );
    jobs = claimed.rows;
    if (!jobs.length) return;
    lastCommentaryCallAt = Date.now();

    const generated = await answerWithAi(
      batchPrompt(jobs), 80 * jobs.length, process.env.GROQ_API_KEY ? 'Groq' : 'Gemini',
    );
    const lines = parseCommentaryBatch(generated);

    for (const [index, job] of jobs.entries()) {
      const commentary = lines.get(index + 1);
      // A ball the model skipped keeps its factual template line.
      if (commentary) {
        await pool.query('update balls set commentary = $1 where match_id = $2 and seq = $3', [commentary, job.match_id, job.seq]);
        emitCommentary({ type: 'commentary', matchId: job.match_id, seq: job.seq, commentary });
      }
      await pool.query(
        `update commentary_jobs
         set status = 'completed', locked_until = null, last_error = null, completed_at = now()
         where match_id = $1 and seq = $2`,
        [job.match_id, job.seq],
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('AI commentary generation failed.', message);
    for (const job of jobs) {
      const giveUp = job.attempts >= COMMENTARY_MAX_ATTEMPTS;
      await pool.query(
        `update commentary_jobs
         set status = $3, locked_until = null,
             available_at = now() + ($4 * interval '1 second'), last_error = $5
         where match_id = $1 and seq = $2`,
        [job.match_id, job.seq, giveUp ? 'completed' : 'pending', commentaryRetryDelaySeconds(job.attempts), message.slice(0, 500)],
      ).catch((saveError) => console.error('Could not reschedule AI commentary job', saveError));
    }
  }
}


export async function registerAiRoutes(app: FastifyInstance) {
  let workerBusy = false;
  const worker = setInterval(() => {
    if (workerBusy) return;
    workerBusy = true;
    void processCommentaryJob()
      .catch((error: unknown) => {
        // Keep unexpected worker failures from becoming unhandled rejections.
        // A later interval tick can safely retry any jobs still pending/expired.
        app.log.error({ err: error }, 'AI commentary worker crashed; it will retry on the next tick');
      })
      .finally(() => { workerBusy = false; });
  }, 500);
  worker.unref();

  const onBall = (ball: BallDTO) => {
    void (async () => {
      try {
        // Persist and broadcast an immediate factual line before making the job visible
        // to workers, so a fast AI response can never be overwritten by this fallback.
        await saveAndBroadcastCommentary(ball, fallbackCommentary(ball));
        // AI commentary is generated only while this match has active viewers.
        // The factual line remains persisted and available even without AI usage.
        if (hasMatchViewers(ball.matchId)) await enqueueCommentary(ball);
      } catch (error) {
        app.log.error({ err: error, matchId: ball.matchId, seq: ball.seq }, 'could not enqueue ball commentary');
      }
    })();
  };
  bus.on('ball', onBall);
  app.addHook('onClose', async () => {
    clearInterval(worker);
    bus.off('ball', onBall);
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/ask',
    { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: userRateLimitKey } } },
    async (req, reply) => {
      const parsed = askSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', details: parsed.error.issues });
      const matchResult = await pool.query<{ id: string; name: string; team_a: string; team_b: string; status: string }>(
        'select id, name, team_a, team_b, status from matches where id = $1', [req.params.id],
      );
      if (!matchResult.rows.length) return reply.code(404).send({ error: 'match_not_found' });

      const latest = await pool.query<{ game: number; innings: number }>(
        'select game, innings from balls where match_id = $1 order by seq desc limit 1', [req.params.id],
      );
      const recent = latest.rows.length ? await pool.query(
        `select seq, innings, over + 1 as over_number, ball_in_over, batter, bowler,
                runs_bat, extras, extra_type, wicket, is_legal, commentary
         from balls where match_id = $1 and game = $2 and innings = $3
         order by seq desc limit 18`,
        [req.params.id, latest.rows[0].game, latest.rows[0].innings],
      ) : { rows: [] };

      // Full-match aggregates are computed in SQL; the recent-delivery window is
      // retained only for immediate context, never as the source for player totals.
      const [battingTotals, bowlingTotals, overTotals] = await Promise.all([
        pool.query<{ batter: string; runs: number; balls_faced: number }>(
          `select batter, coalesce(sum(runs_bat), 0)::int as runs,
                  count(*) filter (where extra_type is distinct from 'wide')::int as balls_faced
           from balls where match_id = $1 and game = $2
           group by batter order by runs desc, batter asc`,
          [req.params.id, latest.rows[0]?.game ?? 1],
        ),
        pool.query<{ bowler: string; recorded_wickets: number }>(
          `select bowler, count(*) filter (where wicket)::int as recorded_wickets
           from balls where match_id = $1 and game = $2
           group by bowler order by recorded_wickets desc, bowler asc`,
          [req.params.id, latest.rows[0]?.game ?? 1],
        ),
        pool.query<{ game: number; innings: number; over_number: number; runs: number; wickets: number; legal_balls: number }>(
          `select game, innings, over + 1 as over_number,
                  coalesce(sum(runs_bat + extras), 0)::int as runs,
                  count(*) filter (where wicket)::int as wickets,
                  count(*) filter (where is_legal)::int as legal_balls
           from balls where match_id = $1 and game = $2 and innings = $3
           group by game, innings, over
           order by game, innings, over`,
          [req.params.id, latest.rows[0]?.game ?? 1, latest.rows[0]?.innings ?? 1],
        ),
      ]);

      const score = latest.rows.length ? await pool.query(
        `select coalesce(sum(runs_bat + extras),0)::int as runs,
                count(*) filter (where wicket)::int as wickets,
                count(*) filter (where is_legal)::int as legal_balls
         from balls where match_id = $1 and game = $2 and innings = $3`,
        [req.params.id, latest.rows[0].game, latest.rows[0].innings],
      ) : { rows: [{ runs: 0, wickets: 0, legal_balls: 0 }] };

      let chaseTargetReached = false;
      if (latest.rows[0]?.innings === 2) {
        const firstInningsScore = await pool.query<{ runs: number }>(
          `select coalesce(sum(runs_bat + extras), 0)::int as runs
           from balls where match_id = $1 and game = $2 and innings = 1`,
          [req.params.id, latest.rows[0].game],
        );
        chaseTargetReached = Number(score.rows[0].runs) >= Number(firstInningsScore.rows[0]?.runs ?? 0) + 1;
      }
      const currentInningsComplete =
        Number(score.rows[0].legal_balls) >= SIM_OVERS * 6 ||
        Number(score.rows[0].wickets) >= 10 ||
        chaseTargetReached;

      const facts = {
        match: matchResult.rows[0],
        currentInnings: latest.rows[0]?.innings ?? null,
        currentGame: latest.rows[0]?.game ?? null,
        currentScore: score.rows[0],
        currentInningsComplete,
        // Current-game aggregates, not just the latest 18 deliveries.
        battingTotals: battingTotals.rows,
        bowlingTotals: bowlingTotals.rows,
        overTotals: overTotals.rows,
        recentDeliveries: recent.rows.reverse(),
      };

      const question = parsed.data.question.toLowerCase();
      const latestDelivery = recent.rows[recent.rows.length - 1] as { batter?: string; bowler?: string; runs_bat?: number; extras?: number; wicket?: boolean; over_number?: number; ball_in_over?: number } | undefined;

      if (/\b(who is playing|which teams? (?:are )?playing|who is playing in this match|which sides? (?:are )?playing|teams? playing)\b/.test(question)) {
        const { team_a: teamA, team_b: teamB } = matchResult.rows[0];
        return {
          answer: `${teamA} and ${teamB} are playing in this match.`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }

      // Match status and common live-score questions are answered from SQL facts.
      // These paths never depend on Gemini/Groq availability.
      const currentScore = facts.currentScore as { runs: number; wickets: number; legal_balls: number };
      const currentOvers = `${Math.floor(currentScore.legal_balls / 6)}.${currentScore.legal_balls % 6}`;
      const currentRunRate = currentScore.legal_balls
        ? Number((currentScore.runs * 6 / currentScore.legal_balls).toFixed(2))
        : 0;
      const topBatter = (facts.battingTotals as Array<{ batter: string; runs: number }>)[0];
      const topBowler = (facts.bowlingTotals as Array<{ bowler: string; recorded_wickets: number }>)[0];

      if (/\b(run rate|scoring rate|runs per over)\b/.test(question)) {
        return {
          answer: `The current innings run rate is ${currentRunRate.toFixed(2)} runs per over (${currentScore.runs} runs from ${currentOvers} overs).`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }
      if (/\b(how is the match going|match update|give me an update|match situation|match status|what is happening)\b/.test(question)) {
        const leaders = [
          topBatter ? `${topBatter.batter} leads the batting in this game with ${topBatter.runs} run(s)` : '',
          topBowler ? `${topBowler.bowler} has ${topBowler.recorded_wickets} recorded wicket event(s)` : '',
        ].filter(Boolean).join('; ');
        return {
          answer: `The match is in innings ${facts.currentInnings ?? 1}: the current score is ${currentScore.runs}/${currentScore.wickets} after ${currentOvers} overs (run rate ${currentRunRate.toFixed(2)}). ${leaders ? `${leaders}.` : 'No individual figures are recorded yet.'}`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }
      if (/\b(overs? played|how many overs|overs? bowled|overs? completed)\b/.test(question)) {
        return {
          answer: `${Math.floor(currentScore.legal_balls / 6)} complete over(s) and ${currentScore.legal_balls % 6} additional legal ball(s) have been bowled (${currentOvers} overs).`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }
      if (/\b(last ball|latest delivery|what happened last)\b/.test(question) && latestDelivery) {
        const runs = Number(latestDelivery.runs_bat ?? 0) + Number(latestDelivery.extras ?? 0);
        const result = latestDelivery.wicket ? 'a wicket' : `${runs} run(s)`;
        return {
          answer: `The latest recorded delivery was over ${latestDelivery.over_number}, ball ${latestDelivery.ball_in_over}: ${latestDelivery.batter} faced ${latestDelivery.bowler} and the delivery added ${result}.`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }

      // Answer questions that can be resolved exactly from stored data without
      // asking the model to guess or spending an AI request.
      // Future outcomes and exact future scores are not facts in the ball database.
      // Answer these deterministically so the model cannot invent a forecast.
      if (/\b(after|in)\s+\d+(?:\.\d+)?\s*overs?\b|\b(next|upcoming)\s+\d+\s*overs?\b|\b(exact|final|predicted)\s+(score|total|runs)\b|\bwhat\s+(will|would)\s+(the\s+)?(score|total|runs)\b|\b(predict|forecast)\b/.test(question)) {
        return {
          answer: 'I cannot give an exact future score. The match data only contains deliveries that have already happened, so any score after 10 overs would be a guess.',
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }
      const batterQuestion = parsed.data.question.match(/how many runs did\s+(.+?)\s+(?:score|make|get)\b/i);
      if (batterQuestion) {
        const requestedBatter = batterQuestion[1].trim().replace(/[?.!,]+$/, '');
        if (/^(the\s+)?(top batter|top scorer|leading batter|highest scorer)$/i.test(requestedBatter)) {
          const top = facts.battingTotals as Array<{ batter: string; runs: number }>;
          if (!top.length) return { answer: 'No batting figures are recorded for this match yet.', basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
          return { answer: `${top[0].batter} is the leading batter in the stored match data with ${top[0].runs} run(s).`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        }
        const playerName = requestedBatter;
        const player = await pool.query<{ batter: string; runs: number; balls_faced: number }>(
          `select batter, coalesce(sum(runs_bat), 0)::int as runs,
                  count(*) filter (where extra_type is distinct from 'wide')::int as balls_faced
           from balls where match_id = $1 and game = $2 and lower(trim(batter)) = lower(trim($3))
           group by batter`,
          [req.params.id, facts.currentGame ?? 1, playerName],
        );
        if (!player.rows[0]) {
          return { answer: `I cannot verify batting figures for ${playerName} in the stored match data.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        }
        const p = player.rows[0];
        return { answer: `${p.batter} has scored ${p.runs} run(s) from ${p.balls_faced} ball(s) faced in the recorded match deliveries.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }

      const bowlerQuestion = parsed.data.question.match(/how many wickets did\s+(.+?)\s+(?:take|took|get|claim)\b/i);
      if (bowlerQuestion) {
        const playerName = bowlerQuestion[1].trim().replace(/[?.!,]+$/, '');
        const player = await pool.query<{ bowler: string; recorded_wickets: number }>(
          `select bowler, count(*) filter (where wicket)::int as recorded_wickets
           from balls where match_id = $1 and game = $2 and lower(trim(bowler)) = lower(trim($3))
           group by bowler`,
          [req.params.id, facts.currentGame ?? 1, playerName],
        );
        if (!player.rows[0]) {
          return { answer: `I cannot verify bowling figures for ${playerName} in the stored match data.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        }
        const p = player.rows[0];
        return { answer: `${p.bowler} has ${p.recorded_wickets} recorded wicket event(s) attributed to their deliveries. The stored data does not identify dismissal types, so it cannot confirm the official bowler-credit total.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }

      // Top-bowler questions are answered independently from batting leaders.
      // The current schema records wicket events but not dismissal types, so describe
      // these as recorded wicket events rather than official bowler-credit wickets.
      if (/\\b(top bowler|best bowler|leading bowler|most wickets|who has taken the most wickets|who took the most wickets)\\b/.test(question)) {
        const leaders = facts.bowlingTotals as Array<{ bowler: string; recorded_wickets: number }>;
        if (!leaders.length || Number(leaders[0].recorded_wickets) === 0) {
          return {
            answer: 'No bowler has a recorded wicket event in this match yet.',
            basedOn: { game: facts.currentGame, innings: facts.currentInnings },
          };
        }
        const highest = Number(leaders[0].recorded_wickets);
        const tied = leaders.filter((item) => Number(item.recorded_wickets) === highest);
        const names = tied.map((item) => item.bowler).join(' and ');
        return {
          answer: `${names} ${tied.length === 1 ? 'is' : 'are'} leading the bowling by recorded wicket events with ${highest} each. The stored data does not identify dismissal types, so it cannot confirm official bowler-credit wickets.`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }

      if (/top scorer|top run.?scorer|most runs|highest scorer/.test(question)) {
        const top = facts.battingTotals as Array<{ batter: string; runs: number }>;
        if (!top.length) return { answer: 'No batting figures are recorded for this match yet.', basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        return { answer: `${top[0].batter} is the top scorer in the stored match data with ${top[0].runs} run(s).`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }

      const asksLastOver = /\blast over\b/.test(question);
      const overQuestion = parsed.data.question.match(/\bover\s+(\d{1,2})\b/i);
      if ((overQuestion || asksLastOver) && /runs|score|expensive|productive/.test(question)) {
        const overRows = facts.overTotals as Array<{ game: number; innings: number; over_number: number; runs: number; legal_balls: number }>;
        const latestOverNumber = latestDelivery?.over_number;
        const latestOver = overRows.find((item) => item.over_number === latestOverNumber);
        const lastCompletedOverNumber = latestOver && latestOver.legal_balls < 6 && !facts.currentInningsComplete
          ? latestOver.over_number - 1
          : latestOverNumber;
        const overNumber = asksLastOver ? lastCompletedOverNumber : Number(overQuestion?.[1]);
        if (overNumber === undefined) return { answer: 'No delivery is recorded for this innings yet.', basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        if (asksLastOver && overNumber < 1) return { answer: 'No completed previous over is available yet.', basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        const matchingOver = overRows.find((item) => item.over_number === overNumber);
        if (!matchingOver) return { answer: `No delivery data is recorded for over ${overNumber} in the current innings.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
        return { answer: `Over ${matchingOver.over_number} added ${matchingOver.runs} run(s) in the current innings.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }

      if (/who will win|who is going to win|predict.*winner|winner of this match/.test(question)) {
        return { answer: 'I cannot predict the winner. The match is still being played, and the available ball data cannot establish a future result.', basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }
      if (/who won the toss|toss winner|who has won the toss/.test(question)) {
        return { answer: 'I cannot verify the toss result because toss information is not stored in the available match data.', basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }
      if (/current score|score right now|how many runs|total runs/.test(question)) {
        const s = facts.currentScore as { runs: number; wickets: number; legal_balls: number };
        return { answer: `The current innings score is ${s.runs}/${s.wickets} after ${Math.floor(s.legal_balls / 6)}.${s.legal_balls % 6} overs.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }
      if (/how many wickets|wickets fallen|number of wickets/.test(question)) {
        const s = facts.currentScore as { wickets: number };
        return { answer: `${s.wickets} wicket(s) have fallen in the current innings.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }
      if (/who bowled|latest bowler|last bowler/.test(question) && latestDelivery?.bowler) {
        return { answer: `${latestDelivery.bowler} bowled the latest recorded delivery.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }
      if (/who faced|who batted|latest batter|striker/.test(question) && latestDelivery?.batter) {
        return { answer: `${latestDelivery.batter} faced the latest recorded delivery.`, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      }

      try {
        const answer = await answerWithAi(
          `Answer this fan's question using only the match facts below. If the facts do not contain the answer, say you cannot verify it from the available match data. Do not use outside cricket knowledge to guess.\nQuestion: ${parsed.data.question}\nMatch facts: ${JSON.stringify(facts)}`,
          300,
        );
        return { answer, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      } catch (error) {
        req.log.error({ err: error }, 'ask match AI unavailable');
        const s = facts.currentScore as { runs: number; wickets: number; legal_balls: number };
        const top = (facts.battingTotals as Array<{ batter: string; runs: number }>)[0];
        return {
          answer: `I can't verify the answer to that question from the recorded match data. The current innings score is ${s.runs}/${s.wickets} after ${Math.floor(s.legal_balls / 6)}.${s.legal_balls % 6} overs.${top ? ` ${top.batter} is the top scorer with ${top.runs} run(s).` : ''} I won't guess at facts that are not stored.`,
          basedOn: { game: facts.currentGame, innings: facts.currentInnings },
        };
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/summary',
    {
      preHandler: authenticate,
      config: { rateLimit: { max: 5, timeWindow: '1 minute', keyGenerator: (req) => req.headers.authorization ?? req.ip } },
    },
    async (req, reply) => {
      const matchResult = await pool.query<{ id: string; name: string; team_a: string; team_b: string }>(
        'select id, name, team_a, team_b from matches where id = $1',
        [req.params.id],
      );
      if (!matchResult.rows.length) return reply.code(404).send({ error: 'match_not_found' });

      const latest = await pool.query<{ game: number; innings: number }>(
        'select game, innings from balls where match_id = $1 order by seq desc limit 1',
        [req.params.id],
      );
      if (!latest.rows.length) {
        return {
          summary: 'No deliveries have been recorded for this match yet.',
          highlights: [],
          basedOn: { game: null, innings: null, deliveries: 0 },
        };
      }

      const { game, innings } = latest.rows[0];
      const [scoreResult, battersResult, oversResult, wicketsResult, deliveriesResult] = await Promise.all([
        pool.query<{ runs: number; wickets: number; legal_balls: number }>(
          `select coalesce(sum(runs_bat + extras), 0)::int as runs,
                  count(*) filter (where wicket)::int as wickets,
                  count(*) filter (where is_legal)::int as legal_balls
           from balls where match_id = $1 and game = $2 and innings = $3`,
          [req.params.id, game, innings],
        ),
        pool.query<{ batter: string; runs: number; balls: number; fours: number; sixes: number }>(
          `select batter, coalesce(sum(runs_bat), 0)::int as runs,
                  count(*) filter (where is_legal)::int as balls,
                  count(*) filter (where runs_bat = 4 and extra_type is null)::int as fours,
                  count(*) filter (where runs_bat = 6 and extra_type is null)::int as sixes
           from balls where match_id = $1 and game = $2 and innings = $3
           group by batter order by runs desc, balls asc limit 3`,
          [req.params.id, game, innings],
        ),
        pool.query<{ over_number: number; runs: number }>(
          `select over + 1 as over_number, coalesce(sum(runs_bat + extras), 0)::int as runs
           from balls where match_id = $1 and game = $2 and innings = $3
           group by over order by runs desc, over asc limit 1`,
          [req.params.id, game, innings],
        ),
        pool.query<{ batter: string; bowler: string; over_number: number }>(
          `select batter, bowler, over + 1 as over_number
           from balls where match_id = $1 and game = $2 and innings = $3 and wicket = true
           order by seq desc limit 3`,
          [req.params.id, game, innings],
        ),
        pool.query<{ count: number }>(
          'select count(*)::int as count from balls where match_id = $1 and game = $2 and innings = $3',
          [req.params.id, game, innings],
        ),
      ]);

      const score = scoreResult.rows[0];
      const overs = `${Math.floor(score.legal_balls / 6)}.${score.legal_balls % 6}`;
      const match = matchResult.rows[0];
      const battingTeam = innings % 2 === 1 ? match.team_a : match.team_b;
      const bowlingTeam = innings % 2 === 1 ? match.team_b : match.team_a;
      const topBatters = battersResult.rows;
      const bestOver = oversResult.rows[0];
      const wickets = wicketsResult.rows;

      const highlights: string[] = [];
      if (topBatters[0]) {
        const player = topBatters[0];
        highlights.push(`${player.batter} top-scored with ${player.runs} run(s) from ${player.balls} legal ball(s), including ${player.fours} four(s) and ${player.sixes} six(es).`);
      }
      if (bestOver) highlights.push(`Over ${bestOver.over_number} was the most productive, adding ${bestOver.runs} run(s).`);
      if (wickets.length) {
        const latestWicket = wickets[0];
        highlights.push(`${wickets.length} recent wicket event(s) are recorded; the latest was ${latestWicket.batter} in over ${latestWicket.over_number}, bowled by ${latestWicket.bowler}.`);
      } else {
        highlights.push('No wickets are recorded in this innings so far.');
      }

      const facts = {
        match: match.name,
        battingTeam,
        bowlingTeam,
        innings,
        score: `${score.runs}/${score.wickets}`,
        overs,
        runRate: score.legal_balls ? Number((score.runs * 6 / score.legal_balls).toFixed(2)) : 0,
        topBatters,
        mostProductiveOver: bestOver ?? null,
        recentWickets: wickets,
        deliveries: deliveriesResult.rows[0].count,
      };

      let summary = `${battingTeam} have scored ${facts.score} in ${overs} overs. ${topBatters[0] ? `${topBatters[0].batter} leads the scoring with ${topBatters[0].runs} runs. ` : ''}${wickets.length ? `${score.wickets} wicket(s) have fallen.` : 'The innings remains wicketless.'}`;
      try {
        summary = await answerWithAi(
          `Write a concise 2-sentence innings recap using only these stored match facts. Do not infer momentum, intent, partnerships, match result, or any missing details. Do not add facts or names absent from the data. Match facts: ${JSON.stringify(facts)}`,
          130,
        );
      } catch (error) {
        req.log.warn({ err: error }, 'innings summary AI unavailable; using factual summary');
      }

      return {
        summary,
        highlights: highlights.slice(0, 3),
        score: { ...score, overs, runRate: facts.runRate },
        battingTeam,
        bowlingTeam,
        basedOn: { game, innings, deliveries: facts.deliveries },
      };
    },
  );
}
