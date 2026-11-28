# Durable paid runner store

Entry point: `backend/store/index.mjs` (ES modules, Node 22.13+ `node:sqlite`, no external dependencies). This is a synchronous, trusted-server persistence library, not a public HTTP API or physics/chain/signature verifier. Run SQLite work on a dedicated service worker if synchronous disk writes would block the game loop. Batch input persistence and checkpoint at a chosen cadence; acknowledge clients only after a successful commit. No throughput or 60 FPS claim is made by this storage module.

```js
import { SessionStore, purchaseKey } from './backend/store/index.mjs';

// Supply the actual deployed purchase-emitting game contract, NOT the IMD token.
const store = new SessionStore(databasePath, {
  purchaseContract: deployedGameContract,
  graceMs: 15_000,
  leaseMs: 5_000,
});
// Verified receipt/event decoded by the chain indexer:
store.registerPurchase(verifiedPurchase);
const session = store.claim({
  entryKey: purchaseKey(verifiedPurchase),
  sessionId: serverGeneratedId,
  wallet: authenticatedWallet,
  epoch: verifiedPurchase.epoch,
  seedCommitment: serverSeedCommitment,
  rulesVersion: immutableRulesVersion,
  initialCheckpoint: initialAuthoritativeState,
});
// generation initially 1; reconnect returns a new fencing generation.
store.appendInputs(session.id, session.generation, [
  { seq: 1, tick: 1, action: 'jump' },
]);
store.checkpoint(session.id, requestId, {
  generation: session.generation, tick: 1, seq: 1,
  checkpoint: authoritativeStateAfterTick1,
});
store.close();
```

All example variables above are provided by the calling service. No contract address, verifier identity, seed, or deployment configuration is invented. Only test fixtures contain synthetic identifiers.

## Storage and migrations

`migrations/001.sql` creates STRICT tables with unique purchase and session constraints, foreign keys, input sequence keys, idempotency receipts, attestations, audit events and dispute holds. Construction migrates under `BEGIN IMMEDIATE` using `PRAGMA user_version`; newer schemas are rejected. Do not alter a deployed migration; add the next migration and upgrade code. A persisted policy binds the database to the purchase contract, lease and grace settings. All openers must use that policy; changes require an explicitly reviewed migration.

Writes and snapshot exports use `BEGIN IMMEDIATE`, with a 5-second SQLite busy timeout. Writers serialize across connections/processes. WAL plus `synchronous=FULL` provides durable commits subject to the filesystem/storage honoring synchronization. No in-memory database is accepted. Use one persistent local filesystem volume; do not run separate replicas with separate SQLite files or put WAL on an unsupported network filesystem. Deployment must provide directory permissions, durable volume, disk monitoring and backups. Back up via a SQLite-aware snapshot or quiesce **all** writers and checkpoint WAL; copying just the main file while live is unsafe. Never delete WAL or SHM as a recovery technique.

## Data and API contract

Methods return plain data (snake_case database fields for session/purchase records); `royal` and `reconnect_used` on session views are booleans and `checkpoint`/`terminal` are decoded JSON. `StoreError.code` identifies application failures. SQLite I/O, busy and constraint errors propagate; callers must distinguish infrastructure failures, not translate them into a game death. Retry a busy/ambiguous commit with the same stable operation identifiers and payload. Return no success ACK before commit.

Addresses and 32-byte hashes are hex strings, normalized to lowercase. Epochs are canonical unsigned decimal **strings** (up to 78 digits), so no uint256 precision is lost. Tick, input sequence, block number, log index, timestamps and millimeter distances are nonnegative safe JS integers. Sequences start at 1; initial acknowledged tick/sequence are 0. JSON contains only null, booleans, strings, safe integer numbers, arrays and plain objects. Ordinary payload envelopes are at most 64 KiB and depth 32. Use integer/fixed-point physics states. IDs and rule versions are nonempty strings of at most 256 characters. The service must additionally enforce its own duration, input rate and size limits.

- `new SessionStore(path, {purchaseContract, graceMs=15000, leaseMs=5000, clock=Date.now})`: migrates/opens the paid database. Grace is 1–120000 ms; lease is 1–60000 ms. The clock injection exists for deterministic tests; production must use trusted server time. Committed time is clamped to the persisted high-water mark so an earlier process clock cannot rewind it. This is not a defense against a globally compromised clock.
- `purchaseKey({chainId, txHash, logIndex})`: returns `1:<normalized transaction hash>:<log index>`. Only chain 1 is accepted. Block hash is **not** in the unique key: re-mining the same event must not mint a second playable entry.
- `registerPurchase({chainId, contract, txHash, logIndex, blockHash, blockNumber, wallet, epoch, royal, royalEvidence, finality})`: persist a verified finalized purchase. `royal` is a boolean. `royalEvidence` is required JSON describing the authoritative epoch-specific snapshot. `finality` must be `{tag:'finalized', blockHash, blockNumber}` for the canonical finalized checkpoint at/after the receipt block. Identical redelivery returns the original record; newer finalized checkpoints do not replace original evidence. Different immutable purchase fields fail `PURCHASE_CONFLICT`. An orphaned entry fails `REORGED` permanently.
- `claim({entryKey, sessionId, wallet, epoch, seedCommitment, rulesVersion, initialCheckpoint})`: atomically consume one entry for one session. Session ID must be server-generated and stable across retries. The wallet/epoch must match the purchase; Royal is copied from it. Identical retries return the **current** run without resetting progress or lease. Another ID for that entry fails `ENTRY_USED`; changed claim parameters fail `CLAIM_CONFLICT`. Seed commitment is an opaque 32-byte commitment; pin its algorithm in the rules version and durably retain the seed/preimage in an appropriate service store or checkpoint before claiming.
- `appendInputs(id, generation, inputs)`: atomically persist 1–256 `{seq,tick,action}` items. Actions are `jump`, `duck_start`, `duck_end`. New inputs require a live lease/current generation, contiguous sequence, nondecreasing ticks and tick strictly beyond acknowledged tick. Several inputs may share a tick; sequence resolves their order. Exact duplicates are no-ops even after termination or generation change, allowing lost delivery ACKs to be recovered. A duplicate with different content fails `INPUT_CONFLICT`; a gap/backdated new input fails `INPUT_ORDER`, rolling back the entire batch. Response `{lastSeq,ackSeq,ackTick}` reports current persisted progress, not necessarily the original response. Queued inputs do not renew the lease.
- `checkpoint(id, requestId, {generation,tick,seq,checkpoint})`: persist a validated complete simulation state and acknowledged input prefix, renewing the lease. Tick/sequence cannot decrease; no already due input can be skipped and no future input can be acknowledged. Same-tick state changes fail `CHECKPOINT_CONFLICT`. A checkpoint should include deterministic world/player/RNG state, distance, Royal life consumption and anti-bot evidence needed to resume. Store does not implement those physics. A new request at the same unchanged checkpoint may renew the lease as a heartbeat; service must prevent client-induced indefinite pausing.
- `disconnect(id, requestId, {generation})`: first disconnect opens one grace window, anchored to `min(now, lease_until)`. Repeated notices never extend it. A second disconnect after reconnect terminates immediately with `expired/second_disconnect`.
- `reconnect(id, requestId, {wallet,generation})`: after authenticating wallet ownership in the service, resume the same disconnected session before its exclusive deadline. It returns unchanged checkpoints/inputs, increments generation and consumes the only reconnect. Old writers cannot mutate it. A crashed active run is first disconnected at its **persisted lease deadline**, not at restart time. Expiry returns a committed terminal session (`state==='expired'`), not an exception. A still-live active session requires a disconnect notice first; a new request cannot steal it.
- `expireDue()`: transactionally materialize lost-lease disconnections and grace expiries; returns affected sessions. Call on startup and periodically. Correctness of reconnect/append/checkpoint/finish does not depend on scheduling this exactly: lease/deadline gates are also enforced inline. Offline time counts toward grace. Expiry retains the last acknowledged checkpoint plus all queued inputs, never resets a run or consumes a fresh entry.
- `finish(id, requestId, {generation,distanceMm,reason,evidence})`: live authoritative service commits final score/evidence after acknowledging all stored inputs. Creates immutable terminal state and replay digest with attestation `pending`. Expected use is death at the last checkpoint. Submit the same finish request to recover an ambiguous ACK. No arbitrary retry with a new ID can replace a terminal result.
- `recordAttestation(id, {decision,replayDigest,verifierId,signature,evidence})`: after **independent signature/replay verification** outside this library, record `accepted` or `rejected` for a finished canonical run. Digest must match. Identity/signature/evidence are preserved. Identical repeats succeed; any replacement fails `ATTESTATION_CONFLICT`. This method does not authenticate the verifier or validate cryptography. Only the independently authenticated verifier adapter may call it; never expose it to the game client or let the game simulation self-attest.
- `markReorg(entryKey, evidence)`: monotonically quarantine a purchase. Active/disconnected runs become `invalidated`; completed terminal evidence/digests remain intact. All associated attestation eligibility becomes `revoked`, with original signed attestations retained. Idempotent, no unquarantine/delete/reclaim path.
- `openDispute(id, disputeId, evidence)`: persist an idempotent dispute/retention hold. Conflicting evidence under the same ID fails `DISPUTE_CONFLICT`. Any hold excludes local eligibility. Resolution is intentionally outside v1; no method can silently release evidence or select a winner.
- `getSession(id)`: current persisted snapshot; reads do not expire leases or advance the clock. `exportEvidence(id)`: transactional snapshot of session, purchase, ordered inputs, replay header, events, original attestation, operation receipts and disputes. Exports contain sensitive run/wallet information; restrict access. `isEligible(id)`: **local storage predicate only**, true for finished, accepted, canonical, undisputed runs. It is not an authorization to pay out. The weekly aggregator must separately enforce contract epoch, score deadline, tie rules, legal eligibility, signature verification and settlement rules.
- `close()`: close this connection after callers stop issuing operations.

Checkpoint, disconnect, reconnect and finish request IDs share one namespace **per session**. A reused ID with another operation or payload fails `IDEMPOTENCY_CONFLICT`. Exact retries return the original stored response, which can be stale after subsequent transitions or a reorg; fetch current state before authorizing further activity and check eligibility anew at settlement. The next mutating call still enforces current state/generation. Semantic input deduplication instead uses session+sequence. Purchase identity and claim identity provide their own retry keys.

## State, finality and trust boundary

`active → disconnected → active` is allowed once; reconnect increments the writer generation. `active → finished`, `active/disconnected → expired`, and `active/disconnected → invalidated` are terminal. No API rewinds checkpoints, removes inputs, changes Royal snapshots, replaces terminal score or frees a claimed entry. Transactional unique keys, rather than in-process locks, decide a concurrent claim winner.

Indexer integration must verify chain ID 1, configured emitter, successful receipt, correct purchase event/log, purchaser, on-chain epoch, Royal entitlement/expiry and canonical finalized ancestry using trusted Ethereum RPC. `finalized` is the admission threshold; a confirmation count alone is insufficient. The store checks shape/consistency, **cannot prove RPC facts**, and does not admit unfinalized observations. An indexer can keep provisional receipts in a different database; never grant paid play for them. Snapshot Royal only from authoritative contract semantics for the purchased epoch. Do not infer it from a browser or current inventory at reconnect time.

A deep finalized reorg or indexer-integrity incident calls `markReorg`, freezes the entry and revokes eligibility, even if already independently attested. Re-inclusion requires explicit incident review in a future migration; v1 intentionally provides no reset to replay the purchase. An on-chain payout already made cannot be undone here. Settlement service must recheck canonicality and attestation just before submission, and use its own durable settlement outbox/contract replay protection. This item does not deploy contracts, schedule payouts, supply independent verifier keys, or implement settlement atomicity across SQLite and Ethereum.

The browser supplies only controls. The authoritative service validates tick assignment, action legality, rate limits, physics, maximum run duration, fair seed generation, Royal extra-life rules and epoch eligibility. Authenticate wallet sessions and keep request IDs/generation fencing server-owned. A generation is a concurrency fence, **not a credential**. Keep the persisted seed/checkpoint/acknowledged input prefix consistent with simulation before replying. Reconstruct from checkpoint and replay queued inputs after recovery; never trust a client-provided score or state. A restart cannot widen grace. If transport loss detection is delayed, the lease bounds that delay; maximum crash recovery period is the remaining lease plus one grace window.

## Replay evidence, retention and practice

Digest format is SHA-256 over UTF-8 `canonicalJSON(replayHeader, 524288) + '\n'`, followed by each ordered input's `canonicalJSON({seq,tick,action}) + '\n'`. It is returned as `0x` plus 64 lowercase hex digits. Export supplies the exact header: domain, chain/emitter, purchase identity/block, session/wallet/epoch/Royal evidence, seed commitment, rules, initial checkpoint canonical JSON **string**, final acknowledged checkpoint/tick/sequence, terminal state/result. JSON object keys are deterministically normalized by the exported `canonicalJSON`; use that function for interoperability (JS integer-like keys follow JSON's standard enumeration). Streaming hashing avoids loading an entire input history. All accepted inputs, including queued but unapplied inputs on expiry, are included. Independently reproduce physics from the initial checkpoint/seed and inputs; a hash alone does not verify a score.

The verifier signature protocol must bind this digest, session ID, epoch, chain 1, contract, score, decision and verifier identity; pin the exact scheme/domain in the merged service. Store preserves that external signature and evidence without pretending a string is cryptographic verification.

No evidence is deleted by this module. Purchases, terminal states, operation receipts, original signatures, ordered inputs, audit events and dispute holds survive restart indefinitely. This avoids silent expiry of evidence during a dispute. Access controls, encrypted backups and retention/legal review belong to deployment. A future bounded retention/archive migration must preserve entry-use tombstones forever and retain complete disputed evidence until explicitly resolved; no blanket TTL is safe. Plan capacity before production.

Practice must use a physically separate database and separate service adapter/leaderboard. There is deliberately no `practice` mode, free-entry insertion, or practice-to-paid promotion API in this store. Practice cannot claim without an indexed finalized purchase. A compromised trusted caller/SQLite file owner can bypass application invariants; this library is not a sandbox against its own operators.

## Checks and integration still required

Run from checkout root:

```sh
node --test backend/store/test/store.test.mjs
```

Tests create temporary SQLite databases exclusively in `test/scratch/` and remove them after each test. They cover clean restart, process exit without close, uncommitted rollback, two independent workers claiming concurrently, duplicate/conflicting deliveries, batch rollback, input/ACK order, exact grace boundary, crash recovery, stale generation, one reconnect, finality gates, reorg revocation, evidence digests, dispute persistence and policy mismatch. No network, credentials or deployed contracts are needed.

Merged-tree verification still needs actual purchase ABI/indexer decoding and reorg feeds, rules/physics serialization and replay determinism, seed custody, wallet authentication, independent verifier signature adapter, epoch/deadline/settlement logic, operational backup/restore, sustained input-volume/load testing and production durable-volume behavior. Node API compatibility was implemented against the [Node 22.13 SQLite API](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html); no third-party dependency or repository configuration is added.

## Schema v2 (protocol v2)

`migrations/002.sql` rebuilds `inputs` to accept `jump_start`/`jump_end` alongside `duck_start`/`duck_end` and legacy `jump` (v1 one-tick tap). Migrations run once, in order, inside the open transaction; existing rows and replay digests are preserved byte-for-byte (`test/migration.test.mjs` pins a digest produced by the frozen v1 store in `test/legacy/v1-store.mjs`). Event-to-held-mask conversion is in `backend/protocol/inputs.mjs`; see `docs/protocol.md`.
