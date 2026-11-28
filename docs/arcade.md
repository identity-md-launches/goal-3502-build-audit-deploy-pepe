# RunArcade: purchase, inventory and weekly jackpot ledger

`src/RunArcade.sol` (+ `src/arcade/IArcadeToken.sol`) is the second deployable contract beside `RunVerifier`.
Its tests are in `test/arcade/RunArcade.t.sol`.

## RELEASE BLOCKER (critical): IMD has no permissionless burn

Evidence (fetched 2026-11-28, mainnet chain 1):
- IMD `0xD34a99Bc0f67aE1bbd63C660e6d0b0dd03E263B7`: Sourcify **exact_match** (creation and runtime) for
  `src/BridgedFP.sol:BridgedFP`, solc 0.8.26. It is a LayerZero `OFT` (OpenZeppelin ERC20 v5), license UNLICENSED, and not a proxy (the EIP-1967 slot is zero).
- Pinned block 26511406, hash `0x93631a0b503fc9593bc0dc9c9b3482a4f2feada79e9e305bc914e661aed7f7b9`;
  runtime keccak `0x79a1ae149d27d4aae006d4dd75cb834222c9623799bbf34359428aaf66fec3bf`; `decimals()` = 18;
  `totalSupply()` = 4215874631149000000000000.
- The verified ABI has no `burn`/`burnFrom`. `burn(uint256)` (0x42966c68) does not appear in the runtime code.
  `transfer(0x0, …)` reverts (OZ v5 `ERC20InvalidReceiver`). The only supply reduction is OFT `send`, which re-mints the amount
  on another chain, so it is not destruction.

Consequence: as the brief requires, RunArcade does not substitute a sink or another token. It calls `IMD.burn(amount)` and requires
`totalSupply` to drop by exactly `amount`. On mainnet that call reverts, so **every purchase is unavailable (fails closed)**.
The requester must choose a burn mechanism that actually reduces supply, or change the burn requirement, before release.

Reproduce: `IMD_FORK_RPC=<mainnet rpc> forge test --match-contract RunArcadeForkTest --match-path 'test/arcade/*.t.sol'`
(it checks the code hash, decimals, missing burn and the zero-address refusal at the pinned block, and that RunArcade deploys there).
Offline, this test returns early.

## Public interface

Constants: `IMD`, `DEV` (0x83027AD9d0D5374335086c539dADD1db983441B0), `ACTION_ENTRY=1`, `ACTION_SKIN=2`, `ACTION_ROYAL=3`,
`SKU_CLASSIC=0`, `SKU_PERMANENT_LAST=20`, `SKU_ROYAL=21`, `EPOCH_ANCHOR=331200`, `WEEK=604800`, `ENTRY_CUTOFF_OFFSET=WEEK-1800`.
Immutables: `VERIFIER`, `ADMISSION_AUTHORITY`, `REPLAY_VERIFIER` (non-zero, distinct, neither equal to DEV), `UNIT=10**decimals`, `GENESIS_EPOCH`.

- `constructor(RunVerifier verifier, address admissionAuthority, address replayVerifier)`
- `purchase(RunVerifier.Admission a, bytes sig) returns (uint256 entryId)`: msg.sender must be `a.wallet`; `a.epoch` must be the current epoch;
  entries and Royal close at `entryCutoff` (Sunday 19:30 UTC), while skins can be bought until the week ends. The nonce is single-use per wallet.
  Each call needs an exact approval of `priceOf(action)` = 1/5/10 × UNIT. Action 1: sku 0 or an owned skin, a monotonic entryId,
  and the Royal state snapshotted. Action 2: sku 1..20, once per wallet; ownership is non-transferable. Action 3: sku 21, once per week, no stacking.
- Split: jackpot = p/2 stays in the current week's pot; `burn(p/4)` with exact supply and balance deltas; `transfer(DEV, p - p/2 - p/4)` with an exact delta.
  Any fee, rebase, no-op, false return or revert undoes the whole purchase.
- `submitScore(RunVerifier.Score s, bytes authoritySig, bytes replaySig)`: anyone can relay it. `sessionId = bytes32(entryId)`, and
  wallet/epoch/royal/seedCommitment/rulesHash must equal the recorded entry. Each entry is scored once. Signature expiry is inclusive
  (in RunVerifier), but the block timestamp must be strictly before the epoch ends. Highest meters wins, and a tie goes to the lower entryId.
- `settle() returns (uint256 epoch)`: permissionless, O(1), settles `nextUnsettledEpoch` once that week has ended. It pays the entire pot to the winner's wallet,
  or with no verified score rolls the full pot into epoch+1. Missed weeks are caught up one O(1) call per week, so no funds are lost.
- `absorbDonations()`: permissionless; any IMD balance above `liabilities` is credited to the current week's pot.
- Views: `epochOf`, `currentEpoch`, `epochStart`, `epochEnd`, `entryCutoff`, `priceOf`, `ownsSkin`, `royalActive`, `entryOf`, `weekOf`,
  `nonceUsed`, `skinMask`, `royalEpochPlusOne`, `lastEntryId`, `nextUnsettledEpoch`, `liabilities`.
- Events: those in docs/protocol.md §7, plus `DonationAbsorbed(epoch, amount)`.
- There is no owner, upgrade, withdrawal, winner selection or payout veto.

## Checks (offline, with a burnable stand-in token etched at the IMD address)
`forge test --offline --match-path 'test/arcade/*.t.sol' --out test/scratch/arcade-out --cache-path test/scratch/arcade-cache` → 26 passed, 0 failed
(the fork test returns early offline). Gas measured with the stand-in token: purchase median 152,172 / max 343,182; submitScore median 70,981 /
max 105,175; settle max 91,516. These numbers are offline unit results, not mainnet costs.
