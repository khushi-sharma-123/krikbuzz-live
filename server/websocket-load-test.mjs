import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { performance } from 'node:perf_hooks';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const baseUrl = (process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const wsBaseUrl = process.env.TEST_WS_URL ?? baseUrl.replace(/^http/, 'ws') + '/ws';
const CLIENT_COUNT = 50;

async function connectClient(url, onCreate) {
  const socket = new WebSocket(url);
  onCreate?.(socket);
  await Promise.race([
    new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('A WebSocket client failed to connect')), { once: true });
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out connecting a WebSocket client')), 10000)),
  ]);
  return socket;
}

function waitForBall(socket, matchId) {
  const received = [];
  let resolveFirst;
  let rejectFirst;
  const first = new Promise((resolve, reject) => {
    resolveFirst = resolve;
    rejectFirst = reject;
  });
  const onMessage = (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type !== 'ball' || message.matchId !== matchId) return;
    received.push({ seq: message.seq, receivedAt: Date.now() });
    if (received.length === 1) resolveFirst(received[0]);
  };
  socket.addEventListener('message', onMessage);
  const timeout = setTimeout(() => rejectFirst(new Error('Client did not receive the broadcast within 15 seconds')), 15000);
  return {
    first: first.finally(() => clearTimeout(timeout)),
    received,
    stop: () => socket.removeEventListener('message', onMessage),
  };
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

test('50 connected WebSocket clients receive one live ball within one second', async () => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be set in server/.env');
  const health = await fetch(baseUrl + '/api/health');
  assert.equal(health.status, 200, 'backend must be running');
  const token = await loginAdmin();
  const matchId = 'ws-load-' + Date.now();
  const sockets = [];

  try {
    await pool.query(
      'insert into matches (id, name, team_a, team_b, status) values ($1, $2, $3, $4, $5)',
      [matchId, 'WebSocket 50 Client Load Test', 'Team A', 'Team B', 'live'],
    );

    const connected = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () =>
        connectClient(wsBaseUrl + '?matchId=' + encodeURIComponent(matchId), (socket) => sockets.push(socket)),
      ),
    );
    assert.equal(connected.length, CLIENT_COUNT);
    assert.equal(sockets.length, CLIENT_COUNT);
    
    // Attach all listeners before publishing the ball so no client can miss the event.
    const listeners = sockets.map((socket) => waitForBall(socket, matchId));
    // Attach rejection handlers before starting the HTTP request so a slow request
    // cannot leave timed-out client promises temporarily unhandled.
    const deliveriesPromise = Promise.all(listeners.map((listener) => listener.first));
    const response = await fetch(baseUrl + '/api/matches/' + encodeURIComponent(matchId) + '/score', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({
        game: 1, innings: 1, batter: 'Load Test Batter', bowler: 'Load Test Bowler',
        runsBat: 1, extras: 0, extraType: null, wicket: false, commentary: '50-client broadcast test',
      }),
    });
    assert.equal(response.status, 201, 'manual scoring must publish a ball');
    const broadcastAt = Number(response.headers.get('x-ball-broadcast-at'));
    assert.ok(Number.isFinite(broadcastAt) && broadcastAt > 0, 'server must return its broadcast timestamp');
    const ball = (await response.json()).ball;
    const deliveries = await deliveriesPromise;

    const missing = deliveries.filter((item) => item.seq !== ball.seq).length;
    assert.equal(missing, 0, 'all clients must receive the exact published sequence');
    const latencies = deliveries.map((item) => item.receivedAt - broadcastAt);
    const maxLatency = Math.max(...latencies);
    const sorted = [...latencies].sort((a, b) => a - b);
    const p95Latency = sorted[Math.ceil(sorted.length * 0.95) - 1];

    // Give any accidental duplicate event a short window to arrive.
    await new Promise((resolve) => setTimeout(resolve, 250));
    const duplicateClients = listeners.filter((listener) => listener.received.length !== 1).length;
    for (const listener of listeners) listener.stop();

    assert.equal(duplicateClients, 0, 'each client must receive exactly one copy of this ball');
    assert.ok(maxLatency < 1000, 'all 50 clients should receive the ball within 1 second; max was ' + maxLatency.toFixed(1) + 'ms');

    console.log('PASS: ' + CLIENT_COUNT + '/' + CLIENT_COUNT + ' clients received seq ' + ball.seq);
    console.log('WebSocket delivery latency from server broadcast: p95 ' + p95Latency.toFixed(1) + 'ms; max ' + maxLatency.toFixed(1) + 'ms');
    console.log('Duplicates: 0');
  } finally {
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    }
    await pool.query('delete from balls where match_id = $1', [matchId]).catch(() => undefined);
    await pool.query('delete from matches where id = $1', [matchId]).catch(() => undefined);
    await pool.end();
  }
});
