import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const API_BASE = 'https://api.cricapi.com/v1/currentMatches';
// Keep the free 100-hit daily quota safe, even with multiple app instances.
const CACHE_TTL_MS = 60 * 60 * 1000;

const providerScoreSchema = z.object({
  r: z.number().optional(),
  w: z.number().optional(),
  o: z.number().optional(),
  inning: z.string().optional(),
});

const providerTeamSchema = z.object({
  name: z.string(),
  shortname: z.string().optional(),
  img: z.string().url().optional(),
});

const providerMatchSchema = z.object({
  id: z.string(),
  name: z.string(),
  matchType: z.string().optional(),
  status: z.string().optional(),
  venue: z.string().optional(),
  date: z.string().optional(),
  dateTimeGMT: z.string().optional(),
  teams: z.array(z.string()).optional(),
  teamInfo: z.array(providerTeamSchema).optional(),
  score: z.array(providerScoreSchema).optional(),
  series_id: z.string().optional(),
  fantasyEnabled: z.boolean().optional(),
  bbbEnabled: z.boolean().optional(),
  matchStarted: z.boolean().optional(),
  matchEnded: z.boolean().optional(),
});

const providerResponseSchema = z.object({
  status: z.string(),
  message: z.string().optional(),
  info: z.object({
    hitsToday: z.number().optional(),
    hitsLimit: z.number().optional(),
    totalRows: z.number().optional(),
  }).optional(),
  data: z.array(providerMatchSchema).optional(),
});

type ProviderMatch = z.infer<typeof providerMatchSchema>;

let cached:
  | { matches: ProviderMatch[]; info: z.infer<typeof providerResponseSchema>['info']; cachedAt: string; expiresAt: number }
  | null = null;
let inFlight: Promise<NonNullable<typeof cached>> | null = null;

async function loadCurrentMatches(apiKey: string) {
  if (cached && cached.expiresAt > Date.now()) return cached;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const url = new URL(API_BASE);
    url.searchParams.set('apikey', apiKey);
    url.searchParams.set('offset', '0');

    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      throw new Error(`Cricket data provider returned HTTP ${response.status}`);
    }

    const raw: unknown = await response.json();
    const parsed = providerResponseSchema.safeParse(raw);
    if (!parsed.success || parsed.data.status !== 'success') {
      throw new Error(parsed.success ? parsed.data.message ?? 'Cricket data provider request failed' : 'Cricket data provider returned an unexpected response');
    }

    const now = Date.now();
    const result = {
      matches: parsed.data.data ?? [],
      info: parsed.data.info,
      cachedAt: new Date(now).toISOString(),
      expiresAt: now + CACHE_TTL_MS,
    };
    cached = result;
    return result;
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

export async function cricketProviderRoutes(app: FastifyInstance) {
  app.get('/api/cricket/matches', async (request, reply) => {
    const apiKey = process.env.CRICKETDATA_API_KEY;
    if (!apiKey) {
      return reply.code(503).send({ error: 'cricket_provider_not_configured' });
    }

    try {
      const result = await loadCurrentMatches(apiKey);
      return {
        source: 'CricketData.org',
        cachedAt: result.cachedAt,
        cacheTtlSeconds: CACHE_TTL_MS / 1000,
        quota: result.info ?? null,
        matches: result.matches.map((match) => ({
          id: match.id,
          name: match.name,
          matchType: match.matchType ?? null,
          status: match.status ?? 'Status unavailable',
          venue: match.venue ?? null,
          date: match.date ?? null,
          dateTimeGMT: match.dateTimeGMT ?? null,
          teams: match.teams ?? [],
          teamInfo: match.teamInfo ?? [],
          score: match.score ?? [],
          seriesId: match.series_id ?? null,
          fantasyEnabled: match.fantasyEnabled ?? false,
          ballByBallEnabled: match.bbbEnabled ?? false,
          matchStarted: match.matchStarted ?? false,
          matchEnded: match.matchEnded ?? false,
        })),
      };
    } catch (error) {
      request.log.error({ err: error }, 'CricketData.org match fetch failed');
      return reply.code(502).send({ error: 'cricket_provider_unavailable' });
    }
  });
}
