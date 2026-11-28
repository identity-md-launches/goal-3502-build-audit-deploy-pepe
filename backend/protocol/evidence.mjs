// Private seed evidence (server/verifier only) versus redacted browser snapshots.
import { fail, isHex, deriveSeed, sessionIdOf, CHAIN_ID, SEED_BLOCK_OFFSET } from './hashing.mjs';

export const PRIVATE_SEED_FIELDS = Object.freeze(['seedSecret', 'seed', 'mix', 'rngState']);
/**
 * Full derivation evidence, bound to the immutable entryId. Created once per entry; a second call with a
 * different secret or block is a reselection and must be refused by the caller's storage (store unique key).
 */
export function buildSeedEvidence(input) {
  const { seed, mix } = deriveSeed(input);
  return Object.freeze({
    domain: 'PEPE_RUN_SEED_EVIDENCE_V1', chainId: input.chainId ?? CHAIN_ID, ledger: input.ledger.toLowerCase(),
    entryId: String(input.entryId), sessionId: sessionIdOf(input.entryId), wallet: input.wallet.toLowerCase(),
    nonce: String(input.nonce), entryBlock: String(input.entryBlock), seedBlockOffset: SEED_BLOCK_OFFSET,
    seedBlockNumber: String(input.seedBlockNumber), seedBlockHash: input.seedBlockHash.toLowerCase(),
    finality: input.finality ?? null, seedCommitment: input.seedCommitment.toLowerCase(),
    seedSecret: input.seedSecret.toLowerCase(), mix, seed,
  });
}
/** Re-derives and compares every field. Throws on any mismatch. */
export function verifySeedEvidence(ev) {
  const again = buildSeedEvidence({ ...ev, finalized: true });
  for (const k of Object.keys(again)) if (JSON.stringify(again[k]) !== JSON.stringify(ev[k])) fail('SEED_EVIDENCE_MISMATCH', k);
  return true;
}
/** Live snapshot safe for the browser: never seed, secret, mix or RNG state while the run is live. */
export function redactForBrowser(snapshot) {
  const out = {};
  for (const [k, v] of Object.entries(snapshot)) if (!PRIVATE_SEED_FIELDS.includes(k)) out[k] = v;
  return out;
}
export function assertRedacted(obj) {
  const walk = (v) => {
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (PRIVATE_SEED_FIELDS.includes(k)) fail('UNREDACTED', k); walk(x); }
  };
  walk(obj); return true;
}
export const isSessionId = (v) => isHex(v, 32);
