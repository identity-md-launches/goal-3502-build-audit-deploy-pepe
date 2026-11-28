import { parentPort, workerData } from 'node:worker_threads';
import { SessionStore } from '../index.mjs';
const { path, options, claim, barrier } = workerData;
const store = new SessionStore(path, options);
parentPort.postMessage({ ready: true });
Atomics.wait(new Int32Array(barrier), 0, 0);
try { parentPort.postMessage({ session: store.claim(claim).id }); }
catch (error) { parentPort.postMessage({ code: error.code }); }
finally { store.close(); }
