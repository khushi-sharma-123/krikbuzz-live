import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const API_BASE = 'https://api.cricapi.com/v1/currentMatches';
const SCORECARD_BASE = 'https://api.cricapi.com/v1/match_scorecard';
// Keep the free 100-hit daily quota safe. Current match list is shared across
// all fans; detailed scorecards are fetched only on demand and cached longer.
const MATCH_CACHE_TTL_MS = 60 * 60 * 1000;
const SCORECARD_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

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

function isValidProviderMatch(match: ProviderMatch): boolean {
  const teams = (match.teams ?? []).map((team) => team.trim()).filter(Boolean);
  if (!z.string().uuid().safeParse(match.id).success) return false;
  if (!match.name.trim() || teams.length !== 2) return false;
  if (new Set(teams.map((team) => team.toLocaleLowerCase())).size !== 2) return false;
  if ((match.score ?? []).length > 2) return false;
  if (match.date && !Number.isFinite(Date.parse(match.date))) return false;
  if (match.dateTimeGMT && !Number.isFinite(Date.parse(match.dateTimeGMT))) return false;

  return (match.score ?? []).every((innings) => {
    for (const value of [innings.r, innings.w, innings.o]) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) return false;
    }
    if (innings.w !== undefined && innings.w > 10) return false;
    if (innings.o !== undefined) {
      const ballsInOver = Math.round((innings.o - Math.floor(innings.o)) * 10);
      if (ballsInOver < 0 || ballsInOver > 5) return false;
    }
    return true;
  });
}

export type ProviderMatchDTO = {
  id: string;
  name: string;
  matchType: string | null;
  status: string;
  venue: string | null;
  date: string | null;
  dateTimeGMT: string | null;
  teams: string[];
  teamInfo: { name: string; shortname?: string; img?: string }[];
  score: { r?: number; w?: number; o?: number; inning?: string }[];
  seriesId: string | null;
  fantasyEnabled: boolean;
  ballByBallEnabled: boolean;
  matchStarted: boolean;
  matchEnded: boolean;
};

type MatchCache = {
  matches: ProviderMatch[];
  info: z.infer<typeof providerResponseSchema>['info'];
  cachedAt: string;
  expiresAt: number;
};

let cached: MatchCache | null = null;
let inFlight: Promise<MatchCache> | null = null;

type ScorecardCache = {
  data: Record<string, unknown> | null;
  available: boolean;
  reason: string | null;
  info: { hitsToday?: number; hitsLimit?: number } | null;
  cachedAt: string;
  expiresAt: number;
};

const scorecardCache = new Map<string, ScorecardCache>();
const scorecardInFlight = new Map<string, Promise<ScorecardCache>>();

function getApiKey(): string {
  const apiKey = process.env.CRICKETDATA_API_KEY;
  if (!apiKey) throw new Error('cricket_provider_not_configured');
  return apiKey;
}

function toMatchDTO(match: ProviderMatch): ProviderMatchDTO {
  return {
    id: match.id,
    name: match.name,
    matchType: match.matchType ?? null,
    status: match.matchEnded ? (match.status ?? 'Match completed') : match.matchStarted ? (match.status ?? 'Match in progress') : (match.status ?? 'Match scheduled'),
    venue: match.venue ?? null,
    date: match.date ?? null,
    dateTimeGMT: match.dateTimeGMT ?? null,
    teams: (match.teams ?? []).map((team) => team.trim()),
    teamInfo: match.teamInfo ?? [],
    score: match.score ?? [],
    seriesId: match.series_id ?? null,
    fantasyEnabled: match.fantasyEnabled ?? false,
    ballByBallEnabled: match.bbbEnabled ?? false,
    matchStarted: match.matchStarted ?? false,
    matchEnded: match.matchEnded ?? false,
  };
}

async function loadCurrentMatches(apiKey: string, force = false): Promise<MatchCache> {
  if (!force && cached && cached.expiresAt > Date.now()) return cached;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const url = new URL(API_BASE);
    url.searchParams.set('apikey', apiKey);
    url.searchParams.set('offset', '0');

    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Cricket data provider returned HTTP ${response.status}`);

    const raw: unknown = await response.json();
    const parsed = providerResponseSchema.safeParse(raw);
    if (!parsed.success || parsed.data.status !== 'success') {
      throw new Error(parsed.success ? parsed.data.message ?? 'Cricket data provider request failed' : 'Cricket data provider returned an unexpected response');
    }

    const now = Date.now();
    const result: MatchCache = {
      matches: Array.from(new Map((parsed.data.data ?? []).filter(isValidProviderMatch).map((match) => [match.id, match])).values()),
      info: parsed.data.info,
      cachedAt: new Date(now).toISOString(),
      expiresAt: now + MATCH_CACHE_TTL_MS,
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

export async function getProviderMatches() {
  const result = await loadCurrentMatches(getApiKey());
  return {
    matches: result.matches.map(toMatchDTO),
    cachedAt: result.cachedAt,
    cacheTtlSeconds: MATCH_CACHE_TTL_MS / 1000,
    quota: result.info ?? null,
  };
}

/** One shared refresh can be used by the provider-match WebSocket broadcaster. */
export async function refreshProviderMatches() {
  const result = await loadCurrentMatches(getApiKey(), true);
  return result.matches.map(toMatchDTO);
}

async function loadScorecard(matchId: string): Promise<ScorecardCache> {
  const existing = scorecardCache.get(matchId);
  if (existing && existing.expiresAt > Date.now()) return existing;
  const pending = scorecardInFlight.get(matchId);
  if (pending) return pending;

  const request = (async (): Promise<ScorecardCache> => {
    const url = new URL(SCORECARD_BASE);
    url.searchParams.set('apikey', getApiKey());
    url.searchParams.set('offset', '0');
    url.searchParams.set('id', matchId);

    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Cricket scorecard provider returned HTTP ${response.status}`);

    const raw: unknown = await response.json();
    const parsed = z.object({
      status: z.string(),
      message: z.string().optional(),
      info: z.object({
        hitsToday: z.number().optional(),
        hitsLimit: z.number().optional(),
      }).optional(),
      data: z.record(z.string(), z.unknown()).optional(),
    }).safeParse(raw);

    if (!parsed.success) throw new Error('Cricket scorecard provider returned an unexpected response');

    const now = Date.now();
    const success = parsed.data.status === 'success' && !!parsed.data.data;
    const result: ScorecardCache = {
      data: success ? parsed.data.data! : null,
      available: success,
      reason: success ? null : parsed.data.message ?? 'scorecard_not_available_for_this_match',
      info: parsed.data.info ?? null,
      cachedAt: new Date(now).toISOString(),
      expiresAt: now + SCORECARD_CACHE_TTL_MS,
    };
    // Cache unavailable responses too, so unsupported matches do not consume
    // the provider quota every time a fan opens the scorecard.
    scorecardCache.set(matchId, result);
    if (scorecardCache.size > 100) {
      const oldestKey = scorecardCache.keys().next().value;
      if (oldestKey) scorecardCache.delete(oldestKey);
    }
    return result;
  })();

  scorecardInFlight.set(matchId, request);
  try {
    return await request;
  } finally {
    scorecardInFlight.delete(matchId);
  }
}

export async function cricketProviderRoutes(app: FastifyInstance) {
  app.get('/api/cricket/matches', async (request, reply) => {
    try {
      return { source: 'CricketData.org', ...(await getProviderMatches()) };
    } catch (error) {
      if (error instanceof Error && error.message === 'cricket_provider_not_configured') {
        return reply.code(503).send({ error: 'cricket_provider_not_configured' });
      }
      request.log.error({ err: error }, 'CricketData.org match fetch failed');
      return reply.code(502).send({ error: 'cricket_provider_unavailable' });
    }
  });

  app.get<{ Params: { id: string } }>('/api/cricket/matches/:id/scorecard', async (request, reply) => {
    const id = z.string().uuid().safeParse(request.params.id);
    if (!id.success) return reply.code(400).send({ error: 'invalid_match_id' });

    // CricketData documents Fantasy Scorecard as a paid-plan API. Keep it
    // disabled unless the account owner explicitly confirms paid access.
    if (process.env.CRICKETDATA_FANTASY_ENABLED !== 'true') {
      return reply.code(403).send({
        error: 'scorecard_feature_requires_paid_plan',
        available: false,
        message: 'Detailed scorecards require an enabled CricketData Fantasy API subscription.',
      });
    }

    try {
      const providerMatches = await getProviderMatches();
      const selectedMatch = providerMatches.matches.find((match) => match.id === id.data);
      if (!selectedMatch) {
        return reply.code(404).send({ error: 'provider_match_not_found', available: false });
      }
      if (!selectedMatch.fantasyEnabled) {
        return {
          matchId: id.data,
          available: false,
          reason: 'scorecard_coverage_not_enabled_for_match',
          scorecard: null,
          cachedAt: providerMatches.cachedAt,
          message: 'The provider does not list Fantasy Scorecard coverage for this match.',
        };
      }

      const result = await loadScorecard(id.data);
      return {
        matchId: id.data,
        source: 'CricketData.org',
        available: result.available,
        reason: result.reason,
        scorecard: result.data,
        quota: result.info,
        cachedAt: result.cachedAt,
        cacheTtlSeconds: SCORECARD_CACHE_TTL_MS / 1000,
      };
    } catch (error) {
      request.log.error({ err: error, matchId: id.data }, 'CricketData.org scorecard fetch failed');
      return reply.code(502).send({ error: 'cricket_provider_unavailable', available: false });
    }
  });
}
