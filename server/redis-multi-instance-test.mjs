import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const { Pool } = pg;
const primaryWsUrl = process.env.TEST_PRIMARY_WS_URL ?? 'ws://127.0.0.1:3000/ws';
const secondaryBaseUrl = (process.env.TEST_SECONDARY_BASE_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
const primaryBaseUrl = (process.env.TEST_PRIMARY_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for cross-instance WebSocket event')), ms));

test('Redis Pub/Sub forwards a ball from backend B to a WebSocket client on backend A', async () => {
  assert.ok(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD,
    'Set ADMIN_EMAIL and ADMIN_PASSWORD in server/.env');
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be set in server/.env');

  const healthA = await fetch(`${primaryBaseUrl}/api/health`);
  const healthB = await fetch(`${secondaryBaseUrl}/api/health`);
  assert.equal(healthA.status, 200, 'backend A must be running on port 3000');
  assert.equal(healthB.status, 200, 'backend B must be running on port 3001');

  const login = await fetch(`${secondaryBaseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(login.status, 200, 'admin login on backend B must succeed');
  const { token } = await login.json();

  const matchId = `redis-test-${Date.now()}`;
  let socket;
  try {
    await pool.query(
      'insert into matches (id, name, team_a, team_b, status) values ($1, $2, $3, $4, $5)',
      [matchId, 'Redis Integration Test', 'Team A', 'Team B', 'live'],
    );

    socket = new WebSocket(`${primaryWsUrl}?matchId=${encodeURIComponent(matchId)}`);
    await Promise.race([
      new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', () => reject(new Error('WebSocket connection to backend A failed')), { once: true });
      }),
      timeout(8000),
    ]);

    const receivedBall = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Backend A did not receive the ball published by backend B')), 8000);
      socket.addEventListener('message', (event) => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === 'ball' && message.matchId === matchId) {
          clearTimeout(timer);
          resolve(message);
        }
      });
    });

    const score = await fetch(`${secondaryBaseUrl}/api/matches/${encodeURIComponent(matchId)}/score`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        game: 1,
        innings: 1,
        batter: 'Redis Test Batter',
        bowler: 'Redis Test Bowler',
        runsBat: 4,
        extras: 0,
        extraType: null,
        wicket: false,
        commentary: 'Cross-instance Redis Pub/Sub test',
      }),
    });
    assert.equal(score.status, 201, `manual scoring on backend B should succeed (HTTP ${score.status})`);

    const ball = await Promise.race([receivedBall, timeout(10000)]);
    assert.equal(ball.matchId, matchId);
    assert.equal(ball.seq, 1);
    console.log('PASS: backend B published ball seq=1; backend A WebSocket received it through Redis.');
  } finally {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      socket.close();
    }
    await pool.query('delete from balls where match_id = $1', [matchId]).catch(() => undefined);
    await pool.query('delete from matches where id = $1', [matchId]).catch(() => undefined);
    await pool.end();
  }
});
