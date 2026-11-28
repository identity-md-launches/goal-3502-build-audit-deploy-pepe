# PEPE RUN admission service

`backend/admission` is the wallet-bound server-side gate for every paid action. It is not used for free local practice, which requires no wallet and has separate rankings.

## Public interface

`new AdmissionService({databasePath, ledger, rulesHash, authority, policySource, evidenceProvider, clock?, randomBytes?, challengeTtlS?, quoteTtlS?, minFinalityWindowS?, minPlayWindowS?, rateLimit?})`

Required production adapters are deliberately supplied by the deployer:

- `authority`: `{role: 'admission-authority', address, sign(digest)}`. It must be an HSM/KMS/wallet adapter configured separately from this service. The service recovers the returned ECDSA signer and rejects an address mismatch.
- `policySource`: `{getCurrentPolicy()}`. It returns explicit owner-provisioned policy data; there is no fallback policy and paid availability defaults to unavailable.
- `evidenceProvider`: `{assess(request), verify(request)}`. `assess` obtains external age, location, sanctions and eligibility evidence; `verify` independently validates the assessment. A browser checkbox is passed only as untrusted context and never authorizes admission.

An approved assessment must include an opaque provider/assessment reference, evidence hash and expiry, `assessments.age/location/sanctions === 'approved'`, an `ageAtLeast` at least equal to policy minimum, and a policy-approved jurisdiction. A policy and each rights/security approval must explicitly have `status: 'approved'` and remain current.

Methods:

- `requestChallenge({wallet, origin, action, sku})` returns a five-minute-or-less EIP-4361-compatible `personal_sign` message bound to exact HTTPS origin, chain 1, wallet, action and SKU.
- `requestAdmission({challengeId, nonce, signature, claims?})` verifies wallet ownership, policy and external evidence, then returns `{quoteId, ledger, chainId, admission, digest, signature}`. The EIP-712 v2 admission contains wallet/action/SKU/epoch/nonce/expiry/rules/terms/policy/seed commitment.
- `verifyIssuedAdmission({response, wallet, origin, action, sku})` checks authority recovery, durable issuance, current policy hashes, expiry and all bindings before a purchase flow uses a quote.
- `recordAdmissionUse({digest, useEvidence})` is for a trusted finalized-chain indexer. It records a hash of the immutable use evidence and makes conflicting re-use fail.
- `validateProvisionedPolicy(policy, now)`, `challengeMessage(challenge)`, `recoverAddress(digest, signature)`, and `personalMessageDigest(message)` are exported for adapters and integration tests.

Action/SKU pairs are exact: game entry `(1, 0)`, permanent skin `(2, 1..20)`, and Royal `(3, 21)`. Game and Royal quotes are refused unless their remaining finalized-payment and play windows fit before the weekly cutoff. Royal policy requires an explicit advantage disclosure, weekly expiry, and `samePaidRanking: true`.

## Durable data and retention

SQLite persists challenge state, a hash of its nonce and wallet proof, signed quote/digest, provider/assessment references plus the verified evidence hash/expiry, private seed secret/commitment, and a hash of finalized use evidence. It does not persist claims, raw eligibility documents, browser flags, or a wallet signature beyond its SHA-256 audit hash. Production must set a documented retention/deletion schedule with counsel and the evidence provider before launch; this component intentionally does not invent one or expose a deletion endpoint.

The database must be a durable single-writer volume with backups. Chain observation remains the responsibility of a trusted finalized-chain indexer. Provisioning must supply the deployed ledger address, current rules hash, HSM/KMS adapter, policy source, legal jurisdiction/operator data, current terms/privacy hashes, Pepe rights evidence, security approval, Royal disclosure, and reachable independently verifiable evidence providers. Until all are supplied and approved, paid entry remains unavailable.

Run `node backend/admission/check.mjs` from repository root. The check uses only test keys/evidence under `backend/admission/test`; no production addresses, policies, credentials, or provider allow-lists are embedded.
