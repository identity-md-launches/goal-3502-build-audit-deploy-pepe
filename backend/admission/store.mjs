import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export class AdmissionStoreError extends Error {
  constructor(code, message = code) { super(message); this.name = 'AdmissionStoreError'; this.code = code; }
}
const fail = (code, message) => { throw new AdmissionStoreError(code, message); };
const text = (v, max = 8192) => { if (typeof v !== 'string' || !v || v.length > max) fail('INVALID_ARGUMENT'); return v; };
const hash = (v) => createHash('sha256').update(v).digest('hex');

/** Durable, deliberately narrow storage for wallet challenges and admission quotes. */
export class AdmissionStore {
  #db; #clock;
  constructor(path, { clock = () => Math.floor(Date.now() / 1000) } = {}) {
    if (!path || path === ':memory:' || typeof clock !== 'function') fail('DURABLE_PATH_REQUIRED');
    this.#clock = clock; this.#db = new DatabaseSync(path);
    this.#db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS admission_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS admission_challenges(
        id TEXT PRIMARY KEY, nonce_hash TEXT NOT NULL, wallet TEXT NOT NULL, origin TEXT NOT NULL,
        action INTEGER NOT NULL, sku INTEGER NOT NULL, issued_at INTEGER NOT NULL, expiry INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('open','consumed','expired')), proof_hash TEXT, quote_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admission_quotes(
        id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, challenge_id TEXT NOT NULL UNIQUE,
        wallet TEXT NOT NULL, action INTEGER NOT NULL, sku INTEGER NOT NULL, epoch TEXT NOT NULL,
        policy_hash TEXT NOT NULL, terms_hash TEXT NOT NULL, rules_hash TEXT NOT NULL,
        evidence_provider TEXT NOT NULL, evidence_reference TEXT NOT NULL, evidence_hash TEXT NOT NULL, evidence_expiry INTEGER NOT NULL,
        seed_commitment TEXT NOT NULL, seed_secret TEXT NOT NULL, admission_json TEXT NOT NULL,
        digest TEXT, signature TEXT, state TEXT NOT NULL CHECK(state IN ('signing','signed','failed')),
        created_at INTEGER NOT NULL, expiry INTEGER NOT NULL, failure_code TEXT,
        FOREIGN KEY(challenge_id) REFERENCES admission_challenges(id)
      );
      CREATE INDEX IF NOT EXISTS admission_quotes_scope ON admission_quotes(scope_key, state, expiry);
      CREATE TABLE IF NOT EXISTS admission_uses(
        digest TEXT PRIMARY KEY, use_hash TEXT NOT NULL, used_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admission_rate_windows(
        bucket TEXT PRIMARY KEY, used INTEGER NOT NULL, reset_at INTEGER NOT NULL
      );`);
  }
  close() { this.#db.close(); }
  #one(sql, ...values) { return this.#db.prepare(sql).get(...values); }
  #run(sql, ...values) { return this.#db.prepare(sql).run(...values); }
  #tx(fn) { this.#db.exec('BEGIN IMMEDIATE'); try { const v = fn(); this.#db.exec('COMMIT'); return v; } catch (e) { this.#db.exec('ROLLBACK'); throw e; } }
  now() { const n = this.#clock(); if (!Number.isSafeInteger(n) || n < 0) fail('INVALID_CLOCK'); return n; }
  rateLimit(bucket, limit, windowSeconds) {
    text(bucket, 512); if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowSeconds) || windowSeconds < 1) fail('INVALID_ARGUMENT');
    return this.#tx(() => {
      const now = this.now(), old = this.#one('SELECT * FROM admission_rate_windows WHERE bucket=?', bucket);
      if (!old || old.reset_at <= now) { this.#run('INSERT OR REPLACE INTO admission_rate_windows VALUES (?,?,?)', bucket, 1, now + windowSeconds); return; }
      if (old.used >= limit) fail('RATE_LIMITED'); this.#run('UPDATE admission_rate_windows SET used=used+1 WHERE bucket=?', bucket);
    });
  }
  createChallenge(c) {
    return this.#tx(() => {
      const now = this.now();
      this.#run('INSERT INTO admission_challenges VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', c.id, hash(c.nonce), c.wallet, c.origin, c.action, c.sku, c.issuedAt, c.expiry, 'open', null, null, now);
      return { ...c, state: 'open' };
    });
  }
  getChallenge(id) { const row = this.#one('SELECT * FROM admission_challenges WHERE id=?', text(id)); if (!row) fail('CHALLENGE_NOT_FOUND'); return row; }
  /** Atomically consumes the proof and reserves/returns one quote for a wallet/action/SKU/epoch scope. */
  reserveQuote({ challengeId, nonce, proof, scopeKey, quote }) {
    return this.#tx(() => {
      const now = this.now(), c = this.#one('SELECT * FROM admission_challenges WHERE id=?', challengeId);
      if (!c) fail('CHALLENGE_NOT_FOUND');
      if (c.nonce_hash !== hash(nonce)) fail('CHALLENGE_MISMATCH');
      const proofHash = hash(proof);
      if (c.expiry <= now) { if (c.state === 'open') this.#run("UPDATE admission_challenges SET state='expired' WHERE id=?", challengeId); fail('CHALLENGE_EXPIRED'); }
      if (c.state === 'consumed') {
        if (c.proof_hash !== proofHash) fail('CHALLENGE_REPLAY');
        return this.#one('SELECT * FROM admission_quotes WHERE id=?', c.quote_id);
      }
      if (c.state !== 'open') fail('CHALLENGE_EXPIRED');
      const current = this.#one("SELECT * FROM admission_quotes WHERE scope_key=? AND state IN ('signing','signed') AND expiry>? ORDER BY created_at DESC LIMIT 1", scopeKey, now);
      if (current) {
        this.#run("UPDATE admission_challenges SET state='consumed',proof_hash=?,quote_id=? WHERE id=?", proofHash, current.id, challengeId);
        return current;
      }
      this.#run("UPDATE admission_challenges SET state='consumed',proof_hash=?,quote_id=? WHERE id=?", proofHash, quote.id, challengeId);
      this.#run('INSERT INTO admission_quotes VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', quote.id, scopeKey, challengeId,
        quote.wallet, quote.action, quote.sku, quote.epoch, quote.policyHash, quote.termsHash, quote.rulesHash,
        quote.evidenceProvider, quote.evidenceReference, quote.evidenceHash, quote.evidenceExpiry,
        quote.seedCommitment, quote.seedSecret, quote.admissionJson, null, null, 'signing', now, quote.expiry, null);
      return this.#one('SELECT * FROM admission_quotes WHERE id=?', quote.id);
    });
  }
  completeQuote(id, { digest, signature }) {
    return this.#tx(() => {
      const q = this.#one('SELECT * FROM admission_quotes WHERE id=?', id); if (!q) fail('QUOTE_NOT_FOUND');
      if (q.state === 'signed') return q;
      if (q.state !== 'signing') fail('QUOTE_FAILED');
      this.#run("UPDATE admission_quotes SET digest=?,signature=?,state='signed' WHERE id=?", digest, signature, id);
      return this.#one('SELECT * FROM admission_quotes WHERE id=?', id);
    });
  }
  failQuote(id, code) { this.#tx(() => this.#run("UPDATE admission_quotes SET state='failed',failure_code=? WHERE id=? AND state='signing'", text(code, 128), id)); }
  quote(id) { const q = this.#one('SELECT * FROM admission_quotes WHERE id=?', text(id)); if (!q) fail('QUOTE_NOT_FOUND'); return q; }
  quoteByDigest(digest) { return this.#one("SELECT * FROM admission_quotes WHERE digest=? AND state='signed'", text(digest, 66)) ?? null; }
  recordUse(digest, useEvidence) {
    return this.#tx(() => {
      const now = this.now(), useHash = hash(useEvidence), old = this.#one('SELECT * FROM admission_uses WHERE digest=?', digest);
      if (old) { if (old.use_hash !== useHash) fail('ADMISSION_USED'); return { duplicate: true, usedAt: old.used_at }; }
      this.#run('INSERT INTO admission_uses VALUES (?,?,?)', digest, useHash, now); return { duplicate: false, usedAt: now };
    });
  }
}
