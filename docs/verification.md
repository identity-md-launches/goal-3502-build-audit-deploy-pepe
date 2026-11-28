# RunVerifier integration

Deploy `RunVerifier` with no constructor arguments. RunArcade calls the verifier by external call using its configured verifier address. The verifier hashes its immediate caller as the EIP-712 `verifyingContract`. For a proxied RunArcade calling the verifier from implementation code, this is the proxy address. Off-chain clients can compute the digest locally or query a digest helper with the ledger as the `eth_call` sender.

The EIP-712 domain uses name `RunVerifier`, version `1`, the live chain ID (1 for Ethereum mainnet), and the calling ledger address. All types below use the exact field names and order shown.

```text
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)
Admission(address wallet,uint8 action,uint256 sku,uint256 epoch,uint256 nonce,uint256 expiry)
Score(address wallet,bytes32 sessionId,uint256 epoch,uint256 distanceMeters,bool royal,bytes32 seedCommitment,bytes32 rulesHash,bytes32 replayHash,uint256 expiry)
```

The digest is `keccak256(0x1901 || domainSeparator || structHash)`. Each struct hash is the Keccak-256 of the ABI encoding of the type hash followed by the fields. The domain struct encodes the Keccak-256 hashes of the UTF-8 name and version as its second and third words.

| Field | Meaning |
| --- | --- |
| `wallet` | Wallet authorized to purchase or credited with the verified run |
| `action`, `sku` | Ledger-defined purchase action and product identifiers. Both are signed. |
| `epoch` | Ledger-defined weekly epoch identifier |
| `nonce` | Ledger-tracked single-use admission identifier |
| `sessionId` | Ledger-tracked single-use run identifier |
| `distanceMeters` | Verified distance in whole meters |
| `royal` | Royal status for the run |
| `seedCommitment` | Commitment to the run seed under the game's rules |
| `rulesHash` | Hash identifying the rules used for replay validation |
| `replayHash` | Hash committing to the validated replay |
| `expiry` | Inclusive Unix timestamp in seconds |

## ABI

All methods are `view`. The verification methods return `true` on success and revert on failure.

| Canonical ABI signature | Selector | Returns |
| --- | --- | --- |
| `domainSeparator()` | `0xf698da25` | `bytes32` |
| `ADMISSION_TYPEHASH()` | `0x29198182` | `bytes32` |
| `SCORE_TYPEHASH()` | `0x944303a8` | `bytes32` |
| `admissionDigest((address,uint8,uint256,uint256,uint256,uint256))` | `0x3aa6f655` | `bytes32` |
| `scoreDigest((address,bytes32,uint256,uint256,bool,bytes32,bytes32,bytes32,uint256))` | `0x40dc5d1a` | `bytes32` |
| `verifyAdmission((address,uint8,uint256,uint256,uint256,uint256),address,bytes)` | `0x98ceda1a` | `bool` |
| `verifyScore((address,bytes32,uint256,uint256,bool,bytes32,bytes32,bytes32,uint256),address,address,bytes,bytes)` | `0x630243e9` | `bool` |

`verifyAdmission` takes the admission tuple, authority address and authority signature. `verifyScore` takes the score tuple, authority address, independent replay verifier address, authority signature and replay verifier signature, in that order. Both score signatures cover the same digest. Supply 65-byte secp256k1 signatures encoded as `r || s || v`, with 32 bytes each for `r` and `s`, low `s`, and one byte for `v` (27 or 28). Sign the EIP-712 digest directly. The ABI accepts ECDSA keys through address recovery.

| Error | Condition |
| --- | --- |
| `InvalidRoles()` | A required role is zero, or the two score roles have the same address |
| `Expired()` | Block timestamp is greater than signed expiry |
| `InvalidSignature()` | Malformed or noncanonical signature, failed recovery, or recovered address differs from the expected role |

## Ledger and signer responsibilities

RunArcade must source role addresses from trusted configuration and pass them in the documented order. Users can call the verifier with arbitrary roles for their own caller domain. Their result has no authority in RunArcade. The score signing services must operate independently. The contract enforces distinct addresses, while role provisioning determines operational independence.

RunArcade must match an admission to the intended wallet, purchase action, SKU and active epoch. It must match a score to the recorded session and its wallet, epoch, Royal status, seed commitment and rules hash, and enforce the applicable submission window. The authority and replay verifier must validate the score and replay under the agreed rules before signing. The game and ledger integration must agree on ID assignment, seed commitment and hash encoding, distance rounding, epoch numbering and replay serialization.

RunArcade must atomically consume the admission nonce or score session before granting the corresponding effect and protect consumption from reentrancy. A valid signature can be submitted repeatedly to the stateless verifier until expiry. RunArcade owns purchases, funds, leaderboard updates, tie-breaking and settlement. If using off-chain signing across upgrades at the same ledger address, preserve those checks and account for outstanding authorizations.

## Digest vectors

These fixture values are for testing. Use chain ID `1`, ledger `0x1111111111111111111111111111111111111111` and wallet `0x2222222222222222222222222222222222222222`.

- Admission fields in order are wallet, `1`, `5`, `42`, `9`, `2000000000`.
- Score fields in order are wallet, `bytes32(3)`, `42`, `1234`, `true`, `bytes32(4)`, `bytes32(5)`, `bytes32(6)`, `2000000000`. Each numeric `bytes32` fixture is left-padded with zeros to 32 bytes.

| Value | Hex |
| --- | --- |
| Domain separator | `0x5554712f258a5cdf4b53d60556d6d01206ac547a67915166199694c6e699cd7b` |
| Admission struct hash | `0x546952dd6946ee0198d24db7344e945cf45e4fd7c0b31a2558a9357130ed07e7` |
| Admission digest | `0x463543220206e4cb38c9654822fd20fd5f02a756a5b61f3f7847d264f795a01a` |
| Score struct hash | `0x93baaaf97429aacf1f62edbbe8d3dba3f4b750f0a6b49671a448c12ad4811849` |
| Score digest | `0xd06f5c333c1ff917a33683acdca4ba7aba724a2c4c45188fd12578a730f794e1` |

Run `forge test --offline --fuzz-runs 1024` with Foundry and a locally installed Solidity 0.8.26. The tests use local cheatcodes and require no external libraries or RPC.
