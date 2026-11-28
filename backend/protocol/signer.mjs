// Signer adapter interface. Keys never live in this repository; adapters wrap an HSM/KMS or wallet.
// An adapter is { role, address, signDigest(digestHex) -> Promise<'0x' + 65-byte r||s||v> }.
import { fail, isHex, admissionDigest, scoreDigest } from './hashing.mjs';

export const ROLES = Object.freeze(['admission-authority', 'score-authority', 'replay-verifier']);
const HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

/** Structural, non-cryptographic checks mirroring RunVerifier._requireSignature (low-s, v in {27,28}). */
export function checkSignatureShape(sig) {
  if (!isHex(sig, 65)) fail('INVALID_SIGNATURE');
  const r = BigInt('0x' + sig.slice(2, 66)), s = BigInt('0x' + sig.slice(66, 130)), v = parseInt(sig.slice(130), 16);
  if (r === 0n || s === 0n || s > HALF_N || (v !== 27 && v !== 28)) fail('INVALID_SIGNATURE');
  return sig.toLowerCase();
}
export function createSignerAdapter({ role, address, signDigest }) {
  if (!ROLES.includes(role) || !isHex(address, 20) || typeof signDigest !== 'function') fail('INVALID_SIGNER');
  return Object.freeze({
    role, address: address.toLowerCase(),
    async sign(digest) { if (!isHex(digest, 32)) fail('INVALID_DIGEST'); return checkSignatureShape(await signDigest(digest)); },
  });
}
/** Score requires two distinct signers: the score authority and the independent replay verifier. */
export function assertDistinctScoreSigners(authority, replayVerifier) {
  if (authority.role !== 'score-authority' || replayVerifier.role !== 'replay-verifier' || authority.address === replayVerifier.address) fail('INVALID_ROLES');
}
export async function signAdmission(adapter, domain, admission) { return adapter.sign(admissionDigest(domain, admission)); }
export async function signScore(authority, replayVerifier, domain, score) {
  assertDistinctScoreSigners(authority, replayVerifier);
  const d = scoreDigest(domain, score);
  return { digest: d, authoritySignature: await authority.sign(d), replaySignature: await replayVerifier.sign(d) };
}
