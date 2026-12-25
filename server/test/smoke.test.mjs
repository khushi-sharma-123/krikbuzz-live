import test from 'node:test';
import assert from 'node:assert/strict';

const baseUrl = (process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const email = `smoke-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
const password = 'Krikbuzz-Test-2026!';
let token;
let matchId = 'demo';

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
}

test('Krikbuzz Live API smoke tests', async (t) => {
  const health = await request('/api/health');
  assert.equal(health.status, 200, 'health endpoint should return HTTP 200');
  assert.deepEqual(await health.json(), { status: 'ok' });

  await t.test('signup creates a fan account and returns a token', async () => {
    const response = await request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name: 'Smoke Test Fan', role: 'admin' }),
    });
    assert.equal(response.status, 201);
    const data = await response.json();
    assert.ok(data.token, 'signup should return a JWT');
    assert.equal(data.user.email, email);
    assert.equal(data.user.role, 'fan', 'public signup must never grant admin role');
    token = data.token;
  });

  await t.test('duplicate signup is rejected', async () => {
    const response = await request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name: 'Duplicate' }),
    });
    assert.equal(response.status, 409);
  });

  await t.test('login and authenticated identity work', async () => {
    const login = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    const data = await login.json();
    assert.ok(data.token);
    token = data.token;

    const me = await request('/api/me');
    assert.equal(me.status, 200);
    const identity = await me.json();
    assert.equal(identity.user.email, email);
    assert.equal(identity.user.role, 'fan');
  });

  await t.test('invalid credentials and missing authentication are rejected', async () => {
    const badLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    const unauthenticated = await fetch(`${baseUrl}/api/me`);
    assert.equal(unauthenticated.status, 401);
  });

  await t.test('push configuration is public and subscription writes require authentication', async () => {
    const config = await fetch(`${baseUrl}/api/push/config`);
    assert.equal(config.status, 200);
    const data = await config.json();
    assert.equal(typeof data.enabled, 'boolean');
    assert.equal(data.enabled ? typeof data.publicKey === 'string' : data.publicKey === null, true);

    const anonymous = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ matchId, subscription: {} }),
    });
    assert.equal(anonymous.status, 401);
  });

  await t.test('fan cannot access admin-only route', async () => {
    const response = await request('/api/admin/ping');
    assert.equal(response.status, 403);
  });


  await t.test('simulation and manual scoring reject anonymous users and fans', async () => {
    const scoreBody = {
      game: 1,
      innings: 1,
      batter: 'Test Batter',
      bowler: 'Test Bowler',
      runsBat: 1,
      extras: 0,
      extraType: null,
      wicket: false,
    };

    for (const [path, body] of [
      [`/api/matches/${matchId}/simulate`, { action: 'stop' }],
      [`/api/matches/${matchId}/score`, scoreBody],
    ]) {
      const anonymous = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(anonymous.status, 401, `${path} must reject anonymous requests`);

      const fan = await request(path, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      assert.equal(fan.status, 403, `${path} must reject fan accounts`);
    }
  });

  await t.test('provider scorecard rejects malformed match IDs without calling the provider', async () => {
    const response = await fetch(`${baseUrl}/api/cricket/matches/not-a-uuid/scorecard`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_match_id' });
  });

  await t.test('match list, detail and ball replay endpoints work', async () => {
    const list = await request('/api/matches');
    assert.equal(list.status, 200);
    const listData = await list.json();
    assert.ok(Array.isArray(listData.matches));
    assert.ok(listData.matches.length > 0);
    assert.ok(listData.matches.some((match) => match.id === matchId));

    const detail = await request(`/api/matches/${matchId}`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).match.id, matchId);

    const replay = await request(`/api/matches/${matchId}/balls?since=0&limit=20`);
    assert.equal(replay.status, 200);
    const replayData = await replay.json();
    assert.ok(Array.isArray(replayData.balls));
    for (let i = 1; i < replayData.balls.length; i++) {
      assert.ok(replayData.balls[i].seq > replayData.balls[i - 1].seq, 'balls must be in ascending sequence order');
    }

    const future = await request(`/api/matches/${matchId}/balls?since=999999999`);
    assert.equal(future.status, 200);
    assert.deepEqual((await future.json()).balls, []);

    const missing = await request('/api/matches/not-a-real-match');
    assert.equal(missing.status, 404);
  });


  await t.test('prediction validation, authentication and leaderboard work', async () => {
    const unauthenticated = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    assert.equal(unauthenticated.status, 401);

    const invalidBucket = await request(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings: 1, over: 0, bucket: '100+' }),
    });
    assert.equal(invalidBucket.status, 400);

    const invalidLookup = await request(`/api/matches/${matchId}/predictions/me?game=1&innings=1&over=999`);
    assert.equal(invalidLookup.status, 400);

    const leaderboard = await fetch(`${baseUrl}/api/matches/${matchId}/leaderboard`);
    assert.equal(leaderboard.status, 200);
    assert.ok(Array.isArray((await leaderboard.json()).leaderboard));
  });

  await t.test('chat history is authenticated and invalid messages are rejected before moderation', async () => {
    const unauthenticatedHistory = await fetch(`${baseUrl}/api/matches/${matchId}/chat`);
    assert.equal(unauthenticatedHistory.status, 401);

    const history = await request(`/api/matches/${matchId}/chat`);
    assert.equal(history.status, 200);
    assert.ok(Array.isArray((await history.json()).messages));

    const invalidMessage = await request(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text: '   ' }),
    });
    assert.equal(invalidMessage.status, 400);
  });

  await t.test('chat rate limit allows five requests and rejects the sixth within ten seconds', async () => {
    const isolatedAccount = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `chat-limit-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
        password,
        name: 'Chat Limit Test',
      }),
    });
    assert.equal(isolatedAccount.status, 201);
    token = (await isolatedAccount.json()).token;

    const responses = [];
    for (let i = 0; i < 6; i++) {
      responses.push(await request(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: '   ' }),
      }));
    }
    assert.deepEqual(
      responses.map((response) => response.status),
      [400, 400, 400, 400, 400, 429],
      'the sixth chat request in the window must be rate limited before message validation',
    );
    assert.equal(responses[5].headers.get('retry-after'), '60');
    const limited = await responses[5].json();
    assert.equal(limited.error, 'rate_limit_exceeded');
    assert.match(limited.message, /try again in 1 minute/i);
  });

  await t.test('Ask Match returns stored score facts without requiring an AI call', async () => {
    const response = await request(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the current score?' }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.match(data.answer, /current innings score is/i);
  });

  await t.test('Ask Match answers live status, run rate and overs without AI', async () => {
    for (const [question, expected] of [
      ['How is the match going?', /match is in innings .*current score .*run rate/i],
      ['What is the run rate?', /run rate is .* runs per over/i],
      ['How many overs have been played?', /complete over\(s\).*additional legal ball/i],
    ]) {
      const response = await request(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question }),
      });
      assert.equal(response.status, 200, question);
      const data = await response.json();
      assert.match(data.answer, expected, question);
    }
  });

  await t.test('Ask Match distinguishes the top scorer from the top bowler without AI', async () => {
    // Ask Match is rate-limited per user. Give this test its own account so
    // the expanded question coverage does not consume another test's quota.
    const isolatedAccount = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `ask-leaders-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
        password,
        name: 'Ask Match Leaders Test',
      }),
    });
    assert.equal(isolatedAccount.status, 201);
    token = (await isolatedAccount.json()).token;

    const ask = async (question) => {
      const response = await request(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question }),
      });
      assert.equal(response.status, 200, question);
      return (await response.json()).answer;
    };

    const scorer = await ask('Who is the top scorer?');
    assert.match(scorer, /top scorer|leading batter/i);
    assert.doesNotMatch(scorer, /leading the bowling|recorded wicket event/i);

    const bowler = await ask('Who is the top bowler?');
    assert.doesNotMatch(bowler, /top scorer|leading batter/i);
    assert.match(bowler, /leading the bowling|no bowler has a recorded wicket event/i);
  });

  await t.test('Ask Match identifies the teams without requiring an AI provider', async () => {
    const matchesResponse = await request('/api/matches');
    assert.equal(matchesResponse.status, 200);
    const matchesData = await matchesResponse.json();
    const matches = matchesData.matches;
    assert.ok(Array.isArray(matches), 'matches endpoint should return a matches array');
    const match = matches.find((item) => item.id === matchId);
    assert.ok(match, 'demo match should be listed');

    const response = await request(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is playing?' }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.match(data.answer, new RegExp(match.teamA, 'i'));
    assert.match(data.answer, new RegExp(match.teamB, 'i'));
  });

  await t.test('Ask Match refuses unsupported future and unrecorded match facts', async () => {
    const questions = [
      {
        question: 'What will the score be after 10 overs?',
        expected: /cannot give an exact future score/i,
      },
      {
        question: 'How many runs did Unknown Player XYZ score?',
        expected: /cannot verify batting figures/i,
      },
      {
        question: 'Who won the toss?',
        expected: /cannot verify the toss result/i,
      },
      {
        question: 'Who will win this match?',
        expected: /cannot predict the winner/i,
      },
    ];

    for (const item of questions) {
      const response = await request(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: item.question }),
      });
      assert.equal(response.status, 200, item.question);
      const data = await response.json();
      assert.match(data.answer, item.expected, item.question);
    }
  });

  await t.test('innings summary returns a grounded recap and up to three stored-data highlights', async () => {
    const response = await request(`/api/matches/${matchId}/summary`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(typeof data.summary, 'string');
    assert.ok(data.summary.length > 0);
    assert.ok(Array.isArray(data.highlights));
    assert.ok(data.highlights.length <= 3);
    assert.equal(typeof data.basedOn.deliveries, 'number');
    assert.ok(data.basedOn.deliveries >= 0);
    assert.equal(typeof data.score.runs, 'number');
    assert.equal(typeof data.score.wickets, 'number');
  });

});
