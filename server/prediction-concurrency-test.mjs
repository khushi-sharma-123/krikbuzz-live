import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const baseUrl = (process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const createdEmails = [];

async function api(path, options = {}, token) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
}

async function signup(label) {
  const email = `prediction-race-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  const response = await api('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password: 'Krikbuzz-Test-2026!',
      name: `Prediction Race ${label}`,
    }),
  });
  assert.equal(response.status, 201, 'test fan account should be created');
  return { email, token: (await response.json()).token };
}

test('prediction concurrency and over-locking integration', async (t) => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured in server/.env');
  assert.ok(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD,
    'ADMIN_EMAIL and ADMIN_PASSWORD are required to pause the demo simulator safely');

  let matchId;
  let adminToken;

  try {
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }),
    });
    assert.equal(login.status, 200, 'configured admin credentials must log in');
    adminToken = (await login.json()).token;

    const stop = await api('/api/matches/demo/simulate', {
      method: 'POST',
      body: JSON.stringify({ action: 'stop' }),
    }, adminToken);
    assert.equal(stop.status, 200, 'demo simulator must pause during the race test');
    await stop.json();
    // This isolated test match is not driven by the demo simulator.
    const game = 1;

    matchId = `prediction-race-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    await pool.query(
      'insert into matches (id, name, team_a, team_b, status) values ($1, $2, $3, $4, $5)',
      [matchId, 'Prediction Concurrency Test', 'Test XI A', 'Test XI B', 'live'],
    );

    const [sameFan, fanA, fanB, lateFan] = await Promise.all([
      signup('same'),
      signup('a'),
      signup('b'),
      signup('late'),
    ]);

    await t.test('two simultaneous submissions from the same fan create exactly one prediction', async () => {
      const payload = { innings: 1, over: 0, bucket: '6-10' };
      const responses = await Promise.all([
        api(`/api/matches/${matchId}/predictions`, { method: 'POST', body: JSON.stringify(payload) }, sameFan.token),
        api(`/api/matches/${matchId}/predictions`, { method: 'POST', body: JSON.stringify(payload) }, sameFan.token),
      ]);
      assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
      const rejected = responses.find((r) => r.status === 409);
      assert.equal((await rejected.json()).error, 'already_predicted');
      const count = await pool.query(
        'select count(*)::int as count from predictions where match_id = $1 and user_id = (select id from users where email like $2 limit 1)',
        [matchId, sameFan.email],
      );
      assert.equal(count.rows[0].count, 1, 'database must contain one row for the same fan and over');
    });

    await t.test('different fans can both predict the same unopened over', async () => {
      const payload = { innings: 1, over: 0, bucket: '0-5' };
      const responses = await Promise.all([
        api(`/api/matches/${matchId}/predictions`, { method: 'POST', body: JSON.stringify(payload) }, fanA.token),
        api(`/api/matches/${matchId}/predictions`, { method: 'POST', body: JSON.stringify(payload) }, fanB.token),
      ]);
      assert.deepEqual(responses.map((r) => r.status), [201, 201]);
    });

    await t.test('prediction is rejected once the requested over has started', async () => {
      await pool.query(
        `insert into balls
          (match_id, seq, game, innings, over, ball_in_over, batter, bowler,
           runs_bat, extras, extra_type, wicket, is_legal)
         values ($1, 1, $2, 1, 0, 1, 'Test Batter', 'Test Bowler', 1, 0, null, false, true)`,
        [matchId, game],
      );
      const response = await api(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        body: JSON.stringify({ innings: 1, over: 0, bucket: '11+' }),
      }, lateFan.token);
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error, 'over_already_started');
    });
  } finally {
    if (matchId) {
      await pool.query('delete from predictions where match_id = $1', [matchId]).catch(() => undefined);
      await pool.query('delete from balls where match_id = $1', [matchId]).catch(() => undefined);
      await pool.query('delete from matches where id = $1', [matchId]).catch(() => undefined);
    }
    if (createdEmails.length) {
      await pool.query('delete from users where email = any($1::text[])', [createdEmails]).catch(() => undefined);
    }
    if (adminToken && process.env.SIM_AUTOSTART !== 'false') {
      await api('/api/matches/demo/simulate', {
        method: 'POST',
        body: JSON.stringify({ action: 'start' }),
      }, adminToken).catch(() => undefined);
    }
    await pool.end();
  }
});
