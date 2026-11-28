// PEPE RUN server-authoritative paid-run runtime (60 Hz) over game/engine.mjs and backend/store SessionStore.
// Trusted server module. See backend/runtime/README.md for the service interface, trust boundary and capacity.
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as E from '../../game/engine.mjs';
import { buildSeedEvidence, verifySeedEvidence, assertRedacted, sessionIdOf, epochWindow, keccakText, isHex, SEED_BLOCK_OFFSET, CHAIN_ID } from '../protocol/index.mjs';
import { canonicalJSON } from '../store/index.mjs';

export const RUNTIME_VERSION = 'peperun-runtime/1';
export const INIT_CHECKPOINT_KIND = 'peperun-runtime-init/1';
export const CLIENT_ACTIONS = Object.freeze(['jump_start', 'jump_end', 'duck_start', 'duck_end']);
export const DEFAULT_LIMITS = Object.freeze({
  maxCatchUpTicks: 12,        // ticks one loop iteration may simulate per session (bounded backlog work)
  checkpointEveryTicks: 30,   // durable checkpoint cadence (0.5 s) — also renews the store lease
  lateWindowTicks: 12,        // an input stamped up to 200 ms in the past is assigned to the next tick
  aheadWindowTicks: 6,        // an input may be scheduled at most 100 ms ahead
  maxEventsPerMessage: 16,
  maxMessageBytes: 2048,
  maxEventsPerSecond: 20,     // 10 presses + 10 releases per second
  idleDisconnectMs: 3000,     // no client message for this long => server-side disconnect notice
  maxRunTicks: 60 * 60 * 60 * 2, // 2 h hard cap
  maxImpossibleInputs: 8,     // beyond this, the run is terminated (fail closed) with its earned distance
  expirySweepMs: 1000,
  maxCheckpointsPerLoop: 8,   // bounded batching: oldest-acknowledged sessions first; the rest wait for the next loop
});

export class RuntimeError extends Error {
  constructor(code, message = code, detail) { super(message); this.name = 'RuntimeError'; this.code = code; this.detail = detail; }
}
const fail = (code, message, detail) => { throw new RuntimeError(code, message, detail); };
const BIT = { jump: E.BUTTON_JUMP, duck: E.BUTTON_DUCK };
const storeTickOf = (engineTick) => Math.max(0, engineTick - 1); // inputs with tick <= this are applied
const FENCE_CODES = new Set(['STALE_GENERATION', 'NOT_ACTIVE', 'LEASE_EXPIRED', 'REORGED']);
const uintStr = (v) => { let b; try { b = BigInt(v); } catch { fail('INVALID_ARGUMENT', 'entryId'); } if (b < 0n || b >= 2n ** 256n) fail('INVALID_ARGUMENT', 'entryId'); return b.toString(); };
const newAnomalies = () => ({ accepted: 0, rateLimited: 0, oversize: 0, malformed: 0, impossible: 0, late: 0, early: 0, lateAssigned: 0, rewound: 0, duplicates: 0, staleConnection: 0, minIntervalMs: null, periodicStreak: 0, maxPeriodicStreak: 0, lastIntervalMs: null });

/**
 * Adapters (all injected; none is implemented with invented values here):
 *  admission.authenticate(credential) -> Promise<{wallet}>   wallet session (SIWE) check; throws on failure
 *  admission.resolveEntry({wallet, entryId}) -> Promise<{entryKey, entryId, epoch, ledger, wallet, nonce, entryBlock, seedCommitment, seedSecret}>
 *      the finalized, indexed purchase of this wallet plus the private seed secret held by seed custody
 *  chain.finalizedBlock(blockNumber: bigint) -> Promise<null | {number, hash, finalized:true}>  trusted finalized-chain RPC
 *  verifierAuth.authenticate(credential) -> Promise<{verifierId}>  independent replay verifier identity
 */
export class PaidRuntime {
  #store; #db; #clock; #adm; #chain; #ver; #ledger; #limits; #sessions = new Map(); #lastSweep = 0;
  metrics = { loops: 0, steppedTicks: 0, maxBacklogTicks: 0, flushTx: 0, checkpointTx: 0, stalls: 0, lastLoopMs: 0, maxLoopMs: 0 };

  constructor({ store, runtimeDbPath, purchaseContract, admission, chain, verifierAuth, clock = Date.now, limits = {} }) {
    if (!store || !admission || !chain || !verifierAuth) fail('INVALID_ARGUMENT', 'store/admission/chain/verifierAuth required');
    if (!isHex(purchaseContract, 20)) fail('INVALID_ARGUMENT', 'purchaseContract');
    if (typeof runtimeDbPath !== 'string' || runtimeDbPath === ':memory:' || !runtimeDbPath) fail('DURABLE_PATH_REQUIRED');
    this.#store = store; this.#adm = admission; this.#chain = chain; this.#ver = verifierAuth; this.#clock = clock;
    this.#ledger = purchaseContract.toLowerCase();
    this.#limits = Object.freeze({ ...DEFAULT_LIMITS, ...limits });
    this.#db = new DatabaseSync(runtimeDbPath);
    this.#db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS seeds(entry_id TEXT PRIMARY KEY, evidence TEXT NOT NULL, evidence_hash TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS runs(entry_id TEXT PRIMARY KEY REFERENCES seeds(entry_id), session_id TEXT NOT NULL UNIQUE, entry_key TEXT NOT NULL UNIQUE,
        wallet TEXT NOT NULL, epoch TEXT NOT NULL, start_request TEXT NOT NULL, token TEXT NOT NULL, terminal INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL) STRICT;`);
  }
  get limits() { return this.#limits; }
  close() { this.#db.close(); }
  #now() { const t = this.#clock(); if (!Number.isSafeInteger(t)) fail('INTERNAL', 'clock'); return t; }
  #tx(fn) { this.#db.exec('BEGIN IMMEDIATE'); try { const r = fn(); this.#db.exec('COMMIT'); return r; } catch (e) { this.#db.exec('ROLLBACK'); throw e; } }

  // ------------------------------------------------------------------ start
  /** Authenticate, consume one finalized purchase + one durable seed derivation, claim the store session. */
  async start({ credential, entryId, requestId }) {
    if (typeof requestId !== 'string' || !requestId || requestId.length > 128) fail('INVALID_ARGUMENT', 'requestId');
    const { wallet: w } = await this.#adm.authenticate(credential).catch(() => fail('UNAUTHENTICATED'));
    if (!isHex(w, 20)) fail('UNAUTHENTICATED');
    const wallet = w.toLowerCase(), id = uintStr(entryId), sessionId = sessionIdOf(id);
    const prior = this.#db.prepare('SELECT * FROM runs WHERE entry_id=?').get(id);
    if (prior && (prior.start_request !== requestId || prior.wallet !== wallet)) fail('ENTRY_USED');
    const entry = await this.#adm.resolveEntry({ wallet, entryId: id });
    if (!entry || uintStr(entry.entryId) !== id || String(entry.wallet).toLowerCase() !== wallet) fail('NOT_ELIGIBLE', 'entry not owned by wallet');
    if (String(entry.ledger).toLowerCase() !== this.#ledger) fail('NOT_ELIGIBLE', 'wrong ledger');
    const now = this.#now(), win = epochWindow(Number(entry.epoch));
    if (now >= win.finalCheckpoint * 1000 || now < win.start * 1000) fail('ENTRY_CLOSED');
    const seedBlock = BigInt(entry.entryBlock) + BigInt(SEED_BLOCK_OFFSET);
    const blk = await this.#chain.finalizedBlock(seedBlock);
    if (!blk) fail('SEED_NOT_READY');
    if (blk.finalized !== true || BigInt(blk.number) !== seedBlock || !isHex(blk.hash, 32)) fail('SEED_NOT_READY', 'block not finalized');
    const evidence = buildSeedEvidence({ chainId: CHAIN_ID, ledger: this.#ledger, entryId: id, wallet, nonce: String(entry.nonce),
      entryBlock: String(entry.entryBlock), seedBlockNumber: seedBlock.toString(), seedBlockHash: blk.hash, seedCommitment: entry.seedCommitment,
      seedSecret: entry.seedSecret, finalized: true, finality: { tag: 'finalized', blockNumber: seedBlock.toString(), blockHash: blk.hash.toLowerCase() } });
    const evJson = canonicalJSON({ ...evidence }), evHash = keccakText(evJson);
    // Seed preimage + derivation persisted before play; entry bound to exactly one start request (no reroll/reuse).
    const run = this.#tx(() => {
      const s = this.#db.prepare('SELECT * FROM seeds WHERE entry_id=?').get(id);
      if (s && s.evidence !== evJson) fail('SEED_RESELECTION');
      if (!s) this.#db.prepare('INSERT INTO seeds VALUES (?,?,?,?)').run(id, evJson, evHash, now);
      const r = this.#db.prepare('SELECT * FROM runs WHERE entry_id=?').get(id);
      if (r) { if (r.start_request !== requestId || r.wallet !== wallet) fail('ENTRY_USED'); return r; }
      this.#db.prepare('INSERT INTO runs(entry_id,session_id,entry_key,wallet,epoch,start_request,token,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, sessionId, entry.entryKey, wallet, String(entry.epoch), requestId, randomUUID(), now);
      return this.#db.prepare('SELECT * FROM runs WHERE entry_id=?').get(id);
    });
    const init = { kind: INIT_CHECKPOINT_KIND, rulesVersion: E.RULES_VERSION, seedCommitment: evidence.seedCommitment, seedEvidenceHash: evHash };
    const sess = this.#store.claim({ entryKey: run.entry_key, sessionId, wallet, epoch: run.epoch, seedCommitment: evidence.seedCommitment, rulesVersion: E.RULES_VERSION, initialCheckpoint: init });
    let s = this.#sessions.get(sessionId);
    if (!s) {
      if (sess.state !== 'active' || sess.generation !== 1 || sess.ack_tick !== 0 || sess.last_seq !== 0) fail('SESSION_NOT_LIVE', 'run already progressed; use reconnect');
      s = this.#build(run, sess, evidence, evHash, now, run.token);
    }
    if (s.status !== 'active') fail('SESSION_NOT_LIVE');
    return this.#opened(s);
  }

  #build(run, sess, evidence, evHash, now, token) {
    const cp = sess.checkpoint;
    let state, held = 0, anomalies = newAnomalies();
    if (cp.kind === INIT_CHECKPOINT_KIND) {
      if (cp.seedEvidenceHash !== evHash) fail('SEED_MISMATCH');
      state = E.createRun(evidence.seed, sess.royal);
    } else {
      if (cp.seedEvidenceHash !== evHash) fail('SEED_MISMATCH');
      state = E.deserializeState(JSON.stringify(cp.engine));
      held = cp.held; anomalies = { ...newAnomalies(), ...cp.anomalies };
    }
    if (state.seed !== evidence.seed || state.royal !== sess.royal) fail('SEED_MISMATCH');
    const s = {
      id: sess.id, entryId: run.entry_id, wallet: run.wallet, epoch: run.epoch, royal: sess.royal, generation: sess.generation, token,
      seedCommitment: evidence.seedCommitment, seedBlockHash: evidence.seedBlockHash, evHash,
      state, held, assignedHeld: held, starts: { 1: -1, 2: -1 }, lastSeq: sess.last_seq, lastInputTick: sess.last_input_tick,
      appliedSeq: sess.ack_seq, ackTick: sess.ack_tick, pending: [], queued: [], log: new Map(),
      anchorMs: now, anchorTick: state.tick, lastSeenMs: now, rate: [], lastEventMs: null, anomalies,
      cutoffMs: epochWindow(Number(run.epoch)).finalCheckpoint * 1000, status: sess.state === 'active' ? 'active' : sess.state, failClosed: false, terminal: null,
    };
    return s;
  }
  #opened(s) {
    this.#sessions.set(s.id, s);
    return { sessionId: s.id, token: s.token, generation: s.generation, royal: s.royal, epoch: s.epoch, tickRate: E.TICK_RATE,
      cutoffAtMs: s.cutoffMs, limits: this.#limits, snapshot: this.#snap(s) };
  }
  #live(sessionId, token) {
    const s = this.#sessions.get(sessionId);
    if (!s) fail('NOT_FOUND');
    if (s.token !== token) { s.anomalies.staleConnection++; fail('STALE_GENERATION', 'stale or foreign connection'); }
    if (s.status !== 'active') fail('SESSION_NOT_LIVE', s.status);
    return s;
  }

  // ------------------------------------------------------------------ input
  /**
   * Controls only: [{seq, action, clientTick}] (or the raw JSON string). The server assigns the tick:
   * max(clientTick, nextTick, lastInputTick), accepting clientTick in [nextTick-late, nextTick+ahead].
   * Resolves after the inputs are durably committed: [{seq, tick, duplicate?}].
   */
  input(sessionId, token, message) {
    const s = this.#live(sessionId, token), L = this.#limits, A = s.anomalies, now = this.#now();
    s.lastSeenMs = now;
    let events = message;
    if (typeof message === 'string') {
      if (Buffer.byteLength(message) > L.maxMessageBytes) { A.oversize++; fail('PAYLOAD_TOO_LARGE'); }
      try { events = JSON.parse(message); } catch { A.malformed++; fail('INVALID_ARGUMENT', 'json'); }
    } else if (Buffer.byteLength(JSON.stringify(message ?? null)) > L.maxMessageBytes) { A.oversize++; fail('PAYLOAD_TOO_LARGE'); }
    if (!Array.isArray(events) || !events.length) { A.malformed++; fail('INVALID_ARGUMENT', 'events'); }
    if (events.length > L.maxEventsPerMessage) { A.oversize++; fail('PAYLOAD_TOO_LARGE'); }
    const S = s.state.tick;
    let seq = s.lastSeq, tick = s.lastInputTick, held = s.assignedHeld; const starts = { ...s.starts };
    const out = [], fresh = [];
    const windowed = s.rate.filter(t => now - t < 1000);
    for (const ev of events) {
      if (!ev || typeof ev !== 'object' || !Number.isSafeInteger(ev.seq) || ev.seq < 1 || !Number.isSafeInteger(ev.clientTick) || ev.clientTick < 0 || !CLIENT_ACTIONS.includes(ev.action)) { A.malformed++; fail('INVALID_ARGUMENT', 'event'); }
      if (ev.seq <= seq) {
        const prev = s.log.get(ev.seq) ?? s.pending.find(p => p.seq === ev.seq) ?? fresh.find(p => p.seq === ev.seq);
        if (prev && prev.action === ev.action) { A.duplicates++; out.push(prev.promise ?? Promise.resolve({ seq: ev.seq, tick: prev.tick, duplicate: true })); continue; }
        A.rewound++; fail('INPUT_CONFLICT', `seq ${ev.seq}`);
      }
      if (ev.seq !== seq + 1) fail('INPUT_ORDER', `expected seq ${seq + 1}`);
      if (ev.clientTick > S + L.aheadWindowTicks) { A.early++; fail('INPUT_TOO_EARLY'); }
      if (ev.clientTick < S - L.lateWindowTicks) { A.late++; fail('INPUT_LATE'); }
      let t = Math.max(ev.clientTick, S, tick, 1);
      const [kind, edge] = ev.action.split('_'), bit = BIT[kind];
      if (edge === 'start') { if (held & bit) { this.#impossible(s); fail('INPUT_STATE', `${kind} already held`); } held |= bit; starts[bit] = t; }
      else { if (!(held & bit)) { this.#impossible(s); fail('INPUT_STATE', `${kind} not held`); } if (starts[bit] === t) t += 1; held &= ~bit; }
      if (t > L.maxRunTicks) fail('DEADLINE_PASSED');
      if (windowed.length + fresh.length + 1 > L.maxEventsPerSecond) { A.rateLimited++; fail('RATE_LIMITED'); }
      fresh.push({ seq: ev.seq, tick: t, action: ev.action, late: ev.clientTick < S }); seq = ev.seq; tick = t;
    }
    // Commit assignment atomically (whole message or nothing).
    s.lastSeq = seq; s.lastInputTick = tick; s.assignedHeld = held; s.starts = starts;
    for (const f of fresh) {
      if (f.late) A.lateAssigned++;
      A.accepted++; s.rate.push(now);
      if (s.lastEventMs !== null) {
        const d = now - s.lastEventMs;
        A.minIntervalMs = A.minIntervalMs === null ? d : Math.min(A.minIntervalMs, d);
        A.periodicStreak = d > 0 && d === A.lastIntervalMs ? A.periodicStreak + 1 : 0;
        A.maxPeriodicStreak = Math.max(A.maxPeriodicStreak, A.periodicStreak); A.lastIntervalMs = d;
      }
      s.lastEventMs = now;
      const entry = { seq: f.seq, tick: f.tick, action: f.action };
      entry.promise = new Promise((res, rej) => { entry.resolve = res; entry.reject = rej; });
      s.pending.push(entry); out.push(entry.promise);
    }
    s.rate = s.rate.filter(t => now - t < 1000);
    return Promise.all(out);
  }
  #impossible(s) { s.anomalies.impossible++; if (s.anomalies.impossible > this.#limits.maxImpossibleInputs) s.failClosed = true; }

  // ------------------------------------------------------------------ loop
  /** One scheduler iteration: flush inputs (one store transaction per session with input), simulate due ticks, checkpoint/finish. */
  tickAll() {
    const t0 = performance.now(), now = this.#now();
    let stepped = 0, maxBacklog = 0; const due = [];
    for (const s of this.#sessions.values()) {
      if (s.status !== 'active') continue;
      try {
        if (!this.#flush(s)) continue;
        if (s.failClosed) { this.#finalize(s, 'input_violation'); continue; }
        // Wall-clock driven: the client cannot slow, pause or speed up the run.
        const target = s.anchorTick + Math.floor((Math.min(now, s.cutoffMs) - s.anchorMs) * E.TICK_RATE / 1000);
        let n = 0;
        while (s.state.alive && s.state.tick < target && n < this.#limits.maxCatchUpTicks && s.state.tick < this.#limits.maxRunTicks) {
          if (s.pending.length && s.pending[0].tick <= s.state.tick) { this.metrics.stalls++; break; }
          const T = s.state.tick;
          while (s.queued.length && s.queued[0].tick <= T) {
            const q = s.queued.shift(); const [kind, edge] = q.action.split('_');
            s.held = edge === 'start' ? s.held | BIT[kind] : s.held & ~BIT[kind]; s.appliedSeq = q.seq;
          }
          s.state = E.stepRun(s.state, s.held); n++;
        }
        stepped += n;
        maxBacklog = Math.max(maxBacklog, target - s.state.tick);
        if (!s.state.alive) this.#finalize(s, 'death');
        else if (now >= s.cutoffMs) this.#finalize(s, 'weekly_cutoff');
        else if (s.state.tick >= this.#limits.maxRunTicks) this.#finalize(s, 'max_duration');
        else if (now - s.lastSeenMs > this.#limits.idleDisconnectMs) this.#disconnect(s, 'idle');
        else if (storeTickOf(s.state.tick) - s.ackTick >= this.#limits.checkpointEveryTicks) due.push(s);
      } catch (e) { this.#fault(s, e); }
    }
    // Checkpoints renew the lease (5 s) and bound crash rewind; spread them so SQLite fsyncs never stall the loop.
    due.sort((a, b) => a.ackTick - b.ackTick);
    for (const s of due.slice(0, this.#limits.maxCheckpointsPerLoop)) { try { this.#checkpoint(s); } catch (e) { this.#fault(s, e); } }
    if (now - this.#lastSweep >= this.#limits.expirySweepMs) { this.#lastSweep = now; this.sweep(); }
    const ms = performance.now() - t0, M = this.metrics;
    M.loops++; M.steppedTicks += stepped; M.maxBacklogTicks = Math.max(M.maxBacklogTicks, maxBacklog); M.lastLoopMs = ms; M.maxLoopMs = Math.max(M.maxLoopMs, ms);
    return { stepped, maxBacklog, ms };
  }
  /** Production scheduler: 60 Hz timer. Returns stop(). */
  run(intervalMs = 1000 / E.TICK_RATE) { const h = setInterval(() => this.tickAll(), intervalMs); return () => clearInterval(h); }
  #fault(s, e) {
    if (FENCE_CODES.has(e?.code)) { // another writer/generation owns the run, or the purchase was reorged: stop here.
      s.status = 'fenced'; for (const p of s.pending) p.reject(new RuntimeError('STALE_GENERATION')); s.pending = []; return;
    }
    s.faults = (s.faults ?? 0) + 1; s.lastFault = String(e?.code ?? e?.message);
  }
  #flush(s) {
    if (!s.pending.length) return true;
    const batch = s.pending.slice(0, 256);
    try { this.#store.appendInputs(s.id, s.generation, batch.map(({ seq, tick, action }) => ({ seq, tick, action }))); }
    catch (e) { if (FENCE_CODES.has(e?.code)) throw e; this.metrics.stalls++; s.lastFault = String(e?.code ?? e?.message); return false; }
    this.metrics.flushTx++;
    s.pending.splice(0, batch.length);
    for (const b of batch) { s.queued.push(b); s.log.set(b.seq, { seq: b.seq, tick: b.tick, action: b.action }); b.resolve({ seq: b.seq, tick: b.tick }); }
    return s.pending.length === 0 || this.#flush(s);
  }
  #cpPayload(s) {
    const A = { ...s.anomalies }; delete A.lastIntervalMs;
    return { kind: RUNTIME_VERSION, engine: s.state, held: s.held, appliedSeq: s.appliedSeq, seedEvidenceHash: s.evHash, anomalies: A };
  }
  #checkpoint(s, force = false) {
    const T = storeTickOf(s.state.tick);
    if (T <= s.ackTick && !force) return;
    if (T === s.ackTick) return; // nothing new to persist at this tick
    this.#store.checkpoint(s.id, `ck:${s.generation}:${T}`, { generation: s.generation, tick: T, seq: s.appliedSeq, checkpoint: this.#cpPayload(s) });
    s.ackTick = T; this.metrics.checkpointTx++;
  }
  #finalize(s, reason) {
    if (!this.#flush(s)) return; // retried next loop; no ACK/terminal before commit
    const st = s.state;
    const T = Math.max(storeTickOf(st.tick), s.lastInputTick, s.ackTick + 1);
    this.#store.checkpoint(s.id, `ck:${s.generation}:${T}:final`, { generation: s.generation, tick: T, seq: s.lastSeq, checkpoint: { ...this.#cpPayload(s), final: true } });
    const score = E.scoreOf(st);
    const evidence = { runtime: RUNTIME_VERSION, rulesVersion: st.rulesVersion, finalTick: st.tick, appliedSeq: s.appliedSeq, unappliedAfterTerminal: s.queued.length,
      stateHash: E.hashState(st), royal: st.royal, royalUsed: st.savedAtTick >= 0, livesLeft: st.livesLeft, deathTick: st.deathTick, killedBy: st.killedBy,
      seedEvidenceHash: s.evHash, anomalies: this.#cpPayload(s).anomalies };
    const fin = this.#store.finish(s.id, `fin:${s.generation}`, { generation: s.generation, distanceMm: st.distanceMm, reason, evidence });
    s.status = 'finished'; s.terminal = { state: 'finished', reason, distanceMm: st.distanceMm, distanceM: score.distanceM, royalUsed: st.savedAtTick >= 0, replayDigest: fin.replay_digest };
    this.#db.prepare('UPDATE runs SET terminal=1 WHERE session_id=?').run(s.id);
  }
  #disconnect(s, why) {
    this.#flush(s);
    this.#checkpoint(s);
    const r = this.#store.disconnect(s.id, `dc:${s.generation}`, { generation: s.generation });
    s.status = r.state; s.disconnectReason = why;
    if (r.state === 'expired') this.#expired(s, r);
    for (const p of s.pending) p.reject(new RuntimeError('SESSION_NOT_LIVE')); s.pending = [];
    return r;
  }
  #expired(s, sess) {
    // Earned score is the last acknowledged checkpoint; never extended by heuristics or by the client.
    const cp = sess.checkpoint, d = cp.kind === INIT_CHECKPOINT_KIND ? 0 : cp.engine.distanceMm;
    s.status = sess.state;
    s.terminal = { state: sess.state, reason: sess.terminal?.reason, distanceMm: d, distanceM: Math.floor(d / 1000), royalUsed: cp.engine ? cp.engine.savedAtTick >= 0 : false, replayDigest: sess.replay_digest };
    this.#db.prepare('UPDATE runs SET terminal=1 WHERE session_id=?').run(s.id);
  }
  /** Materialize lease losses / grace expiries (store.expireDue) and reflect them in memory. */
  sweep() {
    for (const sess of this.#store.expireDue()) {
      const s = this.#sessions.get(sess.id); if (!s) continue;
      if (sess.state === 'disconnected') s.status = 'disconnected';
      else if (sess.state !== 'active') this.#expired(s, sess);
    }
  }

  // ------------------------------------------------------------------ client operations
  /** Redacted live view. Never contains seed, secret, RNG state, spawn cursor or off-screen obstacles. */
  snapshot(sessionId, token) { const s = this.#live(sessionId, token); s.lastSeenMs = this.#now(); return this.#snap(s); }
  #snap(s) {
    const st = s.state;
    const snap = { sessionId: s.id, seedCommitment: s.seedCommitment, seedBlockHash: s.seedBlockHash, generation: s.generation, status: s.status,
      tick: st.tick, distanceMm: st.distanceMm, distanceM: Math.floor(st.distanceMm / 1000), speedMmPerSec: st.speedMmPerSec, heightPx: st.heightPx,
      ducking: st.ducking, alive: st.alive, royal: st.royal, livesLeft: st.livesLeft, royalUsed: st.savedAtTick >= 0, held: s.held,
      lastSeq: s.lastSeq, cutoffAtMs: s.cutoffMs,
      obstacles: st.obstacles.filter(o => o.xMm < E.VIEW_AHEAD_MM).map(o => ({ id: o.id, kind: o.kind, xMm: o.xMm, xPx: o.xPx, widthPx: o.widthPx, bottomPx: o.bottomPx, heightPx: o.heightPx })) };
    assertRedacted(snap);
    return snap;
  }
  /** Client transport closed. Opens the store's single bounded grace window (second disconnect ends the run). */
  disconnect(sessionId, token) { const s = this.#live(sessionId, token); const r = this.#disconnect(s, 'client'); return { status: s.status, graceDeadlineMs: r.grace_deadline ?? null, result: s.terminal }; }
  /** Wallet re-authentication; resumes the same run once, with a new connection token and fencing generation. */
  async reconnect({ sessionId, credential, requestId }) {
    const { wallet: w } = await this.#adm.authenticate(credential).catch(() => fail('UNAUTHENTICATED'));
    const run = this.#db.prepare('SELECT * FROM runs WHERE session_id=?').get(sessionId);
    if (!run) fail('NOT_FOUND');
    if (String(w).toLowerCase() !== run.wallet) fail('UNAUTHENTICATED', 'wallet mismatch');
    let s = this.#sessions.get(sessionId);
    if (!s) s = this.#load(run);
    if (s.status === 'active') fail('SESSION_NOT_LIVE', 'still connected; disconnect first');
    if (s.terminal) return { status: s.status, result: s.terminal };
    const r = this.#store.reconnect(sessionId, `rc:${s.generation}`, { wallet: run.wallet, generation: s.generation });
    if (r.state !== 'active') { this.#expired(s, r); return { status: s.status, result: s.terminal }; }
    const now = this.#now();
    s.generation = r.generation; s.token = randomUUID(); s.status = 'active'; s.anchorMs = now; s.anchorTick = s.state.tick; s.lastSeenMs = now; s.rate = [];
    return this.#opened(s);
  }
  /** Client asks to end: the run ends now with its earned distance (equivalent to death). */
  finish(sessionId, token) { const s = this.#live(sessionId, token); this.#finalize(s, 'forfeit'); if (!s.terminal) fail('INTERNAL', 'finish not committed; retry'); return s.terminal; }
  result(sessionId) {
    const s = this.#sessions.get(sessionId);
    if (s?.terminal) return s.terminal;
    const sess = this.#store.getSession(sessionId);
    if (['active', 'disconnected'].includes(sess.state)) return { state: sess.state };
    if (sess.state === 'finished') return { state: 'finished', reason: sess.terminal.reason, distanceMm: sess.terminal.distanceMm, distanceM: Math.floor(sess.terminal.distanceMm / 1000), replayDigest: sess.replay_digest };
    const cp = sess.checkpoint, d = cp.engine ? cp.engine.distanceMm : 0;
    return { state: sess.state, reason: sess.terminal?.reason, distanceMm: d, distanceM: Math.floor(d / 1000), replayDigest: sess.replay_digest };
  }
  /** Seed preimage/derivation + replay evidence, only to the authenticated independent verifier and only once terminal. */
  async revealForVerifier(sessionId, credential) {
    const v = await this.#ver.authenticate(credential).catch(() => fail('UNAUTHENTICATED'));
    if (!v?.verifierId) fail('UNAUTHENTICATED');
    const sess = this.#store.getSession(sessionId);
    if (['active', 'disconnected'].includes(sess.state)) fail('SESSION_NOT_LIVE', 'not terminal');
    const run = this.#db.prepare('SELECT * FROM runs WHERE session_id=?').get(sessionId);
    const seed = this.#db.prepare('SELECT * FROM seeds WHERE entry_id=?').get(run.entry_id);
    const seedEvidence = JSON.parse(seed.evidence);
    verifySeedEvidence(seedEvidence);
    return { verifierId: v.verifierId, seedEvidence, seedEvidenceHash: seed.evidence_hash, evidence: this.#store.exportEvidence(sessionId) };
  }

  // ------------------------------------------------------------------ recovery
  #load(run) {
    const seed = this.#db.prepare('SELECT * FROM seeds WHERE entry_id=?').get(run.entry_id);
    const evidence = JSON.parse(seed.evidence);
    verifySeedEvidence(evidence);
    const ex = this.#store.exportEvidence(run.session_id), sess = ex.session;
    const s = this.#build(run, sess, evidence, seed.evidence_hash, this.#now(), run.token);
    for (const i of ex.inputs) {
      s.log.set(i.seq, i);
      if (i.seq > sess.ack_seq) s.queued.push({ ...i });
    }
    let held = s.held;
    for (const q of s.queued) { const [k, e] = q.action.split('_'); held = e === 'start' ? held | BIT[k] : held & ~BIT[k]; if (e === 'start') s.starts[BIT[k]] = q.tick; }
    s.assignedHeld = held;
    if (['finished', 'expired', 'invalidated'].includes(sess.state)) this.#expired(s, sess);
    this.#sessions.set(s.id, s);
    return s;
  }
  /**
   * Startup: rebuild every non-terminal run from its last acknowledged checkpoint plus persisted pending inputs,
   * then close the crashed connection (disconnect anchored at the persisted lease deadline by the store).
   */
  recover() {
    const out = [];
    for (const run of this.#db.prepare('SELECT * FROM runs WHERE terminal=0').all()) {
      const s = this.#load(run);
      if (s.status === 'active') {
        s.token = null; // every pre-crash connection is fenced
        const r = this.#store.disconnect(s.id, `dc:${s.generation}`, { generation: s.generation });
        s.status = r.state; if (r.state === 'expired') this.#expired(s, r);
      }
      out.push({ sessionId: s.id, status: s.status, tick: s.state.tick, distanceMm: s.state.distanceMm, livesLeft: s.state.livesLeft, pendingInputs: s.queued.length });
    }
    this.sweep();
    return out;
  }
  /** Trusted operator/test view (contains private state). Never expose to clients. */
  inspect(sessionId) { const s = this.#sessions.get(sessionId); return s && { state: s.state, held: s.held, generation: s.generation, status: s.status, anomalies: { ...s.anomalies }, queued: s.queued.length, pending: s.pending.length, ackTick: s.ackTick }; }
}
