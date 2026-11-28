import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { SessionStore, canonicalJSON, purchaseKey } from '../index.mjs';
// Synthetic test fixtures only; production requires the deployed purchase contract.
const hash = c => '0x' + c.repeat(64);
const wallet = '0x' + 'a'.repeat(40);
const contract = '0x' + 'b'.repeat(40);
const options = { purchaseContract: contract, graceMs: 1000, leaseMs: 100 };
const purchase = (n = 0) => ({ chainId: 1, contract, txHash: hash('1'), logIndex: n, blockHash: hash('2'), blockNumber: 100, wallet, epoch: '7', royal: true, royalEvidence: { epoch: '7', blockHash: hash('2') }, finality: { tag: 'finalized', blockNumber: 110, blockHash: hash('3') } });
const claim = (n = 0, id = 'run') => ({ entryKey: purchaseKey(purchase(n)), sessionId: id, wallet, epoch: '7', seedCommitment: hash('4'), rulesVersion: 'runner-v1', initialCheckpoint: { distanceMm: 0, lives: 2 } });
const input = { seq: 1, tick: 1, action: 'jump' };
const error = code => e => e.code === code;
function fixture(t) {
  mkdirSync('test/scratch', { recursive: true });
  const dir = mkdtempSync('test/scratch/session-store-');
  const path = join(dir, 'paid.sqlite');
  let now = 1000;
  let store = new SessionStore(path, { ...options, clock: () => now });
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  return { path, get s() { return store; }, time(v) { now = v; }, restart() { store.close(); store = new SessionStore(path, { ...options, clock: () => now }); }, run() { store.registerPurchase(purchase()); return store.claim(claim()); } };
}
test('restart preserves purchase, Royal, ordered inputs, checkpoint and terminal evidence', t => {
  const f = fixture(t); f.run();
  f.s.appendInputs('run', 1, [input]);
  f.s.checkpoint('run','ack-1',{ generation:1, tick:1, seq:1, checkpoint:{ distanceMm:100, lives:2 } });
  const before = f.s.exportEvidence('run'); f.restart();
  assert.deepEqual(f.s.exportEvidence('run'), before);
  assert.equal(f.s.getSession('run').royal, true);
  const final = f.s.finish('run','finish',{ generation:1,distanceMm:100,reason:'collision',evidence:{ collisionTick:1 } });
  assert.equal(final.state,'finished');
  const transcript = f.s.exportEvidence('run');
  const hasher = createHash('sha256').update(canonicalJSON(transcript.replayHeader,524288)+'\n');
  for (const i of transcript.inputs) hasher.update(canonicalJSON(i)+'\n');
  assert.equal(final.replay_digest,'0x'+hasher.digest('hex'));
  f.restart(); assert.equal(f.s.getSession('run').replay_digest,final.replay_digest);
});
test('duplicate purchases and claims cannot mutate or reuse an entry', t => {
  const f = fixture(t); f.run();
  assert.equal(f.s.registerPurchase(purchase()).entry_key,claim().entryKey);
  assert.equal(f.s.claim(claim()).id,'run');
  assert.throws(()=>f.s.claim(claim(0,'other')),error('ENTRY_USED'));
  assert.throws(()=>f.s.claim({...claim(),rulesVersion:'v2'}),error('CLAIM_CONFLICT'));
  assert.throws(()=>f.s.registerPurchase({...purchase(),blockHash:hash('9')}),error('PURCHASE_CONFLICT'));
  assert.throws(()=>f.s.registerPurchase({...purchase(),royal:false}),error('PURCHASE_CONFLICT'));
  assert.throws(()=>f.s.registerPurchase({...purchase(),chainId:2}),error('WRONG_CHAIN'));
  assert.throws(()=>f.s.registerPurchase({...purchase(),contract:wallet}),error('WRONG_CONTRACT'));
  assert.throws(()=>f.s.registerPurchase({...purchase(),finality:{tag:'confirmed'}}),error('FINALITY_REQUIRED'));
});
test('two workers concurrently claim one entry: exactly one durable winner', async t => {
  const f = fixture(t); f.s.registerPurchase(purchase());
  const barrier = new SharedArrayBuffer(4);
  const workers = ['left','right'].map(id => new Worker(new URL('./claim-worker.mjs',import.meta.url), { workerData:{ path:f.path,options,claim:claim(0,id),barrier } }));
  const outcomes = workers.map(w => new Promise((resolve,reject) => {
    w.on('error',reject); w.on('message',m => { if (!m.ready) resolve(m); });
  }));
  await Promise.all(workers.map(w => new Promise((resolve,reject) => { w.on('message',m => {if(m.ready)resolve();}); w.on('error',reject); })));
  Atomics.store(new Int32Array(barrier),0,1); Atomics.notify(new Int32Array(barrier),0,2);
  const results = await Promise.all(outcomes);
  await Promise.all(workers.map(w => new Promise(resolve => { if(w.threadId === -1) resolve(); else w.on('exit',resolve); })));
  assert.equal(results.filter(x=>x.session).length,1);
  assert.equal(results.filter(x=>x.code==='ENTRY_USED').length,1);
  f.restart(); assert.equal(f.s.getSession(results.find(x=>x.session).session).entry_key,claim().entryKey);
});
test('duplicate inputs, gaps, conflicts, batch rollback and no rewind', t => {
  const f = fixture(t); f.run();
  f.s.appendInputs('run',1,[input]); f.s.appendInputs('run',1,[input]);
  assert.equal(f.s.exportEvidence('run').inputs.length,1);
  assert.throws(()=>f.s.appendInputs('run',1,[{...input,action:'duck_start'}]),error('INPUT_CONFLICT'));
  assert.throws(()=>f.s.appendInputs('run',1,[{seq:2,tick:2,action:'jump'},{seq:4,tick:3,action:'jump'}]),error('INPUT_ORDER'));
  assert.equal(f.s.exportEvidence('run').inputs.length,1);
  const payload = {generation:1,tick:1,seq:1,checkpoint:{x:1}};
  const response = f.s.checkpoint('run','ack',payload);
  assert.deepEqual(f.s.checkpoint('run','ack',payload),response);
  assert.throws(()=>f.s.checkpoint('run','ack',{...payload,tick:2}),error('IDEMPOTENCY_CONFLICT'));
  assert.throws(()=>f.s.checkpoint('run','rewind',{...payload,tick:0}),error('ACK_ORDER'));
  assert.throws(()=>f.s.appendInputs('run',1,[{seq:2,tick:1,action:'jump'}]),error('INPUT_ORDER'));
  assert.throws(()=>f.s.checkpoint('run','rewrite',{...payload,checkpoint:{x:2}}),error('CHECKPOINT_CONFLICT'));
});
test('one reconnect preserves progress, fences old writers and cannot extend grace', t => {
  const f = fixture(t); f.run(); f.s.appendInputs('run',1,[input]);
  f.s.checkpoint('run','ack',{generation:1,tick:1,seq:1,checkpoint:{x:20}});
  f.time(1050); const d = f.s.disconnect('run','disc',{generation:1});
  f.time(1500); assert.equal(f.s.disconnect('run','disc2',{generation:1}).grace_deadline,d.grace_deadline);
  f.restart(); const r = f.s.reconnect('run','reconnect',{wallet,generation:1});
  assert.equal(r.id,'run'); assert.equal(r.ack_tick,1); assert.deepEqual(r.checkpoint,{x:20}); assert.equal(r.generation,2);
  assert.deepEqual(f.s.reconnect('run','reconnect',{wallet,generation:1}),r);
  assert.throws(()=>f.s.appendInputs('run',1,[{seq:2,tick:2,action:'jump'}]),error('STALE_GENERATION'));
  f.s.appendInputs('run',2,[{seq:2,tick:2,action:'jump'}]);
  assert.equal(f.s.disconnect('run','second',{generation:2}).state,'expired');
});
test('disconnect expires at exact boundary and expiry survives restart', t => {
  const f = fixture(t); f.run(); f.s.disconnect('run','disc',{generation:1});
  f.time(2000); assert.equal(f.s.reconnect('run','late',{wallet,generation:1}).state,'expired');
  const digest = f.s.getSession('run').replay_digest;
  f.restart(); assert.equal(f.s.getSession('run').state,'expired');
  assert.equal(f.s.getSession('run').replay_digest,digest);
  assert.throws(()=>f.s.appendInputs('run',1,[input]),error('NOT_ACTIVE'));
});
test('crash uses persisted lease deadline, not restart time; sweeper is idempotent', t => {
  const f = fixture(t); f.run(); f.time(4000); f.restart();
  const due = f.s.expireDue(); assert.equal(due[0].state,'expired');
  assert.equal(due[0].grace_deadline,2100);
  assert.deepEqual(f.s.expireDue(),[]);
});
test('crash within grace recovers same run and pending inputs', t => {
  const f = fixture(t); f.run(); f.s.appendInputs('run',1,[input]); f.time(1200); f.restart();
  assert.throws(()=>f.s.appendInputs('run',1,[{seq:2,tick:2,action:'jump'}]),error('LEASE_EXPIRED'));
  const r = f.s.reconnect('run','recovery',{wallet,generation:1});
  assert.equal(r.state,'active'); assert.equal(r.ack_seq,0); assert.equal(r.last_seq,1);
  f.s.checkpoint('run','recovered-ack',{generation:2,tick:1,seq:1,checkpoint:{x:1}});
});
test('finished retries, independent attestation, disputes and post-finality reorg', t => {
  const f = fixture(t); f.run();
  const payload = {generation:1,distanceMm:0,reason:'collision',evidence:{}};
  const finished = f.s.finish('run','finish',payload);
  assert.deepEqual(f.s.finish('run','finish',payload),finished);
  assert.equal(f.s.isEligible('run'),false);
  const a = { decision:'accepted',replayDigest:finished.replay_digest,verifierId:'test-verifier',signature:'test-only-signature',evidence:{ verified:true } };
  assert.throws(()=>f.s.recordAttestation('run',{...a,replayDigest:hash('9')}),error('NOT_ATTESTABLE'));
  f.s.recordAttestation('run',a); f.s.recordAttestation('run',a); assert.equal(f.s.isEligible('run'),true);
  assert.throws(()=>f.s.recordAttestation('run',{...a,decision:'rejected'}),error('ATTESTATION_CONFLICT'));
  f.s.openDispute('run','case-1',{reason:'challenge'}); assert.equal(f.s.isEligible('run'),false);
  f.s.openDispute('run','case-1',{reason:'challenge'});
  f.s.markReorg(claim().entryKey,{reason:'canonical block changed'}); f.s.markReorg(claim().entryKey,{});
  assert.equal(f.s.getSession('run').attestation_status,'revoked');
  assert.equal(f.s.getSession('run').replay_digest,finished.replay_digest);
  assert.throws(()=>f.s.claim(claim(0,'new')),error('REORGED'));
  assert.throws(()=>f.s.registerPurchase(purchase()),error('REORGED'));
  f.restart(); const e = f.s.exportEvidence('run');
  assert.equal(e.attestation.decision,'accepted'); assert.equal(e.disputes.length,1); assert.equal(e.purchase.status,'reorged');
});
test('active reorg invalidates without freeing paid entry', t => {
  const f = fixture(t); f.run(); f.s.markReorg(claim().entryKey,{cause:'reorg'});
  assert.equal(f.s.getSession('run').state,'invalidated');
  assert.throws(()=>f.s.appendInputs('run',1,[input]),error('NOT_ACTIVE'));
});
test('policy mismatch and malformed data fail closed', t => {
  const f = fixture(t); f.run();
  assert.throws(()=>new SessionStore(f.path,{...options,graceMs:2000}),error('POLICY_MISMATCH'));
  assert.throws(()=>f.s.claim({...claim(),epoch:7}),error('INVALID_ARGUMENT'));
  assert.throws(()=>canonicalJSON({bad:undefined}),error('INVALID_JSON'));
  assert.throws(()=>canonicalJSON({bad:NaN}),error('INVALID_JSON'));
});
test('clock rollback does not move a committed grace deadline', t => {
  const f = fixture(t); f.run(); f.time(1050); f.s.disconnect('run','disc',{generation:1});
  f.time(900); f.restart();
  assert.equal(f.s.getSession('run').grace_deadline,2050);
  const r = f.s.reconnect('run','retry',{wallet,generation:1}); assert.equal(r.updated_at,1050);
});

test('abrupt process termination retains committed ACK and rolls back unfinished transaction', t => {
  const f = fixture(t); f.run();
  for (const mode of ['committed','uncommitted']) {
    const result = spawnSync('node',[fileURLToPath(new URL('./crash-worker.mjs',import.meta.url)),f.path,mode],{timeout:10000});
    assert.equal(result.status,0,`crash fixture ${mode} failed`);
    f.restart();
    const s = f.s.getSession('run');
    assert.equal(s.ack_tick,1); assert.equal(s.ack_seq,1); assert.deepEqual(s.checkpoint,{x:42});
    assert.equal(f.s.exportEvidence('run').inputs.length,1);
  }
});
test('acknowledgement cannot skip due inputs or acknowledge future inputs', t => {
  const f = fixture(t); f.run();
  f.s.appendInputs('run',1,[input,{seq:2,tick:2,action:'duck_start'}]);
  assert.throws(()=>f.s.checkpoint('run','skip',{generation:1,tick:2,seq:1,checkpoint:{x:1}}),error('ACK_ORDER'));
  assert.throws(()=>f.s.checkpoint('run','future',{generation:1,tick:1,seq:2,checkpoint:{x:1}}),error('ACK_ORDER'));
  assert.throws(()=>f.s.finish('run','premature',{generation:1,distanceMm:0,reason:'collision',evidence:{}}),error('UNACKNOWLEDGED_INPUTS'));
  assert.equal(f.s.getSession('run').ack_tick,0);
});
test('wrong wallet reconnect cannot consume grace or mutate progress', t => {
  const f = fixture(t); f.run(); f.s.disconnect('run','disc',{generation:1});
  assert.throws(()=>f.s.reconnect('run','bad',{wallet:contract,generation:1}),error('WALLET_MISMATCH'));
  assert.equal(f.s.getSession('run').reconnect_used,false);
  assert.equal(f.s.reconnect('run','good',{wallet,generation:1}).state,'active');
});
