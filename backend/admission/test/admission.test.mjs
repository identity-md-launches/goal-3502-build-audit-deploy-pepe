import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { test } from 'node:test';
import { AdmissionError, AdmissionService, personalMessageDigest, recoverAddress } from '../index.mjs';
import { signDigestForTestOnly } from '../secp256k1.mjs';

const ROOT = 'test/scratch/admission';
const ORIGIN = 'https://peperun.imd.site';
const LEDGER = '0x1111111111111111111111111111111111111111';
const RULES = '0x' + '44'.repeat(32);
const WALLET_KEY = '0x' + '00'.repeat(31) + '01';
const AUTHORITY_KEY = '0x' + '00'.repeat(31) + '02';
const DIGEST = '0x' + '33'.repeat(32);
const WALLET = recoverAddress(DIGEST, signDigestForTestOnly(WALLET_KEY, DIGEST));
const AUTHORITY = recoverAddress(DIGEST, signDigestForTestOnly(AUTHORITY_KEY, DIGEST));
const start = Math.floor(Date.UTC(2026, 10, 30, 12, 0, 0) / 1000); // Monday in a well-open weekly epoch
const code = (expected) => (error) => error instanceof AdmissionError && error.code === expected;

function policy(now, patch = {}) {
  return {
    policyId: 'pepe-run-production-policy', operator: 'operator-provisioned-by-owner', version: '2026-11-a', status: 'approved', provisionedAt: now - 1, approvedAt: now - 1, expiresAt: now + 86400,
    allowedOrigins: [ORIGIN], jurisdictions: ['DE', 'US'], eligibility: { minAge: 18, requiredAssessments: ['age', 'location', 'sanctions'] },
    termsHash: '0x' + '11'.repeat(32), privacyHash: '0x' + '22'.repeat(32),
    pepeRightsEvidence: { reference: 'owner-provisioned-rights-record', hash: '0x' + '55'.repeat(32), status: 'approved', approvedAt: now - 1, expiresAt: now + 86400 },
    securityApproval: { reference: 'owner-provisioned-security-record', hash: '0x' + '66'.repeat(32), status: 'approved', approvedAt: now - 1, expiresAt: now + 86400 },
    royal: { samePaidRanking: true, expiresWeekly: true, advantageDisclosureHash: '0x' + '77'.repeat(32) }, ...patch,
  };
}
function fixture(name, { now = start, provider = undefined, policyRef = undefined, authority = undefined } = {}) {
  mkdirSync(ROOT, { recursive: true }); const file = `${ROOT}/${name}.sqlite`; rmSync(file, { force: true });
  let time = now, current = policy(time); const evidence = provider ?? {
    async assess() { return { decision: 'approved', providerId: 'external-kyc-provider', assessmentId: 'assessment-opaque-reference', evidenceHash: '0x' + '88'.repeat(32), expiresAt: time + 3600, assessments: { age: 'approved', location: 'approved', sanctions: 'approved' }, ageAtLeast: 18, jurisdiction: 'DE' }; },
    async verify() { return true; },
  };
  const signer = authority ?? { role: 'admission-authority', address: AUTHORITY, async sign(d) { return signDigestForTestOnly(AUTHORITY_KEY, d); } };
  const service = new AdmissionService({ databasePath: file, ledger: LEDGER, rulesHash: RULES, authority: signer, policySource: policyRef ?? { async getCurrentPolicy() { return current; } }, evidenceProvider: evidence, clock: () => time, randomBytes: (size) => Buffer.alloc(size, ++fixture.counter) });
  return { service, setTime: (v) => { time = v; }, setPolicy: (v) => { current = v; }, getPolicy: () => current };
}
fixture.counter = 0;
async function challengeAndProof(f, input = { wallet: WALLET, origin: ORIGIN, action: 1, sku: 0 }) {
  const c = await f.service.requestChallenge(input);
  return { c, signature: signDigestForTestOnly(WALLET_KEY, personalMessageDigest(c.message)) };
}

test('issues a wallet/action/origin-bound quote and verifies it against durable issuance', async (t) => {
  const f = fixture('happy'); t.after(() => f.service.close());
  const { c, signature } = await challengeAndProof(f);
  const quote = await f.service.requestAdmission({ challengeId: c.id, nonce: c.nonce, signature, claims: { browserCheckbox: true } });
  assert.equal(quote.chainId, 1); assert.equal(quote.admission.wallet, WALLET); assert.equal(quote.admission.action, 1); assert.equal(quote.admission.sku, 0);
  assert.match(quote.admission.seedCommitment, /^0x[0-9a-f]{64}$/); assert.notEqual(quote.admission.seedCommitment, '0x' + '00'.repeat(32));
  assert.equal(await f.service.verifyIssuedAdmission({ response: quote, wallet: WALLET, origin: ORIGIN, action: 1, sku: 0 }), true);
});

test('rejects direct forged admissions, wrong authority signatures, chain, origin, wallet, and SKU', async (t) => {
  const f = fixture('bindings'); t.after(() => f.service.close()); const { c, signature } = await challengeAndProof(f);
  await assert.rejects(f.service.requestAdmission({ challengeId: c.id, nonce: c.nonce, signature: signDigestForTestOnly(AUTHORITY_KEY, personalMessageDigest(c.message)) }), code('WALLET_SIGNATURE_MISMATCH'));
  const quote = await f.service.requestAdmission({ challengeId: c.id, nonce: c.nonce, signature });
  const forged = { ...quote, signature: signDigestForTestOnly(WALLET_KEY, quote.digest) };
  await assert.rejects(f.service.verifyIssuedAdmission({ response: forged, wallet: WALLET, origin: ORIGIN, action: 1, sku: 0 }), code('INVALID_ADMISSION_SIGNATURE'));
  await assert.rejects(f.service.verifyIssuedAdmission({ response: { ...quote, chainId: 2 }, wallet: WALLET, origin: ORIGIN, action: 1, sku: 0 }), code('ADMISSION_MISMATCH'));
  await assert.rejects(f.service.verifyIssuedAdmission({ response: quote, wallet: AUTHORITY, origin: ORIGIN, action: 1, sku: 0 }), code('ADMISSION_MISMATCH'));
  await assert.rejects(f.service.verifyIssuedAdmission({ response: quote, wallet: WALLET, origin: 'https://evil.example', action: 1, sku: 0 }), code('ORIGIN_NOT_APPROVED'));
  await assert.rejects(f.service.verifyIssuedAdmission({ response: quote, wallet: WALLET, origin: ORIGIN, action: 2, sku: 1 }), code('ADMISSION_MISMATCH'));
  await assert.rejects(f.service.requestChallenge({ wallet: WALLET, origin: ORIGIN, action: 1, sku: 21 }), code('ACTION_SKU_MISMATCH'));
});

test('single-use challenge retries and concurrent attempts return the same stored commitment; use is idempotent only for identical finalized evidence', async (t) => {
  const f = fixture('replay'); t.after(() => f.service.close()); const { c, signature } = await challengeAndProof(f);
  const [a, b] = await Promise.all([f.service.requestAdmission({ challengeId: c.id, nonce: c.nonce, signature }), f.service.requestAdmission({ challengeId: c.id, nonce: c.nonce, signature })]);
  assert.equal(a.digest, b.digest); assert.equal(a.admission.seedCommitment, b.admission.seedCommitment);
  const c2 = await challengeAndProof(f); const again = await f.service.requestAdmission({ challengeId: c2.c.id, nonce: c2.c.nonce, signature: c2.signature });
  assert.equal(again.admission.seedCommitment, a.admission.seedCommitment);
  assert.deepEqual(f.service.recordAdmissionUse({ digest: a.digest, useEvidence: 'finalized:1:0xabc' }), { duplicate: false, usedAt: start });
  assert.deepEqual(f.service.recordAdmissionUse({ digest: a.digest, useEvidence: 'finalized:1:0xabc' }), { duplicate: true, usedAt: start });
  assert.throws(() => f.service.recordAdmissionUse({ digest: a.digest, useEvidence: 'finalized:1:0xdef' }), code('ADMISSION_USED'));
});

test('enforces exact expiry and finality/play boundaries', async (t) => {
  const f = fixture('time'); t.after(() => f.service.close()); const { c, signature } = await challengeAndProof(f); f.setTime(c.expiry);
  await assert.rejects(f.service.requestAdmission({ challengeId: c.id, nonce: c.nonce, signature }), code('CHALLENGE_EXPIRED'));
  // Sunday 19:30 UTC exactly: entry is closed, and a game cannot have its required finality/play runway.
  const cutoff = Math.floor(Date.UTC(2026, 11, 6, 19, 30, 0) / 1000); f.setTime(cutoff); f.setPolicy(policy(cutoff)); const late = await challengeAndProof(f);
  await assert.rejects(f.service.requestAdmission({ challengeId: late.c.id, nonce: late.c.nonce, signature: late.signature }), code('INSUFFICIENT_PLAY_WINDOW'));
});

test('denies absent evidence, explicitly reports unavailable providers, authority mismatch, and policy changes', async (t) => {
  const denied = fixture('denied', { provider: { async assess() { return { decision: 'approved', providerId: 'x', assessmentId: 'y', evidenceHash: '0x' + '99'.repeat(32), expiresAt: start + 600, assessments: { age: 'approved', location: 'approved', sanctions: 'approved' }, ageAtLeast: 18, jurisdiction: 'DE' }; }, async verify() { return false; } } });
  t.after(() => denied.service.close()); const dp = await challengeAndProof(denied); await assert.rejects(denied.service.requestAdmission({ challengeId: dp.c.id, nonce: dp.c.nonce, signature: dp.signature }), code('EVIDENCE_DENIED'));
  const down = fixture('down', { provider: { async assess() { throw new Error('provider down'); }, async verify() { return true; } } });
  t.after(() => down.service.close()); const up = await challengeAndProof(down); await assert.rejects(down.service.requestAdmission({ challengeId: up.c.id, nonce: up.c.nonce, signature: up.signature }), code('EVIDENCE_UNAVAILABLE'));
  const badAuthority = fixture('bad-authority', { authority: { role: 'admission-authority', address: WALLET, async sign(d) { return signDigestForTestOnly(AUTHORITY_KEY, d); } } });
  t.after(() => badAuthority.service.close()); const ap = await challengeAndProof(badAuthority); await assert.rejects(badAuthority.service.requestAdmission({ challengeId: ap.c.id, nonce: ap.c.nonce, signature: ap.signature }), code('AUTHORITY_SIGNATURE_MISMATCH'));
  const changed = fixture('changed'); t.after(() => changed.service.close()); const cp = await challengeAndProof(changed); const q = await changed.service.requestAdmission({ challengeId: cp.c.id, nonce: cp.c.nonce, signature: cp.signature });
  changed.setPolicy(policy(start, { termsHash: '0x' + 'aa'.repeat(32) }));
  await assert.rejects(changed.service.verifyIssuedAdmission({ response: q, wallet: WALLET, origin: ORIGIN, action: 1, sku: 0 }), code('POLICY_CHANGED'));
});
