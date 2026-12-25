export type LiveScoreboard = {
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

export type LiveBall = {
  seq: number;
  game: number;
  innings: number;
  over: number;
  runs: number;
  label: string;
  isLegal: boolean;
  wicket: boolean;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Apply one sequence-ordered WebSocket delivery without another HTTP request. */
export function applyBallToScoreboard(score: LiveScoreboard, ball: LiveBall): LiveScoreboard {
  if (ball.seq <= score.lastSeq) return score;

  const newGame = score.game !== null && ball.game !== score.game;
  const newInnings = newGame || score.innings !== ball.innings;
  const baseRuns = newInnings ? 0 : score.runs;
  const baseWickets = newInnings ? 0 : score.wickets;
  const baseLegalBalls = newInnings ? 0 : score.legalBalls;
  const target = newGame
    ? null
    : newInnings && ball.innings === 2
      ? score.runs + 1
      : score.target;

  const runs = baseRuns + ball.runs;
  const wickets = baseWickets + (ball.wicket ? 1 : 0);
  const legalBalls = baseLegalBalls + (ball.isLegal ? 1 : 0);
  const currentOver = !newInnings && score.currentOver?.over === ball.over
    ? {
        over: ball.over,
        balls: [...score.currentOver.balls, ball.label],
        runs: score.currentOver.runs + ball.runs,
      }
    : { over: ball.over, balls: [ball.label], runs: ball.runs };
  const inningsComplete =
    legalBalls >= score.maxOvers * 6 ||
    wickets >= 10 ||
    (target !== null && runs >= target);
  const ballsLeft = score.maxOvers * 6 - legalBalls;

  return {
    game: ball.game,
    innings: ball.innings,
    runs,
    wickets,
    legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls > 0 ? round2((runs * 6) / legalBalls) : 0,
    target,
    requiredRate: target === null ? null : ballsLeft > 0 ? round2(((target - runs) * 6) / ballsLeft) : null,
    maxOvers: score.maxOvers,
    inningsComplete,
    currentOver,
    nextOver: ball.over + 1 < score.maxOvers ? ball.over + 1 : null,
    lastSeq: ball.seq,
  };
}
