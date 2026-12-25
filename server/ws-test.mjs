import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.TEST_WS_URL ?? 'ws://127.0.0.1:3000/ws?matchId=demo';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const noGaps = (sequences) => sequences.every((seq, index) =>
  index === 0 || seq === sequences[index - 1] + 1
);

function connect(since) {
  const url = since === undefined ? BASE : `${BASE}&since=${since}`;
  const socket = new WebSocket(url);
  const balls = [];
  const opened = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('WebSocket connection timed out')), 8000);
    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve();
    }, { once: true });
    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('WebSocket connection failed'));
    }, { once: true });
  });

  socket.addEventListener('message', (event) => {
    try {
      const message = JSON.parse(event.data);
      // Chat and commentary share this socket but are not ball deliveries.
      if (message.type === 'ball' && Number.isSafeInteger(message.seq)) {
        balls.push(message.seq);
      }
    } catch {
      // Ignore malformed/non-JSON messages in this diagnostic test.
    }
  });

  return { socket, balls, opened };
}

test('WebSocket delivers ordered ball events and replays after reconnect', async (t) => {
  const fans = Array.from({ length: 50 }, () => connect());
  let reconnect;
  try {
    await Promise.all(fans.map((fan) => fan.opened));
    await sleep(7000);

    assert.ok(fans.every((fan) => fan.balls.length > 0),
      'all 50 connected fans should receive at least one ball');

    const liveFans = fans.slice(1);
    const liveResults = liveFans.map((fan) => noGaps(fan.balls));
    assert.ok(liveResults.every(Boolean),
      `live ball sequences should have no gaps; failed clients: ${liveResults.filter((ok) => !ok).length}`);

    const lastSequence = fans[0].balls.at(-1);
    assert.ok(Number.isSafeInteger(lastSequence), 'first fan should have a last ball sequence');

    fans[0].socket.close();
    await sleep(500);
    reconnect = connect(lastSequence);
    await reconnect.opened;
    await sleep(5000);

    assert.ok(reconnect.balls.length > 0, 'reconnected fan should receive replayed or next live ball');
    assert.equal(reconnect.balls[0], lastSequence + 1,
      'reconnect should resume at exactly the next sequence');
    assert.ok(noGaps(reconnect.balls),
      'reconnected ball sequence should have no gaps');
  } finally {
    fans.forEach((fan) => {
      if (fan.socket.readyState === WebSocket.OPEN || fan.socket.readyState === WebSocket.CONNECTING) fan.socket.close();
    });
    if (reconnect && (reconnect.socket.readyState === WebSocket.OPEN || reconnect.socket.readyState === WebSocket.CONNECTING)) {
      reconnect.socket.close();
    }
  }
});
