// Minimal secp256k1 recovery for Ethereum's 65-byte signatures.
// This implementation is deliberately limited to verification/recovery. Production signing is
// delegated to the separately configured authority adapter.
import { keccak256, isHex } from '../protocol/hashing.mjs';
import { checkSignatureShape } from '../protocol/signer.mjs';

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = Object.freeze({
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
});

const mod = (a, m = P) => { const r = a % m; return r < 0n ? r + m : r; };
function power(base, exponent, modulus = P) {
  let out = 1n; base = mod(base, modulus);
  while (exponent) { if (exponent & 1n) out = (out * base) % modulus; base = (base * base) % modulus; exponent >>= 1n; }
  return out;
}
function inverse(a, m) {
  a = mod(a, m); if (a === 0n) throw new Error('inverse of zero');
  let [oldR, r, oldS, s] = [a, m, 1n, 0n];
  while (r) { const q = oldR / r; [oldR, r] = [r, oldR - q * r]; [oldS, s] = [s, oldS - q * s]; }
  return mod(oldS, m);
}
function add(a, b) {
  if (!a) return b; if (!b) return a;
  if (a.x === b.x) {
    if (mod(a.y + b.y) === 0n) return null;
    const slope = mod((3n * a.x * a.x) * inverse(2n * a.y, P));
    const x = mod(slope * slope - 2n * a.x); return { x, y: mod(slope * (a.x - x) - a.y) };
  }
  const slope = mod((b.y - a.y) * inverse(b.x - a.x, P));
  const x = mod(slope * slope - a.x - b.x); return { x, y: mod(slope * (a.x - x) - a.y) };
}
function multiply(k, point = G) {
  k = mod(k, N); let out = null, base = point;
  while (k) { if (k & 1n) out = add(out, base); base = add(base, base); k >>= 1n; }
  return out;
}
const bytes32 = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
const addressOf = (q) => keccak256(Buffer.concat([bytes32(q.x), bytes32(q.y)])).slice(-40).toLowerCase();

/** Recover and cryptographically verify an Ethereum address from a 32-byte digest and r||s||v signature. */
export function recoverAddress(digest, signature) {
  if (!isHex(digest, 32)) throw new TypeError('invalid digest');
  signature = checkSignatureShape(signature);
  const r = BigInt('0x' + signature.slice(2, 66));
  const s = BigInt('0x' + signature.slice(66, 130));
  const parity = BigInt(parseInt(signature.slice(130), 16) - 27);
  if (r >= N || s >= N) throw new TypeError('invalid signature scalar');
  const x = r;
  const y0 = power(mod(x * x * x + 7n), (P + 1n) / 4n);
  if (mod(y0 * y0) !== mod(x ** 3n + 7n)) throw new TypeError('invalid recovery point');
  const y = (y0 & 1n) === parity ? y0 : P - y0;
  const R = { x, y };
  if (multiply(N, R) !== null) throw new TypeError('invalid recovery subgroup');
  const z = BigInt(digest);
  const q = multiply(inverse(r, N), add(multiply(s, R), multiply(mod(-z, N), G)));
  if (!q) throw new TypeError('invalid recovered key');
  // ECDSA verification protects against a malformed recovery point and documents the invariant.
  const w = inverse(s, N), v = add(multiply(mod(z * w, N), G), multiply(mod(r * w, N), q));
  if (!v || mod(v.x, N) !== r) throw new TypeError('signature verification failed');
  return `0x${addressOf(q)}`;
}

/** EIP-191 hash used by personal_sign / EIP-4361. The byte length is UTF-8, never JS code units. */
export function personalMessageDigest(message) {
  if (typeof message !== 'string') throw new TypeError('message must be a string');
  const bytes = Buffer.from(message, 'utf8');
  return keccak256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${bytes.length}`, 'utf8'), bytes]));
}

// Test-only deterministic signing helper. It is not used by the service and must never receive a production key.
export function signDigestForTestOnly(privateKey, digest) {
  if (!isHex(privateKey, 32) || !isHex(digest, 32)) throw new TypeError('invalid test signing input');
  const d = BigInt(privateKey); if (d === 0n || d >= N) throw new TypeError('invalid test key');
  const z = BigInt(digest);
  let k = mod(z + d, N); if (k === 0n) k = 1n;
  let R = multiply(k); let r = mod(R.x, N); if (r === 0n) throw new TypeError('bad test nonce');
  let s = mod(inverse(k, N) * (z + r * d), N); if (s === 0n) throw new TypeError('bad test nonce');
  let v = Number(R.y & 1n) + 27;
  if (s > N / 2n) { s = N - s; v = v === 27 ? 28 : 27; }
  return `0x${r.toString(16).padStart(64, '0')}${s.toString(16).padStart(64, '0')}${v.toString(16)}`;
}
