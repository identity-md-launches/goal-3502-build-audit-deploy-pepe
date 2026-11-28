# Paid-run runtime (`backend/runtime`)

Server-authoritative 60 Hz runtime for paid PEPE RUN entries. It runs the real `game/engine.mjs`
(`peperun-physics/1`), persists through `backend/store` `SessionStore` (schema v2) and derives seeds with
`backend/protocol` (`PEPE_RUN_SEED_DERIVE_V1`). No third-party dependencies; Node ≥ 22.13 (`node:sqlite`).

Check: `node backend/runtime/check.mjs` (offline; temp DBs under `test/scratch/`).

## Interface (`index.mjs`)

```js
import { PaidRuntime, RuntimeError, DEFAULT_LIMITS, CLIENT_ACTIONS } from './backend/runtime/index.mjs';
const rt = new PaidRuntime({ store /* SessionStore */, runtimeDbPath /* private seed-custody SQLite */, purchaseContract /* deployed ledger */,
  admission, chain, verifierAuth, clock = Date.now, limits = {} });
```

Adapters (provided by other targets; tests use fixtures in `test/fixtures.mjs`):

| adapter | method | contract |
|---|---|---|
| `admission` | `authenticate(credential) → {wallet}` | wallet session (SIWE, docs/protocol.md §3); throws on failure |
| `admission` | `resolveEntry({wallet, entryId}) → {entryKey, entryId, epoch, ledger, wallet, nonce, entryBlock, seedCommitment, seedSecret}` | finalized indexed purchase + private secret from seed custody |
| `chain` | `finalizedBlock(n: bigint) → null \| {number, hash, finalized:true}` | trusted finalized-chain RPC; `null` until final |
| `verifierAuth` | `authenticate(credential) → {verifierId}` | independent replay verifier identity |

Service operations (map onto protocol `sessionOpen`/`inputBatch`/…; errors are `RuntimeError.code`):

| op | signature | result |
|---|---|---|
| start | `await rt.start({credential, entryId, requestId})` | `{sessionId, token, generation, royal, epoch, tickRate, cutoffAtMs, limits, snapshot}`. Idempotent for the same `requestId`; any other request for the entry → `ENTRY_USED`. `SEED_NOT_READY`, `SEED_RESELECTION`, `ENTRY_CLOSED`, `NOT_ELIGIBLE`, `UNAUTHENTICATED`. |
| input | `await rt.input(sessionId, token, events \| jsonString)` with `events=[{seq, action, clientTick}]`, `action ∈ jump_start, jump_end, duck_start, duck_end` | resolves after commit to `[{seq, tick, duplicate?}]`. Errors: `INPUT_LATE`, `INPUT_TOO_EARLY`, `INPUT_ORDER`, `INPUT_CONFLICT`, `INPUT_STATE`, `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `STALE_GENERATION`, `SESSION_NOT_LIVE`. |
| snapshot | `rt.snapshot(sessionId, token)` | redacted render state (`assertRedacted`); only on-screen obstacles, no seed/secret/mix/RNG/spawn cursor/gaps. Counts as a heartbeat. |
| disconnect | `rt.disconnect(sessionId, token)` | `{status:'disconnected', graceDeadlineMs}` or, on the second disconnect, `{status:'expired', result}` |
| reconnect | `await rt.reconnect({sessionId, credential})` | same as start with new `token`/`generation`, or `{status:'expired', result}` after the deadline |
| finish | `rt.finish(sessionId, token)` | forfeit now with the earned distance (`reason:'forfeit'`) |
| result | `rt.result(sessionId)` | `{state, reason, distanceMm, distanceM, royalUsed, replayDigest}` |
| verifier | `await rt.revealForVerifier(sessionId, verifierCredential)` | seed preimage/derivation + `exportEvidence`, only to the verifier and only once terminal |
| loop | `rt.tickAll()` / `const stop = rt.run()` | one scheduler iteration / 60 Hz timer |
| restart | `rt.recover()` | rebuild every non-terminal run, fence pre-crash connections, open the store grace window |

## Rules enforced

* **Entry/seed:** wallet authenticated by the admission adapter; seed from the finalized hash of `entryBlock+2` only; full derivation evidence (incl. secret) persisted in the runtime DB *before* the store claim; one seed row and one run row per `entryId` (unique keys across processes) — no reroll, no reuse.
  The store claim's initial checkpoint binds `keccak256(canonicalJSON(seedEvidence))`, never the seed.
* **Ticks:** wall-clock driven (`anchorTick + elapsed·60`), at most 12 catch-up ticks per loop; the client cannot pause or slow the simulation. An event at server tick *t* changes the held mask for engine tick *t* (`eventsToMasks` semantics). Assigned tick = `max(clientTick, nextTick, lastInputTick)`; `clientTick` must lie in `[nextTick−12, nextTick+6]`. Sequence numbers are contiguous; exact duplicates return the original assignment (lost ACK); a rewound seq with different content is `INPUT_CONFLICT`. A release on its press tick moves one tick later (variable jump height preserved, no zero-length holds).
* **Limits:** ≤16 events and ≤2048 bytes per message, ≤20 events per second, 2 h max run, 3 s without any client message ⇒ server-side disconnect.
* **Persistence before ACK:** inputs are flushed with one `appendInputs` per session per loop *before* the tick that uses them; the simulation never steps past an unpersisted input. Checkpoints (engine state, held mask, applied seq, anomaly counters) every 30 ticks, at most 8 per loop (oldest first).
* **Crash:** `recover()` restores the last checkpoint plus every persisted-but-unapplied input; seed is re-verified against the stored evidence; Royal life comes from the checkpointed engine state. Unacknowledged inputs are lost (never ACKed). The store's lease/generation fences other writers.
* **Disconnect:** simulation pauses only inside the store's single bounded grace window (default 15 s); a second disconnect or a missed deadline expires the run with the last acknowledged checkpoint distance.
* **Weekly cutoff:** live runs finish with `reason:'weekly_cutoff'` at `finalCheckpoint` (Sunday 19:55 UTC), with exactly the ticks simulated before it; new starts after it fail `ENTRY_CLOSED`.
* **Anomalies:** objective counters (rate, oversize, malformed, impossible, late, early, lateAssigned, rewound, duplicates, stale connection, min interval, periodic streak) are persisted in checkpoints and finish evidence. They never change the score; more than 8 impossible inputs end the run (`input_violation`) with its earned distance.

## Capacity (measured by check.mjs on the build machine; SQLite WAL + `synchronous=FULL`)

Service throughput is server simulation + persistence and is unrelated to browser FPS (measured client-side, `web/js/perf.mjs`).
Typical run: 10 sessions p99 loop ≈ 15 ms; 50 sessions p99 ≈ 65 ms; 200 sessions p99 ≈ 250 ms, p50 ≈ 10 ms
(≈ 7–8 k session-ticks/s of pure-loop throughput). Real-time 60 Hz timer, 50 sessions for 2 s: max backlog 1–6 ticks.
The spikes are fsyncs: every session that sent input in the loop costs one durable transaction. Recommended
capacity of one process with this design: **≤ 50 concurrent paid runs**; beyond that move the store onto a
dedicated worker thread/process (the API is already ACK-after-commit) or add a cross-session group-commit API to the store.

## Not release-ready yet

Real admission/SIWE adapter, seed custody encryption, trusted finalized RPC (multi-provider), verifier adapter and
its signature flow, network transport (WebSocket) with per-IP limits, policy on whether `expired` runs are
leaderboard-eligible (the store's `isEligible` only admits `finished`), production durable volume/backups, load tests on target hardware.
