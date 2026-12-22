export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export type BallRow = {
  seq: number;
  game: number;
  innings: number;
  over: number;
  ball_in_over: number;
  batter: string;
  bowler: string;
  runs_bat: number;
  extras: number;
  extra_type: ExtraType | null;
  wicket: boolean;
  is_legal: boolean;
  commentary: string | null;
  created_at: Date;
};

export type BallDTO = {
  type: 'ball';
  matchId: string;
  seq: number;
  game: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
  isLegal: boolean;
  runs: number;
  label: string;
  commentary: string | null;
  ts: string;
};

export const BALL_COLUMNS =
  'seq, game, innings, over, ball_in_over, batter, bowler, runs_bat, extras, extra_type, wicket, is_legal, commentary, created_at';

export function ballRuns(b: Pick<BallRow, 'runs_bat' | 'extras'>): number {
  return b.runs_bat + b.extras;
}

// Short label shown as a chip in the current over: 0 1 4 6 W Wd Nb 2b 1lb
export function ballLabel(b: BallRow): string {
  if (b.wicket) return 'W';
  if (b.extra_type === 'wide') return b.extras > 1 ? `Wd${b.extras}` : 'Wd';
  if (b.extra_type === 'noball') return b.runs_bat > 0 ? `Nb${b.runs_bat}` : 'Nb';
  if (b.extra_type === 'bye') return `${b.extras}b`;
  if (b.extra_type === 'legbye') return `${b.extras}lb`;
  return String(b.runs_bat);
}

export function toBallDTO(matchId: string, b: BallRow): BallDTO {
  return {
    type: 'ball',
    matchId,
    seq: b.seq,
    game: b.game,
    innings: b.innings,
    over: b.over,
    ballInOver: b.ball_in_over,
    batter: b.batter,
    bowler: b.bowler,
    runsBat: b.runs_bat,
    extras: b.extras,
    extraType: b.extra_type,
    wicket: b.wicket,
    isLegal: b.is_legal,
    runs: ballRuns(b),
    label: ballLabel(b),
    commentary: b.commentary,
    ts: b.created_at.toISOString(),
  };
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export function overBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export type Scoreboard = {
  game: number | null;
  innings: number | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRate: number | null;
  maxOvers: number;
  inningsComplete: boolean;
  currentOver: { over: number; balls: string[]; runs: number } | null;
  nextOver: number | null;
  lastSeq: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Scoreboard for ONE innings, computed only from its balls (in seq order).
 * Overs count legal balls only, so wides and no-balls never advance the over.
 */
export function computeScoreboard(
  balls: BallRow[],
  opts: { maxOvers: number; target?: number | null },
): Scoreboard {
  const target = opts.target ?? null;
  let runs = 0;
  let wickets = 0;
  let legal = 0;
  for (const b of balls) {
    runs += ballRuns(b);
    if (b.wicket) wickets += 1;
    if (b.is_legal) legal += 1;
  }

  const last = balls.length ? balls[balls.length - 1] : null;
  const maxBalls = opts.maxOvers * 6;

  let currentOver: Scoreboard['currentOver'] = null;
  if (last) {
    const inOver = balls.filter((b) => b.over === last.over);
    currentOver = {
      over: last.over,
      balls: inOver.map(ballLabel),
      runs: inOver.reduce((s, b) => s + ballRuns(b), 0),
    };
  }

  const inningsComplete =
    legal >= maxBalls || wickets >= 10 || (target !== null && runs >= target);

  const nextOverIdx = last ? last.over + 1 : 0;

  let requiredRate: number | null = null;
  if (target !== null) {
    const ballsLeft = maxBalls - legal;
    requiredRate = ballsLeft > 0 ? round2(((target - runs) * 6) / ballsLeft) : null;
  }

  return {
    game: last ? last.game : null,
    innings: last ? last.innings : null,
    runs,
    wickets,
    legalBalls: legal,
    overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    runRate: legal > 0 ? round2((runs * 6) / legal) : 0,
    target,
    requiredRate,
    maxOvers: opts.maxOvers,
    inningsComplete,
    currentOver,
    nextOver: nextOverIdx < opts.maxOvers ? nextOverIdx : null,
    lastSeq: last ? last.seq : 0,
  };
}