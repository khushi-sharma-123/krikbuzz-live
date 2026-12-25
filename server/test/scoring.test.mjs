import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScoreboard, ballLabel } from '../src/scoreboard.ts';
import { MatchEngine, pickOutcome } from '../src/engine.ts';
import { scoreBody } from '../src/manual-scoring.ts';

function ball(overrides = {}) {
  return {
    seq: 1, game: 1, innings: 1, over: 0, ball_in_over: 1,
    batter: 'Batter', bowler: 'Bowler', runs_bat: 0, extras: 0,
    extra_type: null, wicket: false, is_legal: true,
    commentary: null, created_at: new Date(),
    ...overrides,
  };
}

test('scoreboard counts wides and no-balls as runs but not legal balls', () => {
  const score = computeScoreboard([
    ball({ seq: 1, runs_bat: 0, extras: 1, extra_type: 'wide', is_legal: false }),
    ball({ seq: 2, runs_bat: 2, extras: 1, extra_type: 'noball', is_legal: false }),
    ball({ seq: 3, runs_bat: 1, over: 0, ball_in_over: 1 }),
  ], { maxOvers: 2 });

  assert.equal(score.runs, 5);
  assert.equal(score.legalBalls, 1);
  assert.equal(score.overs, '0.1');
  assert.equal(score.runRate, 30);
});

test('scoreboard counts byes and leg-byes as team runs and legal balls, not batter runs', () => {
  const deliveries = [
    ball({ seq: 1, runs_bat: 0, extras: 2, extra_type: 'bye' }),
    ball({ seq: 2, runs_bat: 0, extras: 1, extra_type: 'legbye' }),
  ];
  const score = computeScoreboard(deliveries, { maxOvers: 2 });

  assert.equal(score.runs, 3);
  assert.equal(score.legalBalls, 2);
  assert.equal(score.overs, '0.2');
  assert.equal(ballLabel(deliveries[0]), '2b');
  assert.equal(ballLabel(deliveries[1]), '1lb');
});

test('scoreboard counts wickets and ends an innings at ten wickets', () => {
  const deliveries = Array.from({ length: 10 }, (_, index) =>
    ball({ seq: index + 1, wicket: true, ball_in_over: index + 1 }),
  );
  const score = computeScoreboard(deliveries, { maxOvers: 20 });

  assert.equal(score.wickets, 10);
  assert.equal(score.legalBalls, 10);
  assert.equal(score.inningsComplete, true);
});

test('scoreboard completes a chase immediately when the target is reached', () => {
  const score = computeScoreboard([
    ball({ runs_bat: 3 }),
    ball({ seq: 2, runs_bat: 2, over: 0, ball_in_over: 2 }),
  ], { maxOvers: 2, target: 5 });

  assert.equal(score.runs, 5);
  assert.equal(score.inningsComplete, true);
});

test('innings ends at the configured legal-ball limit, excluding wides and no-balls', () => {
  const deliveries = Array.from({ length: 8 }, (_, index) =>
    ball({
      seq: index + 1,
      over: 0,
      ball_in_over: index < 2 ? 0 : index - 1,
      is_legal: index >= 2,
      extra_type: index === 0 ? 'wide' : index === 1 ? 'noball' : null,
      extras: index < 2 ? 1 : 0,
    }),
  );
  const score = computeScoreboard(deliveries, { maxOvers: 1 });

  assert.equal(score.legalBalls, 6);
  assert.equal(score.overs, '1.0');
  assert.equal(score.inningsComplete, true);
});

test('outcome generator represents wides, no-balls, byes and leg-byes correctly', () => {
  const wide = pickOutcome(() => 0.86);
  const noBall = pickOutcome(() => 0.91);
  const bye = pickOutcome(() => 0.93);
  const legBye = pickOutcome(() => 0.95);

  assert.equal(wide.extraType, 'wide');
  assert.equal(wide.isLegal, false);
  assert.equal(noBall.extraType, 'noball');
  assert.equal(noBall.isLegal, false);
  assert.equal(bye.extraType, 'bye');
  assert.equal(bye.isLegal, true);
  assert.equal(legBye.extraType, 'legbye');
  assert.equal(legBye.isLegal, true);
});

test('match engine does not advance the over for a wide or no-ball', () => {
  const values = [0.86, 0.91, 0.30, 0.30, 0.30, 0.30, 0.30, 0.30, 0.30];
  let index = 0;
  const engine = new MatchEngine({
    game: 1, maxOvers: 2, teamA: 'India', teamB: 'Australia',
    rand: () => values[index++] ?? 0.30,
  });

  const wide = engine.next().delivery;
  const noBall = engine.next().delivery;
  assert.equal(wide.over, 0);
  assert.equal(wide.ballInOver, 0);
  assert.equal(wide.isLegal, false);
  assert.equal(noBall.over, 0);
  assert.equal(noBall.ballInOver, 0);
  assert.equal(noBall.isLegal, false);

  let last;
  for (let i = 0; i < 6; i++) last = engine.next().delivery;
  assert.equal(last.over, 0);
  assert.equal(last.ballInOver, 6);

  const nextOver = engine.next().delivery;
  assert.equal(nextOver.over, 1);
  assert.equal(nextOver.ballInOver, 1);
});


test('manual scoring validates cricket extras and batter-run attribution', () => {
  const common = { game: 1, innings: 1, batter: 'Batter', bowler: 'Bowler', runsBat: 0, extras: 1, wicket: false };
  assert.equal(scoreBody.safeParse({ ...common, extraType: 'wide' }).success, true);
  assert.equal(scoreBody.safeParse({ ...common, runsBat: 1, extraType: 'wide' }).success, false);
  assert.equal(scoreBody.safeParse({ ...common, extras: 0, extraType: 'wide' }).success, false);
  assert.equal(scoreBody.safeParse({ ...common, runsBat: 2, extraType: 'noball' }).success, true);
  assert.equal(scoreBody.safeParse({ ...common, runsBat: 1, extraType: 'bye' }).success, false);
  assert.equal(scoreBody.safeParse({ ...common, runsBat: 1, extraType: 'legbye' }).success, false);
  assert.equal(scoreBody.safeParse({ ...common, extras: 1, extraType: null }).success, false);
  assert.equal(scoreBody.safeParse({ ...common, extras: 0, extraType: null }).success, true);
});
