import { DatabaseSync } from 'node:sqlite';
import { SessionStore } from '../index.mjs';
const [path, mode] = process.argv.slice(2);
if (mode === 'committed') {
  const store = new SessionStore(path, { purchaseContract:'0x'+'b'.repeat(40),graceMs:1000,leaseMs:100,clock:()=>1000 });
  store.appendInputs('run',1,[{seq:1,tick:1,action:'jump'}]);
  store.checkpoint('run','crash-ack',{generation:1,tick:1,seq:1,checkpoint:{x:42}});
  // Deliberately skip close(): emulate abrupt service termination after durable ACK.
  process.exit(0);
} else {
  const db = new DatabaseSync(path);
  db.exec("BEGIN IMMEDIATE; UPDATE sessions SET ack_tick=999 WHERE id='run';");
  // Uncommitted work must not survive process termination.
  process.exit(0);
}
