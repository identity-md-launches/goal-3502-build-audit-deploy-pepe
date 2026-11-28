// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {RunVerifier} from "./RunVerifier.sol";
import {IArcadeToken} from "./arcade/IArcadeToken.sol";

/// @title RunArcade - PEPE RUN purchase, inventory and weekly jackpot ledger (chain 1).
/// @notice No owner, no upgrade, no admin withdrawal, no discretionary winner, no payout veto.
///         Every purchase: 50% retained in the weekly pot, 25% destroyed via IMD.burn (totalSupply must
///         drop by exactly that amount), 25% transferred to DEV, all in one transaction with exact deltas.
/// @dev Release blocker: the mainnet IMD token has no burn(uint256); purchases therefore revert there.
contract RunArcade {
    // ---------------------------------------------------------------- constants
    IArcadeToken public constant IMD = IArcadeToken(0xD34a99Bc0f67aE1bbd63C660e6d0b0dd03E263B7);
    address public constant DEV = 0x83027AD9d0D5374335086c539dADD1db983441B0;

    uint8 public constant ACTION_ENTRY = 1;
    uint8 public constant ACTION_SKIN = 2;
    uint8 public constant ACTION_ROYAL = 3;
    uint256 public constant SKU_CLASSIC = 0;
    uint256 public constant SKU_PERMANENT_LAST = 20;
    uint256 public constant SKU_ROYAL = 21;

    uint256 public constant EPOCH_ANCHOR = 331_200; // Sunday 1970-01-04 20:00 UTC
    uint256 public constant WEEK = 604_800;
    uint256 public constant ENTRY_CUTOFF_OFFSET = WEEK - 1_800; // 19:30 UTC Sunday

    // ---------------------------------------------------------------- immutables
    RunVerifier public immutable VERIFIER;
    address public immutable ADMISSION_AUTHORITY; // signs admissions and (as first signer) scores
    address public immutable REPLAY_VERIFIER; // independent second score signer
    uint256 public immutable UNIT; // 10 ** IMD.decimals()
    uint256 public immutable GENESIS_EPOCH;

    // ---------------------------------------------------------------- storage
    struct Entry {
        address wallet;
        uint64 epoch;
        bool royal;
        bool scored;
        uint64 entryBlock;
        uint256 skin;
        bytes32 seedCommitment;
        bytes32 rulesHash;
    }

    struct Week {
        uint256 pot; // jackpot share + rollovers + absorbed donations credited to this week
        uint256 bestEntryId; // 0 = no verified score
        uint256 bestMeters;
        bool settled;
    }

    uint256 public lastEntryId;
    uint256 public nextUnsettledEpoch;
    uint256 public liabilities; // sum of unsettled week pots; equals token balance minus unabsorbed donations
    uint256 private _lock = 1;

    mapping(uint256 => Entry) private _entries;
    mapping(uint256 => Week) private _weeks;
    mapping(address => mapping(uint256 => bool)) public nonceUsed;
    mapping(address => uint256) public skinMask; // bit i set => permanent skin i owned (1..20)
    mapping(address => uint256) public royalEpochPlusOne; // epoch+1 of last Royal purchase (0 = never)

    // ---------------------------------------------------------------- events
    event AdmissionConsumed(uint256 indexed entryId, address indexed wallet, uint256 indexed epoch, uint8 action, uint256 sku, uint256 nonce, bytes32 seedCommitment, bytes32 rulesHash, bytes32 termsHash, bytes32 policyHash);
    event EntryPurchased(uint256 indexed entryId, address indexed wallet, uint256 indexed epoch, bool royal, uint256 price);
    event SkinPurchased(address indexed wallet, uint256 indexed sku, uint256 price);
    event RoyalPurchased(address indexed wallet, uint256 indexed epoch, uint256 price);
    event Distributed(uint256 indexed epoch, uint256 jackpot, uint256 burned, uint256 developer);
    event ScoreRecorded(uint256 indexed entryId, address indexed wallet, uint256 indexed epoch, uint256 distanceMeters, bytes32 replayHash);
    event WeekSettled(uint256 indexed epoch, uint256 indexed winnerEntryId, address indexed winner, uint256 amount);
    event JackpotRolledOver(uint256 indexed fromEpoch, uint256 indexed toEpoch, uint256 amount);
    event DonationAbsorbed(uint256 indexed epoch, uint256 amount);

    // ---------------------------------------------------------------- errors
    error InvalidRoles();
    error Reentrancy();
    error NotWallet();
    error WrongEpoch();
    error EntriesClosed();
    error NonceUsed();
    error BadAction();
    error SkinNotOwned();
    error AlreadyOwned();
    error RoyalActive();
    error TokenTransferFailed();
    error BurnFailed();
    error UnknownEntry();
    error ScoreMismatch();
    error AlreadyScored();
    error ScoreAfterClose();
    error WeekOpen();
    error OutOfOrder();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(RunVerifier verifier, address admissionAuthority, address replayVerifier) {
        if (
            address(verifier).code.length == 0 || admissionAuthority == address(0) || replayVerifier == address(0)
                || admissionAuthority == replayVerifier || admissionAuthority == DEV || replayVerifier == DEV
        ) revert InvalidRoles();
        VERIFIER = verifier;
        ADMISSION_AUTHORITY = admissionAuthority;
        REPLAY_VERIFIER = replayVerifier;
        UNIT = 10 ** uint256(IMD.decimals());
        GENESIS_EPOCH = epochOf(block.timestamp);
        nextUnsettledEpoch = GENESIS_EPOCH;
    }

    // ---------------------------------------------------------------- views
    function epochOf(uint256 t) public pure returns (uint256) {
        return (t - EPOCH_ANCHOR) / WEEK;
    }

    function currentEpoch() public view returns (uint256) {
        return epochOf(block.timestamp);
    }

    function epochStart(uint256 epoch) public pure returns (uint256) {
        return EPOCH_ANCHOR + epoch * WEEK;
    }

    function epochEnd(uint256 epoch) public pure returns (uint256) {
        return epochStart(epoch) + WEEK;
    }

    function entryCutoff(uint256 epoch) public pure returns (uint256) {
        return epochStart(epoch) + ENTRY_CUTOFF_OFFSET;
    }

    function priceOf(uint8 action) public view returns (uint256) {
        if (action == ACTION_ENTRY) return UNIT;
        if (action == ACTION_SKIN) return 5 * UNIT;
        if (action == ACTION_ROYAL) return 10 * UNIT;
        revert BadAction();
    }

    function ownsSkin(address wallet, uint256 sku) public view returns (bool) {
        if (sku == SKU_CLASSIC) return true;
        if (sku > SKU_PERMANENT_LAST) return false;
        return skinMask[wallet] & (1 << sku) != 0;
    }

    function royalActive(address wallet) public view returns (bool) {
        return royalEpochPlusOne[wallet] == currentEpoch() + 1;
    }

    function entryOf(uint256 entryId) external view returns (Entry memory) {
        return _entries[entryId];
    }

    function weekOf(uint256 epoch) external view returns (Week memory) {
        return _weeks[epoch];
    }

    // ---------------------------------------------------------------- purchases
    /// @notice Buy a game entry (action 1, sku = owned skin or 0), a permanent skin (action 2, sku 1..20)
    ///         or Royal for the current week (action 3, sku 21). Requires an exact IMD approval of priceOf(action).
    /// @return entryId the new entry ID for action 1, otherwise 0.
    function purchase(RunVerifier.Admission calldata a, bytes calldata signature)
        external
        nonReentrant
        returns (uint256 entryId)
    {
        if (msg.sender != a.wallet) revert NotWallet();
        uint256 epoch = currentEpoch();
        if (a.epoch != epoch) revert WrongEpoch();
        if (a.action != ACTION_SKIN && block.timestamp >= entryCutoff(epoch)) revert EntriesClosed();
        if (nonceUsed[a.wallet][a.nonce]) revert NonceUsed();
        VERIFIER.verifyAdmission(a, ADMISSION_AUTHORITY, signature);
        nonceUsed[a.wallet][a.nonce] = true;

        uint256 price = priceOf(a.action);
        if (a.action == ACTION_ENTRY) {
            if (!ownsSkin(a.wallet, a.sku)) revert SkinNotOwned();
            entryId = ++lastEntryId;
            bool royal = royalActive(a.wallet);
            _entries[entryId] = Entry({
                wallet: a.wallet,
                epoch: uint64(epoch),
                royal: royal,
                scored: false,
                entryBlock: uint64(block.number),
                skin: a.sku,
                seedCommitment: a.seedCommitment,
                rulesHash: a.rulesHash
            });
            emit EntryPurchased(entryId, a.wallet, epoch, royal, price);
        } else if (a.action == ACTION_SKIN) {
            if (a.sku == SKU_CLASSIC || a.sku > SKU_PERMANENT_LAST) revert BadAction();
            if (skinMask[a.wallet] & (1 << a.sku) != 0) revert AlreadyOwned();
            skinMask[a.wallet] |= 1 << a.sku;
            emit SkinPurchased(a.wallet, a.sku, price);
        } else if (a.action == ACTION_ROYAL) {
            if (a.sku != SKU_ROYAL) revert BadAction();
            if (royalEpochPlusOne[a.wallet] == epoch + 1) revert RoyalActive();
            royalEpochPlusOne[a.wallet] = epoch + 1;
            emit RoyalPurchased(a.wallet, epoch, price);
        } else {
            revert BadAction();
        }
        emit AdmissionConsumed(entryId, a.wallet, epoch, a.action, a.sku, a.nonce, a.seedCommitment, a.rulesHash, a.termsHash, a.policyHash);
        _collect(a.wallet, epoch, price);
    }

    function _collect(address payer, uint256 epoch, uint256 price) private {
        uint256 jackpot = price / 2;
        uint256 burned = price / 4;
        uint256 developer = price - jackpot - burned;

        uint256 bal0 = IMD.balanceOf(address(this));
        _call(abi.encodeCall(IArcadeToken.transferFrom, (payer, address(this), price)));
        if (IMD.balanceOf(address(this)) != bal0 + price) revert TokenTransferFailed();

        uint256 supply0 = IMD.totalSupply();
        IMD.burn(burned);
        if (IMD.totalSupply() + burned != supply0 || IMD.balanceOf(address(this)) != bal0 + price - burned) {
            revert BurnFailed();
        }

        uint256 dev0 = IMD.balanceOf(DEV);
        _call(abi.encodeCall(IArcadeToken.transfer, (DEV, developer)));
        if (IMD.balanceOf(DEV) != dev0 + developer || IMD.balanceOf(address(this)) != bal0 + jackpot) {
            revert TokenTransferFailed();
        }
        if (IMD.totalSupply() != supply0 - burned) revert BurnFailed();

        _weeks[epoch].pot += jackpot;
        liabilities += jackpot;
        emit Distributed(epoch, jackpot, burned, developer);
    }

    // ---------------------------------------------------------------- scores
    /// @notice Record a doubly-signed score for a recorded entry. Anyone may relay it.
    function submitScore(
        RunVerifier.Score calldata s,
        bytes calldata authoritySignature,
        bytes calldata replaySignature
    ) external nonReentrant {
        uint256 entryId = uint256(s.sessionId);
        Entry storage e = _entries[entryId];
        if (e.wallet == address(0)) revert UnknownEntry();
        if (e.scored) revert AlreadyScored();
        if (
            s.wallet != e.wallet || s.epoch != e.epoch || s.royal != e.royal || s.seedCommitment != e.seedCommitment
                || s.rulesHash != e.rulesHash
        ) revert ScoreMismatch();
        if (block.timestamp >= epochEnd(e.epoch)) revert ScoreAfterClose();
        VERIFIER.verifyScore(s, ADMISSION_AUTHORITY, REPLAY_VERIFIER, authoritySignature, replaySignature);
        e.scored = true;

        Week storage w = _weeks[e.epoch];
        if (
            w.bestEntryId == 0 || s.distanceMeters > w.bestMeters
                || (s.distanceMeters == w.bestMeters && entryId < w.bestEntryId)
        ) {
            w.bestEntryId = entryId;
            w.bestMeters = s.distanceMeters;
        }
        emit ScoreRecorded(entryId, e.wallet, e.epoch, s.distanceMeters, s.replayHash);
    }

    // ---------------------------------------------------------------- settlement
    /// @notice Permissionless, O(1): settles the oldest unsettled closed week. Pays the whole pot to the
    ///         winner's wallet, or rolls it into the following week if there is no verified score.
    function settle() external nonReentrant returns (uint256 epoch) {
        epoch = nextUnsettledEpoch;
        if (block.timestamp < epochEnd(epoch)) revert WeekOpen();
        Week storage w = _weeks[epoch];
        w.settled = true;
        nextUnsettledEpoch = epoch + 1;
        uint256 amount = w.pot;
        if (w.bestEntryId == 0) {
            w.pot = 0;
            _weeks[epoch + 1].pot += amount;
            emit JackpotRolledOver(epoch, epoch + 1, amount);
            return epoch;
        }
        address winner = _entries[w.bestEntryId].wallet;
        w.pot = 0;
        liabilities -= amount;
        emit WeekSettled(epoch, w.bestEntryId, winner, amount);
        if (amount != 0) {
            uint256 bal0 = IMD.balanceOf(address(this));
            uint256 win0 = IMD.balanceOf(winner);
            _call(abi.encodeCall(IArcadeToken.transfer, (winner, amount)));
            if (IMD.balanceOf(address(this)) + amount != bal0 || IMD.balanceOf(winner) != win0 + amount) {
                revert TokenTransferFailed();
            }
        }
    }

    /// @notice Permissionless: credits IMD sent directly to this contract to the current week's pot.
    function absorbDonations() external nonReentrant returns (uint256 amount) {
        uint256 bal = IMD.balanceOf(address(this));
        if (bal <= liabilities) return 0;
        amount = bal - liabilities;
        uint256 epoch = currentEpoch();
        _weeks[epoch].pot += amount;
        liabilities += amount;
        emit DonationAbsorbed(epoch, amount);
    }

    function _call(bytes memory data) private {
        (bool ok, bytes memory ret) = address(IMD).call(data);
        if (!ok || (ret.length != 0 && (ret.length != 32 || abi.decode(ret, (uint256)) != 1))) {
            revert TokenTransferFailed();
        }
    }
}
