import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { authenticate } from './auth.js';
import { bus, emitCommentary, type CommentaryDTO } from './events.js';
import type { BallDTO } from './scoreboard.js';

const askSchema = z.object({ question: z.string().trim().min(3).max(500) });

async function groq(prompt: string, maxTokens = 120): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY is not configured');
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.GROQ_AI_MODEL ?? process.env.GROQ_MODERATION_MODEL ?? 'openai/gpt-oss-120b',
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [{ role: 'system', content: 'You are the concise AI assistant for a live cricket match centre. Use only the factual data supplied in the user message. Never invent players, scores, events, records, or statistics. If the data does not contain the answer, clearly say: "I cannot verify that from the available match data."' }, { role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Groq returned HTTP ${response.status}`);
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const answer = data.choices?.[0]?.message?.content?.trim();
  if (!answer) throw new Error('Groq returned an empty answer');
  return answer.slice(0, 1200);
}

async function createCommentary(ball: BallDTO): Promise<void> {
  try {
    const prompt = `Write one lively, factual cricket commentary line (maximum 25 words) for this delivery. Use only these facts; do not invent field placements or match situation. Return only the line. Data: ${JSON.stringify({
      innings: ball.innings, over: ball.over + 1, ball: ball.ballInOver,
      batter: ball.batter, bowler: ball.bowler, runs: ball.runs,
      runsBat: ball.runsBat, extras: ball.extras, extraType: ball.extraType,
      wicket: ball.wicket, legal: ball.isLegal, result: ball.label,
    })}`;
    const commentary = await groq(prompt, 70);
    const result = await pool.query(
      'update balls set commentary = $1 where match_id = $2 and seq = $3 returning seq',
      [commentary, ball.matchId, ball.seq],
    );
    if (result.rowCount) emitCommentary({ type: 'commentary', matchId: ball.matchId, seq: ball.seq, commentary });
  } catch (error) {
    // Commentary is optional: never block or interrupt the live score feed.
    console.error('AI commentary generation failed', error);
  }
}

export async function registerAiRoutes(app: FastifyInstance) {
  const onBall = (ball: BallDTO) => { void createCommentary(ball); };
  bus.on('ball', onBall);
  app.addHook('onClose', async () => { bus.off('ball', onBall); });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/ask',
    { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (req) => req.headers.authorization ?? req.ip } } },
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

      const score = latest.rows.length ? await pool.query(
        `select coalesce(sum(runs_bat + extras),0)::int as runs,
                count(*) filter (where wicket)::int as wickets,
                count(*) filter (where is_legal)::int as legal_balls
         from balls where match_id = $1 and game = $2 and innings = $3`,
        [req.params.id, latest.rows[0].game, latest.rows[0].innings],
      ) : { rows: [{ runs: 0, wickets: 0, legal_balls: 0 }] };

      const facts = {
        match: matchResult.rows[0],
        currentInnings: latest.rows[0]?.innings ?? null,
        currentGame: latest.rows[0]?.game ?? null,
        currentScore: score.rows[0],
        recentDeliveries: recent.rows.reverse(),
      };

      const question = parsed.data.question.toLowerCase();
      const latestDelivery = recent.rows[0] as { batter?: string; bowler?: string; runs_bat?: number; extras?: number; wicket?: boolean; over_number?: number; ball_in_over?: number } | undefined;

      // Answer questions that can be resolved exactly from stored data without
      // asking the model to guess or spending an AI request.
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
        const answer = await groq(
          `Answer this fan's question using only the match facts below. If the facts do not contain the answer, say you cannot verify it from the available match data. Do not use outside cricket knowledge to guess.\nQuestion: ${parsed.data.question}\nMatch facts: ${JSON.stringify(facts)}`,
          300,
        );
        return { answer, basedOn: { game: facts.currentGame, innings: facts.currentInnings } };
      } catch (error) {
        req.log.error({ err: error }, 'ask match AI unavailable');
        return reply.code(503).send({ error: 'ai_unavailable', message: 'Ask Match is temporarily unavailable. Please try again.' });
      }
    },
  );
}
