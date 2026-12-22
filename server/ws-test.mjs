const BASE = 'ws://localhost:3000/ws?matchId=demo';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(since) {
  const ws = new WebSocket(since === undefined ? BASE : `${BASE}&since=${since}`);
  const got = [];
  ws.onmessage = (e) => got.push(JSON.parse(e.data).seq);
  ws.onerror = () => console.log('connection error');
  return { ws, got };
}
const noGaps = (a) => a.every((s, i) => i === 0 || s === a[i - 1] + 1);

const fans = Array.from({ length: 50 }, () => connect());
await sleep(7000);
const last = fans[0].got.at(-1);
fans[0].ws.close();
await sleep(7000);
const back = connect(last);
await sleep(5000);

const live = fans.slice(1);
console.log('50 fans received balls:', fans.every((f) => f.got.length > 0));
console.log('No gaps (live):', live.every((f) => noGaps(f.got)));
console.log('Resumed at next ball:', back.got[0] === last + 1);
console.log('No gaps (after reconnect):', noGaps(back.got));
[...live, back].forEach((f) => f.ws.close());