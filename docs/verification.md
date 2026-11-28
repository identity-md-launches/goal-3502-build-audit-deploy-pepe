# RunVerifier integration

Deploy `RunVerifier` with no constructor arguments. RunArcade calls the verifier by external call using its configured verifier address. The verifier hashes its immediate caller as the EIP-712 `verifyingContract`. For a proxied RunArcade calling the verifier from implementation code, this is the proxy address. Off-chain clients can compute the digest locally or query a digest helper with the ledger as the `eth_call` sender.

The EIP-712 domain uses name `RunVerifier`, version `2` (protocol v2; version `1` vectors are kept below for reference only), the live chain ID (1 for Ethereum mainnet), and the calling ledger address. All types below use the exact field names and order shown.

```text
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)
Admission(address wallet,uint8 action,uint256 sku,uint256 epoch,uint256 nonce,uint256 expiry,bytes32 rulesHash,bytes32 termsHash,bytes32 policyHash,bytes32 seedCommitment)
Score(address wallet,bytes32 sessionId,uint256 epoch,uint256 distanceMeters,bool royal,bytes32 seedCommitment,bytes32 rulesHash,bytes32 replayHash,uint256 expiry)
```

The digest is `keccak256(0x1901 || domainSeparator || structHash)`. Each struct hash is the Keccak-256 of the ABI encoding of the type hash followed by the fields. The domain struct encodes the Keccak-256 hashes of the UTF-8 name and version as its second and third words.

| Field | Meaning |
| --- | --- |
| `wallet` | Wallet authorized to purchase or credited with the verified run |
| `action`, `sku` | Ledger-defined purchase action and product identifiers. Both are signed. |
| `epoch` | Ledger-defined weekly epoch identifier |
| `nonce` | Ledger-tracked single-use admission identifier |
| `sessionId` | `bytes32(entryId)` of the ledger entry that paid for the run; single use |
| `distanceMeters` | Verified distance in whole meters |
| `royal` | Royal status for the run |
| `seedCommitment` | Per-entry commitment to the server seed secret, signed in the Admission before payment and repeated in the Score (see `docs/protocol.md`) |
| `termsHash`, `policyHash` | keccak256 of the exact published terms / eligibility-policy document bytes the wallet accepted |
| `rulesHash` | `keccak256(canonicalJSON({domain:"PEPE_RUN_RULES_V1",engineSha256,rulesVersion}))` of `game/engine.mjs` |
| `replayHash` | Hash committing to the validated replay |
| `expiry` | Inclusive Unix timestamp in seconds |

## ABI

All methods are `view`. The verification methods return `true` on success and revert on failure.

| Canonical ABI signature | Selector | Returns |
| --- | --- | --- |
| `domainSeparator()` | `0xf698da25` | `bytes32` |
| `ADMISSION_TYPEHASH()` | `0x29198182` | `bytes32` |
| `SCORE_TYPEHASH()` | `0x944303a8` | `bytes32` |
| `admissionDigest((address,uint8,uint256,uint256,uint256,uint256,bytes32,bytes32,bytes32,bytes32))` | `0x9339163a` | `bytes32` |
| `scoreDigest((address,bytes32,uint256,uint256,bool,bytes32,bytes32,bytes32,uint256))` | `0x40dc5d1a` | `bytes32` |
| `verifyAdmission((address,uint8,uint256,uint256,uint256,uint256,bytes32,bytes32,bytes32,bytes32),address,bytes)` | `0x5440b9d6` | `bool` |
| `verifyScore((address,bytes32,uint256,uint256,bool,bytes32,bytes32,bytes32,uint256),address,address,bytes,bytes)` | `0x630243e9` | `bool` |
| `SEED_COMMIT_TAG()` / `SEED_DERIVE_TAG()` | `0x55f22dea` / `0xf529380e` | `bytes32` |
| `seedCommitment(address,uint256,bytes32)` | `0x8366fa6f` | `bytes32` (caller = ledger) |
| `deriveSeed(uint256,bytes32,bytes32)` | `0xcf412c8a` | `uint32` (caller = ledger) |

Selectors were checked against `forge inspect ... methodIdentifiers`.

`verifyAdmission` takes the admission tuple, authority address and authority signature. `verifyScore` takes the score tuple, authority address, independent replay verifier address, authority signature and replay verifier signature, in that order. Both score signatures cover the same digest. Supply 65-byte secp256k1 signatures encoded as `r || s || v`, with 32 bytes each for `r` and `s`, low `s`, and one byte for `v` (27 or 28). Sign the EIP-712 digest directly. The ABI accepts ECDSA keys through address recovery.

| Error | Condition |
| --- | --- |
| `InvalidRoles()` | A required role is zero, or the two score roles have the same address |
| `Expired()` | Block timestamp is greater than signed expiry |
| `InvalidSignature()` | Malformed or noncanonical signature, failed recovery, or recovered address differs from the expected role |

## Ledger and signer responsibilities

RunArcade must source role addresses from trusted configuration and pass them in the documented order. Users can call the verifier with arbitrary roles for their own caller domain. Their result has no authority in RunArcade. The score signing services must operate independently. The contract enforces distinct addresses, while role provisioning determines operational independence.

RunArcade must match an admission to the intended wallet, purchase action, SKU and active epoch, and store its `rulesHash`, `termsHash`, `policyHash` and `seedCommitment` immutably with the new entry ID. It must require `score.sessionId == bytes32(entryId)` and `score.seedCommitment`/`rulesHash` equal to the values stored for that entry. It must match a score to the recorded session and its wallet, epoch, Royal status, seed commitment and rules hash, and enforce the applicable submission window. The authority and replay verifier must validate the score and replay under the agreed rules before signing. The game and ledger integration must agree on ID assignment, seed commitment and hash encoding, distance rounding, epoch numbering and replay serialization.

RunArcade must atomically consume the admission nonce or score session before granting the corresponding effect and protect consumption from reentrancy. A valid signature can be submitted repeatedly to the stateless verifier until expiry. RunArcade owns purchases, funds, leaderboard updates, tie-breaking and settlement. If using off-chain signing across upgrades at the same ledger address, preserve those checks and account for outstanding authorizations.

## Digest vectors (v2, normative)

Fixture values for testing only (Foundry signers use private keys 1 and 2). Chain ID `1`, ledger `0x1111111111111111111111111111111111111111`, wallet `0x2222222222222222222222222222222222222222`. Machine-readable copy: `backend/protocol/vectors.json`; `node backend/protocol/check.mjs` asserts that JS, the JSON file and `test/RunVerifier.t.sol` agree.

- Admission fields in order: wallet, `1`, `5`, `42`, `9`, `2000000000`, `bytes32(5)`, `bytes32(7)`, `bytes32(8)`, `bytes32(4)`.
- Score fields in order: wallet, `bytes32(3)`, `42`, `1234`, `true`, `bytes32(4)`, `bytes32(5)`, `bytes32(6)`, `2000000000`. Numeric `bytes32` fixtures are left-padded.

| Value | Hex |
| --- | --- |
| Domain separator | `0xac058b1c39d060b4471b3dde9f267d532462c6cddb5a1f4767440eb119f65a3b` |
| Admission struct hash | `0x53ae2a43ae3e82f03edc4010c02765266d652674a23b393f2516b17dea68f3f1` |
| Admission digest | `0x915ddd7dff55aa5e7af645647f87b134981537a4080b1e0c138c9334d68cf842` |
| Score struct hash | `0x93baaaf97429aacf1f62edbbe8d3dba3f4b750f0a6b49671a448c12ad4811849` |
| Score digest | `0x0a15720ce9dbb39bd9889f99e6759fc8a2cc0f5937a092f9d6e6d19b545f8b75` |
| Seed commitment (secret `0x5e…5e`, wallet, nonce 9) | `0x034316df8448b42d0c37a9e1f545e4cd42a091b12fda4dfb529e562e2c8d07a3` |
| Seed (entry 3, block hash `0xab…ab`) | `3417026948` |

Legacy v1 (domain version `1`, 6-field Admission) values, kept so v1 evidence can be audited: domain `0x5554712f258a5cdf4b53d60556d6d01206ac547a67915166199694c6e699cd7b`, admission digest `0x463543220206e4cb38c9654822fd20fd5f02a756a5b61f3f7847d264f795a01a`, score digest `0xd06f5c333c1ff917a33683acdca4ba7aba724a2c4c45188fd12578a730f794e1`. v1 signatures are not accepted by the v2 contract.

Run `node backend/protocol/check.mjs` (it runs `forge test --offline --match-path test/RunVerifier.t.sol` with solc 0.8.26 and writes build output under `test/scratch/`). No external libraries or RPC are needed.
