import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const { Pool } = pg;
const baseUrl = (process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const wsBaseUrl = (process.env.TEST_WS_URL ?? baseUrl.replace(/^http/, 'ws') + '/ws');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openSocket(url, onCreate) {
  const socket = new WebSocket(url);
  onCreate?.(socket);
  await Promise.race([
    new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('WebSocket connection failed')), { once: true });
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('WebSocket connection timed out')), 8000)),
  ]);
  return socket;
}

function collectBalls(socket, matchId, count) {
  const messages = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage);
      reject(new Error('Timed out waiting for ' + count + ' ball event(s); received ' + messages.length));
    }, 8000);
    function onMessage(event) {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type !== 'ball' || message.matchId !== matchId) return;
      messages.push(message);
      if (messages.length >= count) {
        clearTimeout(timer);
        socket.removeEventListener('message', onMessage);
        resolve(messages);
      }
    }
    socket.addEventListener('message', onMessage);
  });
}

async function loginAdmin() {
  assert.ok(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD, 'Set ADMIN_EMAIL and ADMIN_PASSWORD in server/.env');
  const response = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(response.status, 200, 'admin login must succeed');
  return (await response.json()).token;
}

async function recordBall(token, matchId, label) {
  const response = await fetch(baseUrl + '/api/matches/' + encodeURIComponent(matchId) + '/score', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({
      game: 1, innings: 1, batter: 'WebSocket Test Batter', bowler: 'WebSocket Test Bowler',
      runsBat: 1, extras: 0, extraType: null, wicket: false, commentary: label,
    }),
  });
  assert.equal(response.status, 201, 'manual scoring should create a ball');
  return (await response.json()).ball;
}

test('WebSocket reconnect replays missed balls in order and fans out to multiple clients', async () => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be set in server/.env');
  const health = await fetch(baseUrl + '/api/health');
  assert.equal(health.status, 200, 'backend must be running');
  const token = await loginAdmin();
  const matchId = 'ws-reliability-' + Date.now();
  const sockets = [];

  try {
    await pool.query(
      'insert into matches (id, name, team_a, team_b, status) values ($1, $2, $3, $4, $5)',
      [matchId, 'WebSocket Reliability Test', 'Team A', 'Team B', 'live'],
    );

    const first = await recordBall(token, matchId, 'seed ball one');
    const second = await recordBall(token, matchId, 'seed ball two');
    const third = await recordBall(token, matchId, 'seed ball three');
    assert.deepEqual([first.seq, second.seq, third.seq], [1, 2, 3]);

    // Reconnect after seq 1: only the two missed deliveries should be replayed.
    let replayPromise;
    const reconnect = await openSocket(
      wsBaseUrl + '?matchId=' + encodeURIComponent(matchId) + '&since=1',
      (socket) => { replayPromise = collectBalls(socket, matchId, 2); },
    );
    sockets.push(reconnect);
    const replayed = await replayPromise;
    assert.deepEqual(replayed.map((ball) => ball.seq), [2, 3], 'replay must be ascending and exclude the already processed sequence');
    assert.equal(new Set(replayed.map((ball) => ball.seq)).size, 2, 'replay must not duplicate sequence numbers');

    // Two independently connected fans must both receive the same next delivery.
    const fanA = await openSocket(wsBaseUrl + '?matchId=' + encodeURIComponent(matchId));
    const fanB = await openSocket(wsBaseUrl + '?matchId=' + encodeURIComponent(matchId));
    sockets.push(fanA, fanB);
    const fanAEvent = collectBalls(fanA, matchId, 1);
    const fanBEvent = collectBalls(fanB, matchId, 1);
    const liveBall = await recordBall(token, matchId, 'fan-out delivery');
    const [receivedA, receivedB] = await Promise.all([fanAEvent, fanBEvent]);
    assert.equal(receivedA[0].seq, liveBall.seq);
    assert.equal(receivedB[0].seq, liveBall.seq);
    assert.equal(receivedA[0].seq, receivedB[0].seq);
    console.log('PASS: reconnect replayed seq 2,3 in order; both connected clients received seq 4.');
  } finally {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    }
    await wait(100);
    await pool.query('delete from balls where match_id = $1', [matchId]).catch(() => undefined);
    await pool.query('delete from matches where id = $1', [matchId]).catch(() => undefined);
    await pool.end();
  }
});
