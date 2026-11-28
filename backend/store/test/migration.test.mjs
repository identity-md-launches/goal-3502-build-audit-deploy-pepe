import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SessionStore, purchaseKey, SCHEMA_VERSION } from '../index.mjs';
import { SessionStore as V1Store } from './legacy/v1-store.mjs';
// Synthetic fixtures only (no production values).
const hash = c => '0x' + c.repeat(64);
const wallet = '0x' + 'a'.repeat(40), contract = '0x' + 'b'.repeat(40);
const purchase = n => ({ chainId: 1, contract, txHash: hash('1'), logIndex: n, blockHash: hash('2'), blockNumber: 100, wallet, epoch: '7', royal: false, royalEvidence: { none: true }, finality: { tag: 'finalized', blockNumber: 110, blockHash: hash('3') } });
const claim = (n, id) => ({ entryKey: purchaseKey(purchase(n)), sessionId: id, wallet, epoch: '7', seedCommitment: hash('4'), rulesVersion: 'peperun-physics/1', initialCheckpoint: { distanceMm: 0, lives: 1 } });
// Pinned digest of session 'legacy-finished', produced by the frozen v1 store (commit c37a478).
const V1_GOLDEN_DIGEST = '0x954fe255a821756638225efa83c2c2ca5d7037425ef0627247f12cf00b97931d';
function setup(t) {
  mkdirSync('test/scratch', { recursive: true });
  const dir = mkdtempSync('test/scratch/store-migration-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = 1000;
  const opts = { purchaseContract: contract, graceMs: 1000, leaseMs: 50000, clock: () => now };
  return { path: join(dir, 'paid.sqlite'), opts, tick(v) { now = v; } };
}
test('v1 database migrates to v2 once, preserving legacy evidence and digests across restarts', t => {
  const f = setup(t);
  const v1 = new V1Store(f.path, f.opts);
  v1.registerPurchase(purchase(0)); v1.claim(claim(0, 'legacy-finished'));
  v1.appendInputs('legacy-finished', 1, [{ seq: 1, tick: 10, action: 'jump' }, { seq: 2, tick: 80, action: 'duck_start' }, { seq: 3, tick: 95, action: 'duck_end' }]);
  v1.checkpoint('legacy-finished', 'ack', { generation: 1, tick: 95, seq: 3, checkpoint: { distanceMm: 900, lives: 1 } });
  const done = v1.finish('legacy-finished', 'fin', { generation: 1, distanceMm: 30057, reason: 'collision', evidence: { tick: 251 } });
  v1.registerPurchase(purchase(1)); v1.claim(claim(1, 'legacy-live'));
  v1.appendInputs('legacy-live', 1, [{ seq: 1, tick: 5, action: 'jump' }]);
  assert.throws(() => v1.appendInputs('legacy-live', 1, [{ seq: 2, tick: 6, action: 'jump_start' }]), e => e.code === 'INVALID_ARGUMENT');
  const beforeFinished = v1.exportEvidence('legacy-finished');
  const beforeLive = v1.exportEvidence('legacy-live');
  v1.close();
  assert.equal(done.replay_digest, V1_GOLDEN_DIGEST);

  let s = new SessionStore(f.path, f.opts);
  const db = new DatabaseSync(f.path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare("SELECT value FROM store_meta WHERE key='input_encoding'").get().value, 'held-events/2');
  db.close();
  assert.deepEqual(s.exportEvidence('legacy-finished'), beforeFinished);
  assert.deepEqual(s.exportEvidence('legacy-live'), beforeLive);
  // Legacy session continues with explicit v2 events; old rows untouched.
  s.appendInputs('legacy-live', 1, [{ seq: 2, tick: 20, action: 'jump_start' }, { seq: 3, tick: 32, action: 'jump_end' }]);
  s.close(); s = new SessionStore(f.path, f.opts); // restart: migration does not run twice
  assert.deepEqual(s.exportEvidence('legacy-live').inputs, [
    { seq: 1, tick: 5, action: 'jump' }, { seq: 2, tick: 20, action: 'jump_start' }, { seq: 3, tick: 32, action: 'jump_end' }]);
  assert.deepEqual(s.exportEvidence('legacy-finished'), beforeFinished);
  assert.equal(s.getSession('legacy-finished').replay_digest, done.replay_digest);
  assert.throws(() => s.appendInputs('legacy-live', 1, [{ seq: 4, tick: 40, action: 'hover' }]), e => e.code === 'INVALID_ARGUMENT');
  s.close();
});
test('fresh database is created at v2 and newer schemas are refused', t => {
  const f = setup(t);
  const s = new SessionStore(f.path, f.opts);
  s.registerPurchase(purchase(0)); s.claim(claim(0, 'fresh'));
  s.appendInputs('fresh', 1, [{ seq: 1, tick: 3, action: 'jump_start' }, { seq: 2, tick: 9, action: 'jump_end' }]);
  s.close();
  const db = new DatabaseSync(f.path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  db.exec('PRAGMA user_version=3'); db.close();
  assert.throws(() => new SessionStore(f.path, f.opts), e => e.code === 'NEWER_SCHEMA');
});
test('v2 store refuses to be opened by the frozen v1 code', t => {
  const f = setup(t);
  new SessionStore(f.path, f.opts).close();
  assert.throws(() => new V1Store(f.path, f.opts), e => e.code === 'NEWER_SCHEMA');
});
