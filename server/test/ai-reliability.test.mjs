import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commentaryRetryDelaySeconds,
  createProviderCooldown,
  parseCommentaryBatch,
} from '../src/ai.ts';

test('AI provider cooldown blocks repeat calls until the cooldown expires', () => {
  let now = 10_000;
  const cooldown = createProviderCooldown(() => now);

  assert.equal(cooldown.remainingMs('Gemini'), 0);
  cooldown.coolDown('Gemini', 60_000);
  assert.equal(cooldown.remainingMs('Gemini'), 60_000);

  now += 25_000;
  assert.equal(cooldown.remainingMs('Gemini'), 35_000);

  now += 35_000;
  assert.equal(cooldown.remainingMs('Gemini'), 0);
});

test('AI provider cooldowns are isolated by provider and can be cleared', () => {
  const cooldown = createProviderCooldown(() => 1_000);
  cooldown.coolDown('Gemini', 90_000);

  assert.equal(cooldown.remainingMs('Gemini'), 90_000);
  assert.equal(cooldown.remainingMs('Groq'), 0);

  cooldown.clear('Gemini');
  assert.equal(cooldown.remainingMs('Gemini'), 0);
});

test('commentary retry delay grows exponentially and is capped at 15 minutes', () => {
  assert.equal(commentaryRetryDelaySeconds(1), 30);
  assert.equal(commentaryRetryDelaySeconds(2), 60);
  assert.equal(commentaryRetryDelaySeconds(3), 120);
  assert.equal(commentaryRetryDelaySeconds(4), 240);
  assert.equal(commentaryRetryDelaySeconds(5), 480);
  assert.equal(commentaryRetryDelaySeconds(6), 900);
  assert.equal(commentaryRetryDelaySeconds(20), 900);
});


test('batched commentary uses unique batch IDs even when matches share ball sequence numbers', () => {
  const parsed = parseCommentaryBatch([
    '1|A batter drives the first delivery for four.',
    '2|The second match records a wicket on its first delivery.',
  ].join('\\n'));

  assert.equal(parsed.size, 2);
  assert.match(parsed.get(1), /drives the first delivery/);
  assert.match(parsed.get(2), /records a wicket/);
});
