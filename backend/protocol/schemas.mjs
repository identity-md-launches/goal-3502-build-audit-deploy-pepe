// JSON request/response/error schemas (JSON Schema draft 2020-12 subset) and a minimal validator
// for that subset: type, required, properties, additionalProperties:false, enum, pattern, items, const.
import { fail } from './hashing.mjs';

const H32 = { type: 'string', pattern: '^0x[0-9a-f]{64}$' };
const ADDR = { type: 'string', pattern: '^0x[0-9a-f]{40}$' };
const UINT = { type: 'string', pattern: '^(0|[1-9][0-9]{0,77})$' };
const SIG = { type: 'string', pattern: '^0x[0-9a-f]{130}$' };
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const ADMISSION = obj({ wallet: ADDR, action: { type: 'integer', enum: [1, 2, 3] }, sku: { type: 'integer' }, epoch: UINT, nonce: UINT, expiry: UINT, rulesHash: H32, termsHash: H32, policyHash: H32, seedCommitment: H32 });
const SCORE = obj({ wallet: ADDR, sessionId: H32, epoch: UINT, distanceMeters: UINT, royal: { type: 'boolean' }, seedCommitment: H32, rulesHash: H32, replayHash: H32, expiry: UINT });
const EVENT = obj({ seq: { type: 'integer' }, tick: { type: 'integer' }, action: { type: 'string', enum: ['jump_start', 'jump_end', 'duck_start', 'duck_end'] } });

export const ERROR_CODES = Object.freeze(['INVALID_ARGUMENT', 'UNAUTHENTICATED', 'WRONG_CHAIN', 'NOT_ELIGIBLE', 'ENTRY_CLOSED', 'EXPIRED', 'NONCE_USED', 'NOT_FOUND', 'SESSION_NOT_LIVE', 'STALE_GENERATION', 'INPUT_ORDER', 'INPUT_CONFLICT', 'INPUT_STATE', 'SEED_NOT_READY', 'REPLAY_MISMATCH', 'DEADLINE_PASSED', 'ALREADY_SETTLED', 'RATE_LIMITED', 'INTERNAL']);
export const SCHEMAS = Object.freeze({
  error: obj({ error: obj({ code: { type: 'string', enum: ERROR_CODES }, message: { type: 'string' }, requestId: { type: 'string' } }, ['code', 'message']) }),
  walletAuthRequest: obj({ wallet: ADDR, chainId: { const: 1 }, nonce: { type: 'string', pattern: '^[0-9a-f]{32}$' }, issuedAt: UINT, message: { type: 'string' }, signature: SIG }),
  admissionRequest: obj({ wallet: ADDR, action: { type: 'integer', enum: [1, 2, 3] }, sku: { type: 'integer' }, termsHash: H32, policyHash: H32 }),
  admissionResponse: obj({ ledger: ADDR, chainId: { const: 1 }, admission: ADMISSION, digest: H32, signature: SIG }),
  sessionOpenRequest: obj({ sessionId: H32, wallet: ADDR, requestId: { type: 'string' } }),
  sessionOpenResponse: obj({ sessionId: H32, entryId: UINT, generation: { type: 'integer' }, seedStatus: { type: 'string', enum: ['pending_finality', 'ready'] }, snapshot: { type: 'object' } }),
  inputBatchRequest: obj({ sessionId: H32, generation: { type: 'integer' }, events: { type: 'array', items: EVENT } }),
  inputBatchResponse: obj({ lastSeq: { type: 'integer' }, ackSeq: { type: 'integer' }, ackTick: { type: 'integer' } }),
  replayResponse: obj({ sessionId: H32, replayHash: H32, rulesHash: H32, seedEvidence: { type: 'object' }, events: { type: 'array', items: { type: 'object' } }, distanceMeters: UINT }),
  scoreAttestation: obj({ score: SCORE, digest: H32, authoritySignature: SIG, replaySignature: SIG }),
  leaderboardRead: obj({ epoch: UINT, ranking: { type: 'string', enum: ['paid', 'practice'] }, entries: { type: 'array', items: obj({ rank: { type: 'integer' }, entryId: UINT, wallet: ADDR, distanceMeters: UINT, royal: { type: 'boolean' } }) } }),
  settlementRead: obj({ epoch: UINT, status: { type: 'string', enum: ['open', 'closed', 'settled', 'rolled_over'] }, jackpot: UINT, winnerEntryId: { type: ['string', 'null'] }, winner: { type: ['string', 'null'] }, txHash: { type: ['string', 'null'] } }),
});
const typeOk = (t, v) => t === 'integer' ? Number.isSafeInteger(v) : t === 'null' ? v === null : t === 'array' ? Array.isArray(v) : t === 'object' ? (v !== null && typeof v === 'object' && !Array.isArray(v)) : typeof v === t;
export function validate(schema, value, path = '$') {
  if ('const' in schema && value !== schema.const) fail('SCHEMA', `${path} const`);
  if (schema.type && ![].concat(schema.type).some(t => typeOk(t, value))) fail('SCHEMA', `${path} type`);
  if (schema.enum && !schema.enum.includes(value)) fail('SCHEMA', `${path} enum`);
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) fail('SCHEMA', `${path} pattern`);
  if (schema.items && Array.isArray(value)) value.forEach((x, i) => validate(schema.items, x, `${path}[${i}]`));
  if (schema.properties && typeOk('object', value)) {
    for (const k of schema.required ?? []) if (!(k in value)) fail('SCHEMA', `${path}.${k} required`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties[k]) validate(schema.properties[k], v, `${path}.${k}`);
      else if (schema.additionalProperties === false) fail('SCHEMA', `${path}.${k} unexpected`);
    }
  }
  return true;
}
