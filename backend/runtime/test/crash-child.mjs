// Crash worker: plays a Royal run until after its save, prints the acknowledged state, then dies with SIGKILL
// while one input is accepted but not yet committed (it must never be ACKed or survive).
import { makeEnv, T0 } from './fixtures.mjs';
const [dir, idStr] = process.argv.slice(2);
const clk = { now: T0 };
const env = makeEnv(dir, clk);
const b = env.buy(Number(idStr), { royal: true });
const rt = env.runtime();
const o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'crash-start' });
let k = 0, seq = 0;
const adv = () => { k++; clk.now = T0 + Math.floor(k * 1000 / 60); return rt.tickAll(); };
const acks = [];
// A short hop at tick ~20 (variable height), then no input: the Royal life absorbs the first hit.
acks.push(...await (async () => { while (rt.inspect(o.sessionId).state.tick < 20) adv(); const p = rt.input(o.sessionId, o.token, [{ seq: ++seq, action: 'jump_start', clientTick: 20 }, { seq: ++seq, action: 'jump_end', clientTick: 23 }]); adv(); return p; })());
while (rt.inspect(o.sessionId).state.savedAtTick < 0) { adv(); rt.snapshot(o.sessionId, o.token); }
for (let i = 0; i < 70; i++) { adv(); rt.snapshot(o.sessionId, o.token); }
const T = rt.inspect(o.sessionId).state.tick;
const p2 = rt.input(o.sessionId, o.token, [{ seq: ++seq, action: 'duck_start', clientTick: T }]);
adv(); acks.push(...await p2);
const lastAcked = { ...rt.inspect(o.sessionId), state: undefined };
rt.input(o.sessionId, o.token, [{ seq: ++seq, action: 'duck_end', clientTick: rt.inspect(o.sessionId).state.tick + 2 }]).catch(() => {});
process.stdout.write(JSON.stringify({ sessionId: o.sessionId, token: o.token, acks, ackTick: lastAcked.ackTick, clock: clk.now }) + '\n', () => process.kill(process.pid, 'SIGKILL'));
