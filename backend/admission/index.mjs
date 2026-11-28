import { randomBytes as nodeRandomBytes, createHash } from 'node:crypto';
import { canonicalJSON } from '../store/index.mjs';
import { ACTION, canEnter, epochOf, epochWindow } from '../protocol/schedule.mjs';
import { admissionDigest, documentHash, isHex, seedCommitment } from '../protocol/hashing.mjs';
import { signAdmission } from '../protocol/signer.mjs';
import { recoverAddress, personalMessageDigest } from './secp256k1.mjs';
import { AdmissionStore, AdmissionStoreError } from './store.mjs';

export const CHAIN_ID = 1;
export const DEFAULT_CHALLENGE_TTL_S = 300;
export const DEFAULT_QUOTE_TTL_S = 120;

export class AdmissionError extends Error {
  constructor(code, message = code) { super(message); this.name = 'AdmissionError'; this.code = code; }
}
const fail = (code, message) => { throw new AdmissionError(code, message); };
const uint = (v, name) => { if (!Number.isSafeInteger(v) || v < 0) fail('INVALID_ARGUMENT', name); return v; };
const h32 = (v, name) => { if (!isHex(v, 32)) fail('INVALID_POLICY', name); return v.toLowerCase(); };
const address = (v, name = 'wallet') => { if (!isHex(v, 20)) fail('INVALID_ARGUMENT', name); return v.toLowerCase(); };
const opaque = (bytes) => Buffer.from(bytes).toString('hex');
const sha256 = (v) => `0x${createHash('sha256').update(v).digest('hex')}`;
const policyFail = (message) => fail('POLICY_UNAVAILABLE', message);

function originOf(value) {
  if (typeof value !== 'string' || value.length > 512) fail('INVALID_ORIGIN');
  let u; try { u = new URL(value); } catch { fail('INVALID_ORIGIN'); }
  if (u.protocol !== 'https:' || u.origin !== value || u.username || u.password || u.pathname !== '/' || u.search || u.hash) fail('INVALID_ORIGIN');
  return u.origin.toLowerCase();
}
function actionSku(action, sku) {
  uint(action, 'action'); uint(sku, 'sku');
  if ((action === ACTION.GAME_ENTRY && sku === 0) || (action === ACTION.SKIN_PURCHASE && sku >= 1 && sku <= 20) || (action === ACTION.ROYAL_PURCHASE && sku === 21)) return;
  fail('ACTION_SKU_MISMATCH');
}
function nonEmptyString(value, field) { if (typeof value !== 'string' || !value.trim() || value.length > 1024) policyFail(field); return value; }
function currentApproval(value, field, now) {
  if (!value || typeof value !== 'object') policyFail(field);
  nonEmptyString(value.reference, `${field}.reference`); h32(value.hash, `${field}.hash`);
  if (value.status !== 'approved' || !Number.isSafeInteger(value.approvedAt) || !Number.isSafeInteger(value.expiresAt) || value.approvedAt > now || value.expiresAt <= now) policyFail(`${field}.stale`);
}

/** Validate explicit owner-provisioned policy. There is intentionally no default policy or allow-list. */
export function validateProvisionedPolicy(policy, now) {
  if (!policy || Object.getPrototypeOf(policy) !== Object.prototype) policyFail('missing policy');
  nonEmptyString(policy.policyId, 'policyId'); nonEmptyString(policy.operator, 'operator'); nonEmptyString(policy.version, 'version');
  if (policy.status !== 'approved' || !Number.isSafeInteger(policy.provisionedAt) || !Number.isSafeInteger(policy.approvedAt) || policy.provisionedAt > now || policy.approvedAt > now || !Number.isSafeInteger(policy.expiresAt) || policy.expiresAt <= now) policyFail('policy stale');
  if (!Array.isArray(policy.allowedOrigins) || !policy.allowedOrigins.length) policyFail('allowedOrigins');
  const origins = [...new Set(policy.allowedOrigins.map(originOf))]; if (origins.length !== policy.allowedOrigins.length) policyFail('duplicate origin');
  if (!Array.isArray(policy.jurisdictions) || !policy.jurisdictions.length || !policy.jurisdictions.every(x => typeof x === 'string' && /^[A-Z]{2}(-[A-Z0-9]{1,8})?$/.test(x))) policyFail('jurisdictions');
  if (!policy.eligibility || policy.eligibility.minAge < 18 || !Array.isArray(policy.eligibility.requiredAssessments) ||
      !['age', 'location', 'sanctions'].every(x => policy.eligibility.requiredAssessments.includes(x))) policyFail('eligibility');
  h32(policy.termsHash, 'termsHash'); h32(policy.privacyHash, 'privacyHash');
  currentApproval(policy.pepeRightsEvidence, 'pepeRightsEvidence', now);
  currentApproval(policy.securityApproval, 'securityApproval', now);
  if (!policy.royal || policy.royal.samePaidRanking !== true || policy.royal.expiresWeekly !== true) policyFail('royal disclosure');
  h32(policy.royal.advantageDisclosureHash, 'royal.advantageDisclosureHash');
  // The self-hash lets a signer and chain verifier bind the complete legal/security posture, including privacy.
  const policyHash = documentHash(canonicalJSON(policy));
  return Object.freeze({ ...policy, allowedOrigins: origins, policyHash });
}

/** Exact personal_sign message. Clients must show this string byte-for-byte to the wallet. */
export function challengeMessage(c) {
  return `${new URL(c.origin).host} wants you to sign in with your Ethereum account:\n${c.wallet}\n\nSign in to PEPE RUN paid admission. This proof does not authorize a transaction.\n\nURI: ${c.origin}\nVersion: 1\nChain ID: 1\nNonce: ${c.nonce}\nIssued At: ${new Date(c.issuedAt * 1000).toISOString()}\nExpiration Time: ${new Date(c.expiry * 1000).toISOString()}\nResources:\n- urn:pepe-run:action:${c.action}\n- urn:pepe-run:sku:${c.sku}\n- urn:pepe-run:challenge:${c.id}`;
}

function translate(error) {
  if (error instanceof AdmissionError) throw error;
  if (error instanceof AdmissionStoreError) {
    const map = { RATE_LIMITED: 'RATE_LIMITED', CHALLENGE_NOT_FOUND: 'CHALLENGE_NOT_FOUND', CHALLENGE_MISMATCH: 'CHALLENGE_MISMATCH', CHALLENGE_EXPIRED: 'CHALLENGE_EXPIRED', CHALLENGE_REPLAY: 'CHALLENGE_REPLAY', ADMISSION_USED: 'ADMISSION_USED' };
    fail(map[error.code] ?? 'STORE_FAILURE');
  }
  throw error;
}

/**
 * Wallet-bound paid admission boundary. It issues no admission unless both owner-provisioned policy and
 * independently verified external eligibility evidence are current. Free local practice is outside this class.
 */
export class AdmissionService {
  #store; #ledger; #rulesHash; #authority; #policySource; #evidenceProvider; #clock; #random; #cfg; #pending = new Map();
  constructor({ databasePath, ledger, rulesHash, authority, policySource, evidenceProvider, clock = () => Math.floor(Date.now() / 1000), randomBytes = nodeRandomBytes,
    challengeTtlS = DEFAULT_CHALLENGE_TTL_S, quoteTtlS = DEFAULT_QUOTE_TTL_S, minFinalityWindowS = 90, minPlayWindowS = 300, rateLimit = { limit: 8, windowS: 3600 } }) {
    this.#ledger = address(ledger, 'ledger'); this.#rulesHash = h32(rulesHash, 'rulesHash');
    if (!authority || authority.role !== 'admission-authority' || !isHex(authority.address, 20) || typeof authority.sign !== 'function') fail('INVALID_AUTHORITY');
    if (!policySource || typeof policySource.getCurrentPolicy !== 'function') fail('POLICY_SOURCE_REQUIRED');
    if (!evidenceProvider || typeof evidenceProvider.assess !== 'function' || typeof evidenceProvider.verify !== 'function') fail('EVIDENCE_PROVIDER_REQUIRED');
    if (typeof clock !== 'function' || typeof randomBytes !== 'function') fail('INVALID_ARGUMENT');
    for (const [k, v] of Object.entries({ challengeTtlS, quoteTtlS, minFinalityWindowS, minPlayWindowS })) if (!Number.isSafeInteger(v) || v < 1) fail('INVALID_ARGUMENT', k);
    if (!Number.isSafeInteger(rateLimit.limit) || rateLimit.limit < 1 || !Number.isSafeInteger(rateLimit.windowS) || rateLimit.windowS < 1) fail('INVALID_ARGUMENT', 'rateLimit');
    this.#clock = clock; this.#random = randomBytes; this.#cfg = { challengeTtlS, quoteTtlS, minFinalityWindowS, minPlayWindowS, rateLimit };
    this.#authority = authority; this.#policySource = policySource; this.#evidenceProvider = evidenceProvider;
    this.#store = new AdmissionStore(databasePath, { clock });
  }
  close() { this.#store.close(); }
  #now() { const n = this.#clock(); if (!Number.isSafeInteger(n) || n < 0) fail('INVALID_CLOCK'); return n; }
  #randomHex(size) { const b = this.#random(size); if (!(b instanceof Uint8Array) || b.length !== size) fail('RANDOMNESS_FAILURE'); return `0x${Buffer.from(b).toString('hex')}`; }
  async #policy(now) {
    let raw; try { raw = await this.#policySource.getCurrentPolicy(); } catch { fail('POLICY_UNAVAILABLE'); }
    return validateProvisionedPolicy(raw, now);
  }
  #availability(policy, origin, now) {
    if (!policy.allowedOrigins.includes(origin)) fail('ORIGIN_NOT_APPROVED');
    if (policy.expiresAt - now < this.#cfg.quoteTtlS) policyFail('policy expires before quote');
  }
  async requestChallenge({ wallet, origin, action, sku }) {
    try {
      wallet = address(wallet); origin = originOf(origin); actionSku(action, sku); const now = this.#now();
      const policy = await this.#policy(now); this.#availability(policy, origin, now);
      this.#store.rateLimit(`challenge:${sha256(`${wallet}|${origin}`)}`, this.#cfg.rateLimit.limit, this.#cfg.rateLimit.windowS);
      const c = { id: opaque(this.#random(16)), nonce: opaque(this.#random(16)), wallet, origin, action, sku, issuedAt: now, expiry: now + this.#cfg.challengeTtlS };
      this.#store.createChallenge(c);
      return Object.freeze({ ...c, chainId: CHAIN_ID, message: challengeMessage(c) });
    } catch (e) { translate(e); }
  }
  async #verifyEvidence({ wallet, origin, action, sku, epoch, policy, claims }) {
    let assessment, verified;
    try {
      assessment = await this.#evidenceProvider.assess({ wallet, origin, chainId: CHAIN_ID, action, sku, epoch, policy: { policyId: policy.policyId, version: policy.version, policyHash: policy.policyHash }, claims });
      verified = await this.#evidenceProvider.verify({ assessment, wallet, origin, chainId: CHAIN_ID, action, sku, epoch, policyHash: policy.policyHash });
    } catch { fail('EVIDENCE_UNAVAILABLE'); }
    if (!assessment || assessment.decision !== 'approved' || verified !== true || !Number.isSafeInteger(assessment.expiresAt) || assessment.expiresAt <= this.#now() ||
      typeof assessment.providerId !== 'string' || !assessment.providerId || typeof assessment.assessmentId !== 'string' || !assessment.assessmentId ||
      !isHex(assessment.evidenceHash, 32) || !assessment.assessments || policy.eligibility.requiredAssessments.some(k => assessment.assessments[k] !== 'approved') ||
      !Number.isSafeInteger(assessment.ageAtLeast) || assessment.ageAtLeast < policy.eligibility.minAge || !policy.jurisdictions.includes(assessment.jurisdiction)) fail('EVIDENCE_DENIED');
    return { providerId: assessment.providerId, assessmentId: assessment.assessmentId, evidenceHash: assessment.evidenceHash.toLowerCase(), expiresAt: assessment.expiresAt };
  }
  #window(action, epoch, now) {
    const w = epochWindow(epoch);
    if (action === ACTION.GAME_ENTRY) {
      if (!canEnter(now, epoch) || now + this.#cfg.minFinalityWindowS > w.entryCutoff || now + this.#cfg.minFinalityWindowS + this.#cfg.minPlayWindowS > w.finalCheckpoint) fail('INSUFFICIENT_PLAY_WINDOW');
      return Math.min(now + this.#cfg.quoteTtlS, w.entryCutoff - this.#cfg.minFinalityWindowS);
    }
    if (action === ACTION.ROYAL_PURCHASE) {
      if (now >= w.royalCutoff || now + this.#cfg.minFinalityWindowS > w.royalCutoff) fail('INSUFFICIENT_FINALITY_WINDOW');
      return Math.min(now + this.#cfg.quoteTtlS, w.royalCutoff - this.#cfg.minFinalityWindowS);
    }
    return now + this.#cfg.quoteTtlS;
  }
  async requestAdmission({ challengeId, nonce, signature, claims = undefined }) {
    if (typeof challengeId !== 'string' || typeof nonce !== 'string' || !isHex(signature, 65)) fail('INVALID_ARGUMENT');
    const inFlight = this.#pending.get(challengeId); if (inFlight) return inFlight;
    const p = this.#requestAdmission({ challengeId, nonce, signature: signature.toLowerCase(), claims }); this.#pending.set(challengeId, p);
    try { return await p; } finally { this.#pending.delete(challengeId); }
  }
  async #requestAdmission({ challengeId, nonce, signature, claims }) {
    try {
      const now = this.#now(), c = this.#store.getChallenge(challengeId);
      let wallet;
      try { wallet = recoverAddress(personalMessageDigest(challengeMessage({ id: c.id, nonce, wallet: c.wallet, origin: c.origin, action: c.action, sku: c.sku, issuedAt: c.issued_at, expiry: c.expiry })), signature); }
      catch { fail('WALLET_SIGNATURE_INVALID'); }
      if (wallet !== c.wallet) fail('WALLET_SIGNATURE_MISMATCH');
      const policy = await this.#policy(now); this.#availability(policy, c.origin, now);
      const epoch = epochOf(now), expiry = this.#window(c.action, epoch, now);
      const evidence = await this.#verifyEvidence({ wallet, origin: c.origin, action: c.action, sku: c.sku, epoch, policy, claims });
      if (evidence.expiresAt < expiry) fail('EVIDENCE_EXPIRES_TOO_SOON');
      const scopeKey = `${wallet}:${c.action}:${c.sku}:${epoch}`;
      const secret = this.#randomHex(32), admissionNonce = BigInt(this.#randomHex(32)).toString();
      const admission = { wallet, action: c.action, sku: c.sku, epoch: String(epoch), nonce: admissionNonce, expiry: String(expiry), rulesHash: this.#rulesHash, termsHash: h32(policy.termsHash, 'termsHash'), policyHash: policy.policyHash,
        seedCommitment: seedCommitment({ ledger: this.#ledger, wallet, nonce: admissionNonce, seedSecret: secret }) };
      const quote = { id: opaque(this.#random(16)), wallet, action: c.action, sku: c.sku, epoch: String(epoch), policyHash: admission.policyHash, termsHash: admission.termsHash, rulesHash: admission.rulesHash,
        evidenceProvider: evidence.providerId, evidenceReference: evidence.assessmentId, evidenceHash: evidence.evidenceHash, evidenceExpiry: evidence.expiresAt,
        seedCommitment: admission.seedCommitment, seedSecret: secret, admissionJson: canonicalJSON(admission), expiry };
      const reserved = this.#store.reserveQuote({ challengeId, nonce, proof: signature, scopeKey, quote });
      if (reserved.state === 'signed') return this.#quoteResponse(reserved);
      if (reserved.state !== 'signing') fail('ADMISSION_UNAVAILABLE');
      // A second process has reserved this scope. It must not independently sign a new quote; retry after it completes.
      if (reserved.challenge_id !== challengeId) fail('ADMISSION_IN_PROGRESS');
      // This is the only signing call. The recovered signer is checked before the quote becomes usable.
      let digest, authoritySignature;
      try {
        const parsed = JSON.parse(reserved.admission_json); digest = admissionDigest({ ledger: this.#ledger }, parsed);
        authoritySignature = await signAdmission(this.#authority, { ledger: this.#ledger }, parsed);
        if (recoverAddress(digest, authoritySignature) !== this.#authority.address.toLowerCase()) fail('AUTHORITY_SIGNATURE_MISMATCH');
      } catch (e) { this.#store.failQuote(reserved.id, e instanceof AdmissionError ? e.code : 'AUTHORITY_UNAVAILABLE'); throw e instanceof AdmissionError ? e : new AdmissionError('AUTHORITY_UNAVAILABLE'); }
      return this.#quoteResponse(this.#store.completeQuote(reserved.id, { digest, signature: authoritySignature }));
    } catch (e) { translate(e); }
  }
  #quoteResponse(row) {
    if (row.state !== 'signed' || !row.digest || !row.signature) fail('ADMISSION_IN_PROGRESS');
    return Object.freeze({ quoteId: row.id, ledger: this.#ledger, chainId: CHAIN_ID, admission: JSON.parse(row.admission_json), digest: row.digest, signature: row.signature });
  }
  /** Verify an issued admission before presenting it to a purchase flow; a valid-but-unrecorded signature is refused. */
  async verifyIssuedAdmission({ response, wallet, origin, action, sku }) {
    try {
      wallet = address(wallet); origin = originOf(origin); actionSku(action, sku); const now = this.#now();
      if (!response || response.ledger !== this.#ledger || response.chainId !== CHAIN_ID || !response.admission || response.admission.wallet !== wallet || response.admission.action !== action || response.admission.sku !== sku) fail('ADMISSION_MISMATCH');
      let digest, signer;
      try { digest = admissionDigest({ ledger: this.#ledger }, response.admission); signer = recoverAddress(digest, response.signature); }
      catch { fail('INVALID_ADMISSION_SIGNATURE'); }
      if (digest !== response.digest || signer !== this.#authority.address.toLowerCase()) fail('INVALID_ADMISSION_SIGNATURE');
      if (BigInt(response.admission.expiry) <= BigInt(now)) fail('ADMISSION_EXPIRED');
      const policy = await this.#policy(now); this.#availability(policy, origin, now);
      if (response.admission.rulesHash !== this.#rulesHash || response.admission.termsHash !== policy.termsHash.toLowerCase() || response.admission.policyHash !== policy.policyHash) fail('POLICY_CHANGED');
      const stored = this.#store.quoteByDigest(digest);
      if (!stored || stored.wallet !== wallet || stored.action !== action || stored.sku !== sku || stored.expiry <= now) fail('ADMISSION_NOT_ISSUED');
      return true;
    } catch (e) { translate(e); }
  }
  /** Called by the trusted finalized-chain indexer; `useEvidence` is hashed, not retained. */
  recordAdmissionUse({ digest, useEvidence }) {
    try {
      if (!isHex(digest, 32) || typeof useEvidence !== 'string' || !useEvidence) fail('INVALID_ARGUMENT');
      if (!this.#store.quoteByDigest(digest)) fail('ADMISSION_NOT_ISSUED');
      return this.#store.recordUse(digest, useEvidence);
    } catch (e) { translate(e); }
  }
}

export { AdmissionStore } from './store.mjs';
export { recoverAddress, personalMessageDigest } from './secp256k1.mjs';
