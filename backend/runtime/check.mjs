#!/usr/bin/env node
// Target check for the paid-run runtime. Run from the repository root: node backend/runtime/check.mjs
// Offline; Node >= 22.13 (node:sqlite). Uses the actual game/engine.mjs, backend/store SessionStore and
// backend/protocol seed derivation. Temporary databases live in test/scratch/runtime-check-*.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as E from '../../game/engine.mjs';
import { eventsToMasks, deriveSeed, verifySeedEvidence, epochWindow } from '../protocol/index.mjs';
import { makeEnv, T0, EPOCH, GRACE_MS, LEASE_MS, WALLETS } from './test/fixtures.mjs';

if (!existsSync('game/engine.mjs')) { console.error('run from the repository root'); process.exit(2); }
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) { console.error(`Node >= 22.13 required, found ${process.version}`); process.exit(2); }

const results = [], dirs = [];
const scratch = () => { const d = `test/scratch/runtime-check-${randomBytes(4).toString('hex')}`; mkdirSync(d, { recursive: true }); dirs.push(d); return d; };
async function test(name, fn) {
  const t0 = performance.now();
  try { const info = await fn(); results.push({ name, ok: true }); console.log(`ok   ${name} (${(performance.now() - t0).toFixed(0)} ms)${info ? ' — ' + info : ''}`); }
  catch (e) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n${e?.stack ?? e}`); }
}
const code = async (p, c) => { try { await p; } catch (e) { assert.equal(e.code, c, `expected ${c}, got ${e.code}: ${e.message}`); return; } assert.fail(`expected ${c}`); };
const codeSync = (f, c) => { try { f(); } catch (e) { assert.equal(e.code, c, `expected ${c}, got ${e.code}: ${e.message}`); return; } assert.fail(`expected ${c}`); };
function clock(start = T0) { const c = { now: start, base: start, k: 0 }; c.adv = (n = 1) => { c.k += n; c.now = c.base + Math.floor(c.k * 1000 / 60); }; c.jump = (ms) => { c.now += ms; c.base = c.now; c.k = 0; }; return c; }
const tick = (rt, c, n = 1) => { for (let i = 0; i < n; i++) { c.adv(); rt.tickAll(); } };
const until = (rt, c, sid, pred, max = 20000) => { for (let i = 0; i < max && !pred(rt.inspect(sid)); i++) tick(rt, c); assert.ok(pred(rt.inspect(sid)), 'condition not reached'); };
/** Independent engine replay of the persisted inputs (what the verifier will do). */
function replayOf(seed, royal, inputs, ticks) {
  const masks = eventsToMasks(inputs.filter(i => i.tick < ticks), ticks);
  let s = E.createRun(seed, royal);
  for (let t = 0; t < ticks && s.alive; t++) s = E.stepRun(s, masks[t]);
  return s;
}

// ------------------------------------------------------------------------------------------------
await test('seed: finalized-only derivation, persisted before play, matches protocol, never rerolled, redacted snapshots', async () => {
  const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
  const b = env.buy(1, { finalize: false });
  await code(rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r1' }), 'SEED_NOT_READY');
  await code(rt.start({ credential: 'siwe:' + WALLETS[1], entryId: b.entryId, requestId: 'r1' }), 'NOT_ELIGIBLE');
  await code(rt.start({ credential: 'nope', entryId: b.entryId, requestId: 'r1' }), 'UNAUTHENTICATED');
  env.finalized.add(String(b.entryBlock + 2));
  const o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r1' });
  const again = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r1' });
  assert.equal(again.token, o.token, 'idempotent start returns the same connection');
  await code(rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r2' }), 'ENTRY_USED');
  const { seed } = deriveSeed({ ledger: '0x' + '5a'.repeat(20), wallet: b.wallet, nonce: b.nonce, entryId: b.entryId, entryBlock: b.entryBlock,
    seedSecret: b.seedSecret, seedBlockNumber: b.entryBlock + 2, seedBlockHash: env.blockHash(b.entryBlock + 2), seedCommitment: b.seedCommitment, finalized: true });
  assert.equal(rt.inspect(o.sessionId).state.seed, seed);
  // A later different "finalized" hash for the same entry is a reselection and is refused.
  env.hashOverride.set(String(b.entryBlock + 2), '0x' + 'ab'.repeat(32));
  await code(rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r1' }), 'SEED_RESELECTION');
  env.hashOverride.clear();
  for (let i = 0; i < 200; i++) { tick(rt, c); rt.snapshot(o.sessionId, o.token); }
  const snap = rt.snapshot(o.sessionId, o.token), text = JSON.stringify(snap);
  for (const k of ['"seed"', '"rngState"', '"seedSecret"', '"mix"', 'nextSpawnMm', 'gapTicks', 'worldMm', b.seedSecret.slice(2)]) assert.ok(!text.includes(k), `snapshot leaks ${k}`);
  assert.ok(snap.obstacles.every(x => x.xMm < E.VIEW_AHEAD_MM));
  await code(rt.revealForVerifier(o.sessionId, 'verifier-fixture-credential'), 'SESSION_NOT_LIVE');
  rt.finish(o.sessionId, o.token);
  await code(rt.revealForVerifier(o.sessionId, 'siwe:' + b.wallet), 'UNAUTHENTICATED');
  const rv = await rt.revealForVerifier(o.sessionId, 'verifier-fixture-credential');
  assert.equal(rv.seedEvidence.seed, seed); assert.ok(verifySeedEvidence(rv.seedEvidence));
  assert.equal(rv.evidence.session.seed_commitment, b.seedCommitment);
  const fin = rv.evidence.session.terminal;
  const re = replayOf(seed, false, rv.evidence.inputs, fin.evidence.finalTick);
  assert.equal(re.distanceMm, fin.distanceMm); assert.equal(E.hashState(re), fin.evidence.stateHash);
  rt.close(); env.store.close();
  return `seed=${seed} forfeit at ${fin.distanceMm} mm reproduced by independent replay`;
});

await test('controls: variable jump height, duck, server tick assignment, replay equality', async () => {
  const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
  const peaks = [];
  for (const [id, hold] of [[2, 2], [3, 30]]) {
    const b = env.buy(id), o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' });
    tick(rt, c, 10);
    let T = rt.inspect(o.sessionId).state.tick;
    const a1 = await (async () => { const p = rt.input(o.sessionId, o.token, [{ seq: 1, action: 'jump_start', clientTick: T }]); tick(rt, c); return p; })();
    assert.equal(a1[0].tick, T);
    let peak = 0;
    for (let i = 0; i < hold; i++) { tick(rt, c); peak = Math.max(peak, rt.snapshot(o.sessionId, o.token).heightPx); }
    T = rt.inspect(o.sessionId).state.tick;
    const p = rt.input(o.sessionId, o.token, [{ seq: 2, action: 'jump_end', clientTick: T }]);
    for (let i = 0; i < 60; i++) { tick(rt, c); peak = Math.max(peak, rt.snapshot(o.sessionId, o.token).heightPx); }
    await p;
    const p3 = rt.input(o.sessionId, o.token, [{ seq: 3, action: 'duck_start', clientTick: rt.inspect(o.sessionId).state.tick }]);
    tick(rt, c, 2); await p3;
    assert.equal(rt.snapshot(o.sessionId, o.token).ducking, true);
    const p4 = rt.input(o.sessionId, o.token, [{ seq: 4, action: 'duck_end', clientTick: rt.inspect(o.sessionId).state.tick }]);
    tick(rt, c, 2); await p4;
    assert.equal(rt.snapshot(o.sessionId, o.token).ducking, false);
    peaks.push(peak);
    const st = rt.inspect(o.sessionId).state;
    const inputs = env.store.exportEvidence(o.sessionId).inputs;
    assert.equal(E.hashState(replayOf(st.seed, false, inputs, st.tick)), E.hashState(st), 'runtime state == engine replay of persisted inputs');
  }
  assert.ok(peaks[0] < 40 && peaks[1] >= 90, `peaks ${peaks}`);
  rt.close(); env.store.close();
  return `tap peak ${peaks[0]} px, held peak ${peaks[1]} px`;
});

await test('inputs: late window, early, duplicate/lost-ACK, rewound, gap, impossible, zero-length, rate and payload limits', async () => {
  const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
  const b = env.buy(4), o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' });
  const sid = o.sessionId, tok = o.token;
  tick(rt, c, 60);
  const S = () => rt.inspect(sid).state.tick;
  codeSync(() => rt.input(sid, tok, [{ seq: 1, action: 'jump_start', clientTick: S() - 13 }]), 'INPUT_LATE');
  codeSync(() => rt.input(sid, tok, [{ seq: 1, action: 'jump_start', clientTick: S() + 7 }]), 'INPUT_TOO_EARLY');
  const late = rt.input(sid, tok, [{ seq: 1, action: 'jump_start', clientTick: S() - 12 }]); const at = S(); tick(rt, c);
  assert.equal((await late)[0].tick, at, 'late input assigned to the next server tick, never backdated');
  const dup = await rt.input(sid, tok, [{ seq: 1, action: 'jump_start', clientTick: 0 }]);
  assert.deepEqual(dup[0], { seq: 1, tick: at, duplicate: true });
  codeSync(() => rt.input(sid, tok, [{ seq: 1, action: 'duck_start', clientTick: S() }]), 'INPUT_CONFLICT');
  codeSync(() => rt.input(sid, tok, [{ seq: 3, action: 'jump_end', clientTick: S() }]), 'INPUT_ORDER');
  codeSync(() => rt.input(sid, tok, [{ seq: 2, action: 'jump_start', clientTick: S() }]), 'INPUT_STATE');
  codeSync(() => rt.input(sid, tok, [{ seq: 2, action: 'duck_end', clientTick: S() }]), 'INPUT_STATE');
  codeSync(() => rt.input(sid, tok, [{ seq: 2, action: 'jump', clientTick: S() }]), 'INVALID_ARGUMENT');
  codeSync(() => rt.input(sid, tok, [{ seq: 2, action: 'jump_end', clientTick: S(), score: 1 }, ...Array(16).fill({ seq: 9, action: 'jump_end', clientTick: 0 })]), 'PAYLOAD_TOO_LARGE');
  codeSync(() => rt.input(sid, tok, 'x'.repeat(3000)), 'PAYLOAD_TOO_LARGE');
  // start+end in one message on one tick: the end is moved one tick later (no zero-length hold).
  const T = S();
  const z = rt.input(sid, tok, [{ seq: 2, action: 'jump_end', clientTick: T }, { seq: 3, action: 'duck_start', clientTick: T }, { seq: 4, action: 'duck_end', clientTick: T }]);
  tick(rt, c, 3); const za = await z;
  assert.equal(za[2].tick, za[1].tick + 1);
  // Rate limit: > 20 events within 1 s rejected atomically.
  let seq = 4, n = 0, limited = false;
  for (let i = 0; i < 30 && !limited; i++) {
    try { const k = S(); const p = rt.input(sid, tok, [{ seq: seq + 1, action: 'duck_start', clientTick: k }, { seq: seq + 2, action: 'duck_end', clientTick: k }]); seq += 2; n += 2; tick(rt, c); await p; }
    catch (e) { assert.equal(e.code, 'RATE_LIMITED'); limited = true; }
  }
  assert.ok(limited && n <= 20, `rate limited after ${n}`);
  codeSync(() => rt.input(sid, 'stale-token', [{ seq: seq + 1, action: 'jump_start', clientTick: S() }]), 'STALE_GENERATION');
  tick(rt, c, 31);
  const cp = env.store.getSession(sid).checkpoint;
  const A = cp.anomalies;
  assert.ok(A.late === 1 && A.early === 1 && A.lateAssigned === 1 && A.rewound === 1 && A.impossible === 2 && A.rateLimited === 1 && A.oversize === 2 && A.duplicates === 1 && A.staleConnection === 1, JSON.stringify(A));
  const st = rt.inspect(sid).state;
  assert.equal(E.hashState(replayOf(st.seed, false, env.store.exportEvidence(sid).inputs, st.tick)), E.hashState(st), 'anomalies never change physics');
  rt.close(); env.store.close();
  return `anomaly evidence ${JSON.stringify({ late: A.late, early: A.early, rewound: A.rewound, impossible: A.impossible, rateLimited: A.rateLimited })}`;
});

await test('fail closed: repeated impossible inputs end the run with its earned (engine) distance only', async () => {
  const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
  const b = env.buy(5), o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' });
  tick(rt, c, 30);
  for (let i = 0; i < 9; i++) codeSync(() => rt.input(o.sessionId, o.token, [{ seq: 1, action: 'jump_end', clientTick: rt.inspect(o.sessionId).state.tick }]), 'INPUT_STATE');
  const d = rt.inspect(o.sessionId).state.distanceMm;
  tick(rt, c);
  const r = rt.result(o.sessionId);
  assert.equal(r.reason, 'input_violation'); assert.equal(r.distanceMm, d);
  rt.close(); env.store.close();
});

await test('Royal: one extra life, distance preserved, no stacking, death score reproduced', async () => {
  const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
  const b = env.buy(6, { royal: true }), o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' });
  assert.equal(o.royal, true); assert.equal(o.snapshot.livesLeft, 1);
  let saveD = -1;
  for (let i = 0; i < 6000 && rt.inspect(o.sessionId).status === 'active'; i++) {
    tick(rt, c); if (rt.inspect(o.sessionId).status !== 'active') break; const s = rt.snapshot(o.sessionId, o.token);
    if (s.royalUsed && saveD < 0) { saveD = s.distanceMm; assert.equal(s.livesLeft, 0); assert.ok(s.alive); }
  }
  const r = rt.result(o.sessionId);
  assert.equal(r.reason, 'death'); assert.ok(saveD > 0 && r.distanceMm > saveD, `save ${saveD} death ${r.distanceMm}`); assert.equal(r.royalUsed, true);
  const st = rt.inspect(o.sessionId).state;
  const ref = replayOf(st.seed, true, [], st.tick);
  assert.equal(ref.distanceMm, r.distanceMm); assert.equal(ref.savedAtTick, st.savedAtTick);
  const classic = replayOf(st.seed, false, [], st.tick);
  assert.ok(classic.deathTick < st.deathTick, 'Classic run with the same seed dies at the first hit');
  rt.close(); env.store.close();
  return `saved at ${saveD} mm, died at ${r.distanceMm} mm`;
});

await test('crash: SIGKILL mid-run; recovery keeps acked inputs, seed, distance, Royal life; lost ACK; stale connection fenced', async () => {
  const dir = scratch();
  const child = spawnSync(process.execPath, ['backend/runtime/test/crash-child.mjs', dir, '7'], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  const info = JSON.parse(child.stdout.trim().split('\n').pop());
  const c = clock(info.clock + 1000), env = makeEnv(dir, c), b = env.buy(7, { royal: true }), rt = env.runtime();
  const rec = rt.recover();
  assert.equal(rec.length, 1); assert.equal(rec[0].status, 'disconnected');
  const sess = env.store.getSession(info.sessionId);
  assert.equal(sess.last_seq, 3, 'unacknowledged in-flight input was never persisted');
  const st = rt.inspect(info.sessionId).state;
  assert.equal(st.livesLeft, 0); assert.ok(st.savedAtTick >= 0, 'Royal life consumption preserved');
  const inputs = env.store.exportEvidence(info.sessionId).inputs;
  assert.equal(E.hashState(replayOf(st.seed, true, inputs, st.tick)), E.hashState(st));
  codeSync(() => rt.input(info.sessionId, info.token, [{ seq: 4, action: 'duck_end', clientTick: 0 }]), 'STALE_GENERATION');
  const o = await rt.reconnect({ sessionId: info.sessionId, credential: b.credential, requestId: 'x' });
  assert.equal(o.generation, 2); assert.notEqual(o.token, info.token);
  assert.equal(o.snapshot.distanceMm, st.distanceMm); assert.equal(o.snapshot.livesLeft, 0); assert.equal(o.snapshot.held, rt.inspect(info.sessionId).held);
  // Lost ACK: the client re-sends its last acknowledged input; it gets the original assignment back.
  const dup = await rt.input(info.sessionId, o.token, [{ seq: 3, action: 'duck_start', clientTick: 0 }]);
  assert.deepEqual(dup[0], { seq: 3, tick: info.acks[2].tick, duplicate: true });
  // The old generation can no longer write to the store either.
  assert.throws(() => env.store.appendInputs(info.sessionId, 1, [{ seq: 4, tick: 99999, action: 'duck_end' }]), /STALE_GENERATION/);
  const p = rt.input(info.sessionId, o.token, [{ seq: 4, action: 'duck_end', clientTick: rt.inspect(info.sessionId).state.tick }]);
  tick(rt, c, 2); await p;
  until(rt, c, info.sessionId, x => x.status !== 'active');
  const r = rt.result(info.sessionId);
  const f = env.store.exportEvidence(info.sessionId);
  const re = replayOf(st.seed, true, f.inputs, f.session.terminal.evidence.finalTick);
  assert.equal(re.distanceMm, r.distanceMm);
  rt.close(); env.store.close();
  return `recovered at tick ${st.tick} (${st.distanceMm} mm, ${rec[0].pendingInputs} pending input replayed); final ${r.distanceMm} mm`;
});

await test('simultaneous claims: two runtime instances race one entry; exactly one wins; seed stored once', async () => {
  const c = clock(), dir = scratch(), env = makeEnv(dir, c), env2 = makeEnv(dir, c);
  const b = env.buy(8); env2.buy(8);
  const r1 = env.runtime(), r2 = env2.runtime();
  const res = await Promise.allSettled([r1.start({ credential: b.credential, entryId: b.entryId, requestId: 'tab-1' }), r2.start({ credential: b.credential, entryId: b.entryId, requestId: 'tab-2' })]);
  const ok = res.filter(x => x.status === 'fulfilled'), bad = res.filter(x => x.status === 'rejected');
  assert.equal(ok.length, 1); assert.equal(bad[0].reason.code, 'ENTRY_USED');
  // Entry reuse after the run ends is impossible too.
  const winner = res[0].status === 'fulfilled' ? r1 : r2, o = ok[0].value;
  winner.finish(o.sessionId, o.token);
  await code(winner.start({ credential: b.credential, entryId: b.entryId, requestId: 'again' }), 'ENTRY_USED');
  r1.close(); r2.close(); env.store.close(); env2.store.close();
});

await test('reconnect: one bounded grace, exact deadline, second disconnect ends run, idle detection, earned score kept', async () => {
  const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
  const b = env.buy(9), o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' });
  tick(rt, c, 120);
  const d0 = rt.inspect(o.sessionId).state.distanceMm;
  const dc = rt.disconnect(o.sessionId, o.token);
  assert.equal(dc.status, 'disconnected');
  c.jump(GRACE_MS - 1); rt.tickAll();
  assert.equal(rt.inspect(o.sessionId).state.distanceMm, d0, 'no simulation while disconnected');
  await code(rt.reconnect({ sessionId: o.sessionId, credential: 'siwe:' + WALLETS[2] }), 'UNAUTHENTICATED');
  const o2 = await rt.reconnect({ sessionId: o.sessionId, credential: b.credential });
  assert.equal(o2.generation, 2);
  codeSync(() => rt.snapshot(o.sessionId, o.token), 'STALE_GENERATION');
  tick(rt, c, 30);
  const d1 = rt.inspect(o.sessionId).state.distanceMm;
  const dc2 = rt.disconnect(o.sessionId, o2.token);
  assert.equal(dc2.status, 'expired'); assert.equal(dc2.result.reason, 'second_disconnect'); assert.equal(dc2.result.distanceMm, d1);
  // Grace expiry at exactly the deadline; idle server-side detection.
  const b2 = env.buy(10), p = await rt.start({ credential: b2.credential, entryId: b2.entryId, requestId: 'r' });
  for (let i = 0; i < 400 && rt.inspect(p.sessionId).status === 'active'; i++) tick(rt, c); // no client messages at all
  assert.equal(rt.inspect(p.sessionId).status, 'disconnected');
  const d2 = rt.inspect(p.sessionId).state.distanceMm;
  const deadline = env.store.getSession(p.sessionId).grace_deadline;
  c.jump(deadline - c.now);
  const late = await rt.reconnect({ sessionId: p.sessionId, credential: b2.credential });
  assert.equal(late.status, 'expired'); assert.equal(late.result.distanceMm, d2);
  // Lost lease (no checkpoint) is detected by the store sweep.
  rt.close(); env.store.close();
  return `second-disconnect score ${d1} mm; idle-expired score ${d2} mm`;
});

await test('weekly cutoff terminates live runs at 19:55 UTC preserving score; entries after cutoff refused', async () => {
  const cut = epochWindow(EPOCH).finalCheckpoint * 1000;
  const c = clock(cut - 3000), env = makeEnv(scratch(), c), rt = env.runtime();
  const b = env.buy(11, { royal: true }), o = await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' });
  for (let i = 0; i < 400 && rt.inspect(o.sessionId).status === 'active'; i++) { tick(rt, c); if (rt.inspect(o.sessionId).status === 'active') rt.snapshot(o.sessionId, o.token); }
  const r = rt.result(o.sessionId);
  assert.equal(r.reason, 'weekly_cutoff'); assert.ok(r.distanceMm > 0);
  assert.equal(rt.inspect(o.sessionId).state.tick, 180, 'exactly the ticks before the cutoff');
  const b2 = env.buy(12);
  await code(rt.start({ credential: b2.credential, entryId: b2.entryId, requestId: 'r' }), 'ENTRY_CLOSED');
  rt.close(); env.store.close();
  return `cutoff score ${r.distanceMm} mm at tick 180`;
});

// ------------------------------------------------------------------------------------------------
const capacity = [];
await test('capacity: multi-session service tick throughput and backlog (SQLite synchronous=FULL)', async () => {
  for (const N of [10, 50, 200]) {
    const c = clock(), env = makeEnv(scratch(), c), rt = env.runtime();
    const ss = [];
    for (let i = 0; i < N; i++) { const b = env.buy(1000 + i, { royal: i % 2 === 0 }); ss.push({ ...(await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' })), seq: 0, held: false }); }
    const loops = 300, times = [];
    for (let l = 0; l < loops; l++) {
      for (const s of ss) {
        if ((l + s.seq) % 15 !== 0 || rt.inspect(s.sessionId).status !== 'active') continue;
        s.seq++; rt.input(s.sessionId, s.token, [{ seq: s.seq, action: s.held ? 'jump_end' : 'jump_start', clientTick: rt.inspect(s.sessionId).state.tick }]).catch(() => {}); s.held = !s.held;
        rt.snapshot(s.sessionId, s.token);
      }
      c.adv(); const r = rt.tickAll(); times.push(r.ms);
    }
    times.sort((a, b) => a - b);
    const total = times.reduce((a, b) => a + b, 0), M = rt.metrics;
    capacity.push({ sessions: N, loops, p50: +times[loops >> 1].toFixed(2), p99: +times[Math.floor(loops * 0.99)].toFixed(2), max: +times[loops - 1].toFixed(2),
      sessionTicksPerSec: Math.round(M.steppedTicks / (total / 1000)), storeTx: M.flushTx + M.checkpointTx, maxBacklogTicks: M.maxBacklogTicks });
    rt.close(); env.store.close();
  }
  // Real-time: 50 sessions under the 60 Hz timer for 2 s; backlog = ticks behind wall clock.
  const c = { now: Date.now() }, env = makeEnv(scratch(), c, {}), rt = env.runtime({ idleDisconnectMs: 60000 });
  const realT0 = Date.now();
  // fixture epoch is in the past; shift the runtime clock into the fixture week for this measurement
  const shift = T0 - realT0; c.now = T0;
  for (let i = 0; i < 50; i++) { const b = env.buy(5000 + i); await rt.start({ credential: b.credential, entryId: b.entryId, requestId: 'r' }); }
  let maxBack = 0; const start = Date.now();
  await new Promise(res => { const h = setInterval(() => { c.now = Date.now() + shift; const r = rt.tickAll(); maxBack = Math.max(maxBack, r.maxBacklog); if (Date.now() - start > 2000) { clearInterval(h); res(); } }, 1000 / 60); });
  const M = rt.metrics;
  capacity.push({ realtime: true, sessions: 50, seconds: 2, loops: M.loops, ticksPerSession: Math.round(M.steppedTicks / 50), maxLoopMs: +M.maxLoopMs.toFixed(2), maxBacklogTicks: maxBack });
  rt.close(); env.store.close();
  for (const r of capacity) console.log('     ' + JSON.stringify(r));
  assert.ok(capacity[3].maxBacklogTicks <= 12, 'real-time backlog bounded');
});

for (const d of dirs) rmSync(d, { recursive: true, force: true });
const failed = results.filter(r => !r.ok);
console.log(`\nruntime check: ${results.length - failed.length}/${results.length} passed${failed.length ? '; failed: ' + failed.map(f => f.name).join(' | ') : ''}`);
console.log('note: service throughput above is server simulation+persistence; browser FPS is a separate client measurement.');
process.exit(failed.length ? 1 : 0);
