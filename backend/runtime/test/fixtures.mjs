// TEST FIXTURES ONLY. Synthetic ledger/wallets/secrets/blocks for exercising the runtime offline.
// They stand in for the admission, chain-finality and verifier adapters that other targets implement.
import { SessionStore, purchaseKey } from '../../store/index.mjs';
import { PaidRuntime } from '../index.mjs';
import { seedCommitment, keccakText, epochWindow, sessionIdOf } from '../../protocol/index.mjs';

export const LEDGER = '0x' + '5a'.repeat(20);           // fixture, not a deployment address
export const EPOCH = 2900;                               // a synthetic week
export const WALLETS = ['0x' + '01'.repeat(20), '0x' + '02'.repeat(20), '0x' + '03'.repeat(20)];
export const GRACE_MS = 15000, LEASE_MS = 5000;
export const T0 = epochWindow(EPOCH).start * 1000 + 3600_000;

export function makeEnv(dir, clockRef, opts = {}) {
  const clock = () => clockRef.now;
  const store = new SessionStore(`${dir}/store.sqlite`, { purchaseContract: LEDGER, graceMs: GRACE_MS, leaseMs: LEASE_MS, clock });
  const entries = new Map(), finalized = new Set(opts.finalized ?? []), hashOverride = new Map();
  const blockHash = (n) => hashOverride.get(String(n)) ?? keccakText('fixture-block-' + n);
  const admission = {
    async authenticate(cred) { const m = /^siwe:(0x[0-9a-f]{40})$/.exec(cred ?? ''); if (!m) throw new Error('bad credential'); return { wallet: m[1] }; },
    async resolveEntry({ wallet, entryId }) { const e = entries.get(String(entryId)); if (!e || e.wallet !== wallet) return null; return { ...e }; },
  };
  const chain = { async finalizedBlock(n) { return finalized.has(String(n)) ? { number: n, hash: blockHash(n), finalized: true } : null; } };
  const verifierAuth = { async authenticate(cred) { if (cred !== 'verifier-fixture-credential') throw new Error('no'); return { verifierId: 'fixture-verifier' }; } };
  /** Deterministic purchase so separate processes agree. */
  function buy(id, { wallet = WALLETS[0], royal = false, finalize = true } = {}) {
    const entryId = String(id), nonce = String(100 + id), seedSecret = keccakText('fixture-secret-' + id), entryBlock = 1000 + id * 10;
    const commitment = seedCommitment({ ledger: LEDGER, wallet, nonce, seedSecret });
    const txHash = keccakText('fixture-tx-' + id);
    const entryKey = purchaseKey({ chainId: 1, txHash, logIndex: 0 });
    store.registerPurchase({ chainId: 1, contract: LEDGER, txHash, logIndex: 0, blockHash: blockHash(entryBlock), blockNumber: entryBlock, wallet,
      epoch: String(EPOCH), royal, royalEvidence: { fixture: true, royal }, finality: { tag: 'finalized', blockHash: blockHash(entryBlock + 5), blockNumber: entryBlock + 5 } });
    entries.set(entryId, { entryKey, entryId, epoch: String(EPOCH), ledger: LEDGER, wallet, nonce, entryBlock: String(entryBlock), seedCommitment: commitment, seedSecret });
    if (finalize) finalized.add(String(entryBlock + 2));
    return { entryId, credential: 'siwe:' + wallet, sessionId: sessionIdOf(entryId), seedSecret, nonce, entryBlock, seedCommitment: commitment, wallet };
  }
  const runtime = (limits) => new PaidRuntime({ store, runtimeDbPath: `${dir}/runtime.sqlite`, purchaseContract: LEDGER, admission, chain, verifierAuth, clock, limits });
  return { store, runtime, buy, finalized, hashOverride, blockHash, admission, chain };
}
