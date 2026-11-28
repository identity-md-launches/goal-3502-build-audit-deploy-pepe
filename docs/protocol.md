# PEPE RUN paid-session protocol, version 2

Normative description of how a paid run is admitted, seeded, played, replayed, signed and ranked.
It joins `game/engine.mjs` (integer physics, `peperun-physics/1`), `backend/store` (durable sessions,
schema v2) and `src/RunVerifier.sol` (EIP-712 domain version `2`). Reference code: `backend/protocol/`
(`index.mjs` re-exports everything). Contract-level details and vectors: `docs/verification.md`.

Chain: Ethereum mainnet, chain ID 1. Every signature is bound to chain 1 and to the calling ledger
(RunArcade) address through the EIP-712 domain (`verifyingContract = msg.sender` of RunVerifier).

## 1. Canonical hashes (versioned)

| Name | Definition | Version tag |
| --- | --- | --- |
| `canonicalJSON` | sorted keys, safe integers only, no undefined (`backend/store/index.mjs`) | – |
| `rulesHash` | `keccak256(utf8(canonicalJSON({domain:"PEPE_RUN_RULES_V1", engineSha256, rulesVersion})))`, `engineSha256` = sha256 of `game/engine.mjs` bytes, lowercase `0x` hex | `PEPE_RUN_RULES_V1` |
| `termsHash`, `policyHash` | `keccak256` of the exact published document bytes (terms of play; eligibility/legal policy) | document version is in the document |
| `seedCommitment` | `keccak256(abi.encode(keccak256("PEPE_RUN_SEED_COMMIT_V1"), chainId, ledger, wallet, nonce, seedSecret))` | `PEPE_RUN_SEED_COMMIT_V1` |
| seed `mix` | `keccak256(abi.encode(keccak256("PEPE_RUN_SEED_DERIVE_V1"), chainId, ledger, entryId, seedSecret, blockhash(entryBlock+2)))` | `PEPE_RUN_SEED_DERIVE_V1` |
| engine seed | `uint32(uint256(mix))` (low 32 bits) | – |
| `replayHash` | the store's `replay_digest`: sha256 over `canonicalJSON(replayHeader)+"\n"` then `canonicalJSON({action,seq,tick})+"\n"` per input row in seq order; header `domain` = `PEPE_RUN_PAID_REPLAY_V1` | v1 framing, unchanged |
| EIP-712 Admission/Score | see `docs/verification.md`, domain version `2` | `RunVerifier`/`2` |

Hashing uses keccak256 from vendored `@noble/hashes` 1.8.0 (MIT, Cure53-audited;
`backend/protocol/vendor/noble-hashes-1.8.0/`, provenance in `VENDOR.md`) and sha256 from `node:crypto`.
No custom cryptographic primitive exists in this repository; `hashing.mjs` only does ABI/JSON encoding.

## 2. Identifiers

* `entryId`: `uint256` assigned by the ledger on payment, immutable, strictly increasing.
* `sessionId = bytes32(entryId)` (`sessionIdOf`, `entryIdOf`). One entry ⇒ exactly one session.
* SKU: `0` Classic (free, never sold), `1..20` permanent skins, `21` Royal. Action: `1` game entry,
  `2` skin purchase, `3` Royal purchase. Prices 1 / 5 / 10 IMD × `10**decimals()` read from the IMD token.
  Every purchase splits 50% jackpot / 25% burn / 25% developer (bps 5000/2500/2500) atomically in the ledger.

## 3. Wallet authentication domain

Browser sessions authenticate with an EIP-4361 (Sign-In with Ethereum) message, `personal_sign`:
domain `peperun.imd.site`, URI `https://peperun.imd.site`, `Chain ID: 1`, a 128-bit single-use server nonce
(32 lowercase hex), `Issued At` and `Expiration Time` ≤ 5 minutes later. Schema `walletAuthRequest`.
This authenticates API calls only; it never authorizes payment or a score. Payment is authorized only by
the EIP-712 Admission (signed by the admission authority) plus the wallet's own on-chain transaction.

## 4. Seed: commit before payment, reveal after finality

1. On an admission request the server draws `seedSecret` (32 bytes from a CSPRNG), stores it privately,
   computes `seedCommitment` for (wallet, nonce) and signs the Admission which binds
   wallet/action/SKU/epoch/nonce/expiry/rulesHash/termsHash/policyHash/seedCommitment.
2. The wallet pays; the ledger consumes the nonce, assigns `entryId` and records the commitment
   with the entry in block `entryBlock`.
3. After block `entryBlock+2` is **finalized**, the server reads its canonical hash and derives the
   seed (`deriveSeed`; also callable on-chain as `RunVerifier.deriveSeed` with the ledger as caller).
   Derivation fails closed if the block is not final, is not exactly `entryBlock+2`, or the secret does not
   open the commitment.
4. Full derivation evidence (`buildSeedEvidence`) is stored once per entry. Reselection is prohibited:
   no new secret, block or seed may ever be attached to an existing entry ID; a reorg of the entry
   invalidates the run (store `markReorg`), it is never re-seeded.

**Private seed evidence** (server and independent verifier only while the run can still be played):
`seedSecret`, `seed`, `mix`, engine `rngState`. **Redacted browser snapshots** (`redactForBrowser`,
`assertRedacted`) contain only render state (tick, distance, speed, lives, visible obstacles, sessionId,
seedCommitment, seedBlockHash). The full evidence is published with the replay after the run is terminal.

## 5. Inputs: events, persistence and held masks

Persisted actions (store schema v2, migration `backend/store/migrations/002.sql`):
`jump_start`, `jump_end`, `duck_start`, `duck_end`, plus legacy `jump`.
An event at tick `t ≥ 1` changes the held mask for engine tick `t` and later (`eventsToMasks`).
A start while held, an end while released, or an end on its start's tick is rejected.
Legacy `jump` (schema v1) is a one-tick tap: held at `t`, released from `t+1`; it is accepted so v1
evidence still replays and its digest is unchanged. New clients must send explicit start/end events, which
reproduce the engine's variable jump height (`JUMP_CUT_VY_Q8`). `masksToEvents` is the exact inverse
for v2 evidence. The migration is a transactional table rebuild that copies every row byte-for-byte,
runs once (`PRAGMA user_version` 1→2) and is refused by v1 code afterwards (`NEWER_SCHEMA`).

## 6. Weekly schedule (all UTC)

Week `n` is `[A + n·604800, A + (n+1)·604800)` with `A = 331200` (Sunday 1970‑01‑04 20:00 UTC), i.e.
Sunday 20:00 to next Sunday 20:00. Entries and Royal purchases close at 19:30 (`entryCutoff`); live runs
are force-checkpointed and terminated at 19:55 (`finalCheckpoint`); the score receipt transaction must be
included in a block with `timestamp < end` (strictly before 20:00). Royal expires at `end`.
Ranking: higher integer meters first; equal meters ⇒ lower `entryId` wins. Royal runs share the paid
ranking (Royal snapshot is taken at entry and gives one extra life, no stacking). Practice ranking is separate
and never signed. If no verified score exists, the jackpot rolls over to the next week. Settlement is
permissionless after `end`.

## 7. Ledger ABI conventions (for RunArcade)

All amounts are token base units; IDs are `uint256`; hashes `bytes32`; times UNIX seconds.

```solidity
event AdmissionConsumed(uint256 indexed entryId, address indexed wallet, uint256 indexed epoch, uint8 action, uint256 sku, uint256 nonce, bytes32 seedCommitment, bytes32 rulesHash, bytes32 termsHash, bytes32 policyHash);
event EntryPurchased(uint256 indexed entryId, address indexed wallet, uint256 indexed epoch, bool royal, uint256 price);
event SkinPurchased(address indexed wallet, uint256 indexed sku, uint256 price);
event RoyalPurchased(address indexed wallet, uint256 indexed epoch, uint256 price);
event Distributed(uint256 indexed epoch, uint256 jackpot, uint256 burned, uint256 developer);
event ScoreRecorded(uint256 indexed entryId, address indexed wallet, uint256 indexed epoch, uint256 distanceMeters, bytes32 replayHash);
event WeekSettled(uint256 indexed epoch, uint256 indexed winnerEntryId, address indexed winner, uint256 amount);
event JackpotRolledOver(uint256 indexed fromEpoch, uint256 indexed toEpoch, uint256 amount);
```

The ledger calls `RunVerifier.verifyAdmission` / `verifyScore` with role addresses from its own immutable
configuration: one admission/score authority and one distinct replay verifier (two score signers).

## 8. Public service interfaces (JSON)

Schemas live in `backend/protocol/schemas.mjs` (`SCHEMAS`, `validate`): `walletAuthRequest`,
`admissionRequest`/`admissionResponse`, `sessionOpenRequest`/`sessionOpenResponse`,
`inputBatchRequest`/`inputBatchResponse`, `replayResponse`, `scoreAttestation`, `leaderboardRead`,
`settlementRead`, and `error` = `{error:{code,message,requestId?}}` with codes in `ERROR_CODES`.
`uint256` values travel as decimal strings; hashes/addresses as lowercase `0x` hex.

Signer adapters (`backend/protocol/signer.mjs`): `createSignerAdapter({role,address,signDigest})` wraps an
external KMS/HSM/wallet that signs a 32-byte digest and returns `r||s||v` (low-s, v∈{27,28}); keys never
enter this repository. `signScore` refuses identical score signers.
