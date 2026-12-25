import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBallToScoreboard } from '../../frontend/src/services/liveScore.ts';

const initial = (overrides = {}) => ({
  game: 1, innings: 1, runs: 10, wickets: 1, legalBalls: 5,
  overs: '0.5', runRate: 12, target: null, requiredRate: null,
  maxOvers: 20, inningsComplete: false,
  currentOver: { over: 0, balls: ['1', '0', '4', '1', 'Wd'], runs: 7 },
  nextOver: 1, lastSeq: 5, ...overrides,
});

test('live score applies a legal delivery and updates rate and over chips', () => {
  const next = applyBallToScoreboard(initial(), {
    seq: 6, game: 1, innings: 1, over: 0, runs: 4, label: '4', isLegal: true, wicket: false,
  });
  assert.equal(next.runs, 14);
  assert.equal(next.legalBalls, 6);
  assert.equal(next.overs, '1.0');
  assert.equal(next.runRate, 14);
  assert.deepEqual(next.currentOver?.balls, ['1', '0', '4', '1', 'Wd', '4']);
  assert.equal(next.lastSeq, 6);
});

test('live score counts wides as runs without advancing legal balls', () => {
  const next = applyBallToScoreboard(initial(), {
    seq: 6, game: 1, innings: 1, over: 0, runs: 1, label: 'Wd', isLegal: false, wicket: false,
  });
  assert.equal(next.runs, 11);
  assert.equal(next.legalBalls, 5);
  assert.equal(next.overs, '0.5');
});

test('live score resets at innings change and derives the chase target', () => {
  const next = applyBallToScoreboard(initial({ runs: 126, wickets: 10, legalBalls: 120, overs: '20.0', inningsComplete: true }), {
    seq: 121, game: 1, innings: 2, over: 0, runs: 1, label: '1', isLegal: true, wicket: false,
  });
  assert.equal(next.innings, 2);
  assert.equal(next.runs, 1);
  assert.equal(next.wickets, 0);
  assert.equal(next.legalBalls, 1);
  assert.equal(next.target, 127);
  assert.equal(next.overs, '0.1');
});

test('live score resets at a new game and ignores duplicate sequence numbers', () => {
  const score = initial();
  const duplicate = applyBallToScoreboard(score, {
    seq: 5, game: 1, innings: 1, over: 0, runs: 6, label: '6', isLegal: true, wicket: false,
  });
  assert.equal(duplicate, score);
  const next = applyBallToScoreboard(score, {
    seq: 6, game: 2, innings: 1, over: 0, runs: 2, label: '2', isLegal: true, wicket: false,
  });
  assert.equal(next.game, 2);
  assert.equal(next.runs, 2);
  assert.equal(next.target, null);
});
