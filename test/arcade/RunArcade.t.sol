// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {RunVerifier} from "../../src/RunVerifier.sol";
import {RunArcade} from "../../src/RunArcade.sol";

interface Vm {
    function addr(uint256) external returns (address);
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
    function chainId(uint256) external;
    function warp(uint256) external;
    function roll(uint256) external;
    function prank(address) external;
    function etch(address, bytes calldata) external;
    function expectRevert(bytes4) external;
    function expectRevert() external;
    function envOr(string calldata, string calldata) external returns (string memory);
    function createSelectFork(string calldata, uint256) external returns (uint256);
}

/// @dev Test double etched at the IMD address. mode: 0 honest, 1 fee-on-transferFrom, 2 no-op burn,
///      3 burn also rebases, 4 transfer returns false, 5 reenter arcade on transferFrom, 6 burn reverts.
contract MockIMD {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;
    uint256 public mode;
    address public reenterTarget;
    bytes public reenterData;
    bool public reenterOk;
    bytes4 public reenterErr;

    function decimals() external pure returns (uint8) { return 18; }
    function setMode(uint256 m) external { mode = m; }
    function setReenter(address t, bytes calldata d) external { reenterTarget = t; reenterData = d; }
    function mint(address to, uint256 a) external { balanceOf[to] += a; totalSupply += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }

    function transfer(address to, uint256 a) external returns (bool) {
        if (mode == 4) return false;
        _move(msg.sender, to, a);
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a;
        if (mode == 5) {
            (bool ok, bytes memory ret) = reenterTarget.call(reenterData);
            reenterOk = ok;
            reenterErr = bytes4(ret);
        }
        if (mode == 1) { _move(f, to, a - 1); balanceOf[f] -= 1; totalSupply -= 1; }
        else _move(f, to, a);
        return true;
    }

    function burn(uint256 a) external {
        if (mode == 6) revert("no burn");
        if (mode == 2) return;
        balanceOf[msg.sender] -= a;
        totalSupply -= a;
        if (mode == 3) totalSupply += 1;
    }

    function _move(address f, address t, uint256 a) private { balanceOf[f] -= a; balanceOf[t] += a; }
}

contract RunArcadeTest {
    Vm internal constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant IMD = 0xD34a99Bc0f67aE1bbd63C660e6d0b0dd03E263B7;
    address internal constant DEV = 0x83027AD9d0D5374335086c539dADD1db983441B0;
    uint256 internal constant AUTH_KEY = 0xA11CE;
    uint256 internal constant REPLAY_KEY = 0xB0B;
    uint256 internal constant ALICE_KEY = 0xA1;
    uint256 internal constant EPOCH = 2900;
    uint256 internal constant E = 1e18;
    bytes32 internal constant RULES = keccak256("rules");
    bytes32 internal constant TERMS = keccak256("terms");
    bytes32 internal constant POLICY = keccak256("policy");

    RunVerifier internal verifier;
    RunArcade internal arcade;
    MockIMD internal token;
    address internal authority;
    address internal replay;
    address internal alice;
    address internal bob;
    uint256 internal nonceCounter;

    function setUp() public {
        VM.chainId(1);
        VM.warp(331_200 + EPOCH * 604_800 + 100);
        VM.etch(IMD, type(MockIMD).runtimeCode);
        token = MockIMD(IMD);
        verifier = new RunVerifier();
        authority = VM.addr(AUTH_KEY);
        replay = VM.addr(REPLAY_KEY);
        alice = VM.addr(ALICE_KEY);
        bob = address(0xB0B0);
        arcade = new RunArcade(verifier, authority, replay);
        token.mint(alice, 1000 * E);
        token.mint(bob, 1000 * E);
    }

    // ------------------------------------------------------------ helpers
    function _adm(address w, uint8 action, uint256 sku) internal returns (RunVerifier.Admission memory a) {
        uint256 n = ++nonceCounter;
        a = RunVerifier.Admission(w, action, sku, arcade.currentEpoch(), n, block.timestamp + 600, RULES, TERMS, POLICY, keccak256(abi.encode("seed", n)));
    }

    function _signAdm(RunVerifier.Admission memory a, uint256 key) internal returns (bytes memory) {
        VM.prank(address(arcade));
        bytes32 d = verifier.admissionDigest(a);
        (uint8 v, bytes32 r, bytes32 s) = VM.sign(key, d);
        return abi.encodePacked(r, s, v);
    }

    function _buy(address w, uint8 action, uint256 sku) internal returns (uint256 id) {
        RunVerifier.Admission memory a = _adm(w, action, sku);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        uint256 price = arcade.priceOf(action);
        VM.prank(w);
        token.approve(address(arcade), price);
        VM.prank(w);
        id = arcade.purchase(a, sig);
    }

    function _score(uint256 id, uint256 meters) internal view returns (RunVerifier.Score memory s) {
        RunArcade.Entry memory e = arcade.entryOf(id);
        s = RunVerifier.Score(e.wallet, bytes32(id), e.epoch, meters, e.royal, e.seedCommitment, e.rulesHash, keccak256(abi.encode(id, meters)), block.timestamp + 600);
    }

    function _sigScore(RunVerifier.Score memory s, uint256 key) internal returns (bytes memory) {
        VM.prank(address(arcade));
        bytes32 d = verifier.scoreDigest(s);
        (uint8 v, bytes32 r, bytes32 sg) = VM.sign(key, d);
        return abi.encodePacked(r, sg, v);
    }

    function _submit(uint256 id, uint256 meters) internal {
        RunVerifier.Score memory s = _score(id, meters);
        arcade.submitScore(s, _sigScore(s, AUTH_KEY), _sigScore(s, REPLAY_KEY));
    }

    function _toEnd(uint256 epoch) internal { VM.warp(arcade.epochEnd(epoch)); }

    function _conserved() internal view {
        require(token.balanceOf(address(arcade)) >= arcade.liabilities(), "conservation");
    }

    // ------------------------------------------------------------ deployment / roles
    function testConstantsAndRoles() public view {
        require(address(arcade.IMD()) == IMD && arcade.DEV() == DEV);
        require(arcade.ADMISSION_AUTHORITY() == authority && arcade.REPLAY_VERIFIER() == replay);
        require(arcade.UNIT() == 1e18 && arcade.GENESIS_EPOCH() == EPOCH);
    }

    function testRejectsBadRoles() public {
        VM.expectRevert(RunArcade.InvalidRoles.selector);
        new RunArcade(verifier, authority, authority);
        VM.expectRevert(RunArcade.InvalidRoles.selector);
        new RunArcade(verifier, address(0), replay);
        VM.expectRevert(RunArcade.InvalidRoles.selector);
        new RunArcade(verifier, DEV, replay);
        VM.expectRevert(RunArcade.InvalidRoles.selector);
        new RunArcade(RunVerifier(address(0x1234)), authority, replay);
    }

    function testNoAdminSurface() public {
        // No owner/withdraw/sweep/upgrade selectors exist; calls fall through to revert.
        bytes4[5] memory sels = [bytes4(keccak256("owner()")), bytes4(keccak256("withdraw(uint256)")), bytes4(keccak256("transferOwnership(address)")), bytes4(keccak256("upgradeTo(address)")), bytes4(keccak256("setWinner(uint256,uint256)"))];
        for (uint256 i; i < sels.length; i++) {
            (bool ok,) = address(arcade).call(abi.encodePacked(sels[i]));
            require(!ok, "admin selector");
        }
    }

    // ------------------------------------------------------------ prices / distribution
    function testAllPricesExactSplit() public {
        uint8[3] memory acts = [uint8(1), 2, 3];
        uint256[3] memory skus = [uint256(0), 7, 21];
        uint256[3] memory prices = [E, 5 * E, 10 * E];
        uint256 pot;
        for (uint256 i; i < 3; i++) {
            uint256 s0 = token.totalSupply();
            uint256 d0 = token.balanceOf(DEV);
            uint256 a0 = token.balanceOf(alice);
            _buy(alice, acts[i], skus[i]);
            require(a0 - token.balanceOf(alice) == prices[i], "price");
            require(s0 - token.totalSupply() == prices[i] / 4, "burn");
            require(token.balanceOf(DEV) - d0 == prices[i] / 4, "dev");
            pot += prices[i] / 2;
            require(token.balanceOf(address(arcade)) == pot && arcade.weekOf(EPOCH).pot == pot, "pot");
        }
        require(arcade.liabilities() == 8 * E);
    }

    function testFeeTokenReverts() public {
        token.setMode(1);
        RunVerifier.Admission memory a = _adm(alice, 1, 0);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); token.approve(address(arcade), E);
        VM.prank(alice);
        VM.expectRevert(RunArcade.TokenTransferFailed.selector);
        arcade.purchase(a, sig);
    }

    function _expectBurnFailure(uint256 mode, bytes4 err) internal {
        token.setMode(mode);
        RunVerifier.Admission memory a = _adm(alice, 1, 0);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); token.approve(address(arcade), E);
        VM.prank(alice);
        if (err == bytes4(0)) VM.expectRevert(); else VM.expectRevert(err);
        arcade.purchase(a, sig);
        require(arcade.lastEntryId() == 0 && !arcade.nonceUsed(alice, a.nonce), "rolled back");
    }

    function testNoopBurnReverts() public { _expectBurnFailure(2, RunArcade.BurnFailed.selector); }
    function testRebaseBurnReverts() public { _expectBurnFailure(3, RunArcade.BurnFailed.selector); }
    function testMissingBurnReverts() public { _expectBurnFailure(6, bytes4(0)); }
    function testFalseTransferReverts() public { _expectBurnFailure(4, RunArcade.TokenTransferFailed.selector); }

    function testReentrancyBlocked() public {
        token.setMode(5);
        token.setReenter(address(arcade), abi.encodeCall(RunArcade.absorbDonations, ()));
        _buy(alice, 1, 0); // outer call completes; the nested call was refused
        require(!token.reenterOk() && token.reenterErr() == RunArcade.Reentrancy.selector, "reentered");
        token.setReenter(address(arcade), abi.encodeCall(RunArcade.settle, ()));
        _buy(bob, 1, 0);
        require(!token.reenterOk() && token.reenterErr() == RunArcade.Reentrancy.selector, "reentered settle");
    }

    // ------------------------------------------------------------ admission binding
    function testAdmissionMutationsAndReplay() public {
        RunVerifier.Admission memory a = _adm(alice, 1, 0);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); token.approve(address(arcade), 10 * E);

        RunVerifier.Admission memory m = _copy(a); m.rulesHash = keccak256("x");
        VM.prank(alice); VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.purchase(m, sig);
        m = _copy(a); m.termsHash = 0;
        VM.prank(alice); VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.purchase(m, sig);
        m = _copy(a); m.seedCommitment = 0;
        VM.prank(alice); VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.purchase(m, sig);
        // wrong signer
        bytes memory bad = _signAdm(a, REPLAY_KEY);
        VM.prank(alice); VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.purchase(a, bad);
        // wrong sender
        VM.prank(bob); VM.expectRevert(RunArcade.NotWallet.selector); arcade.purchase(a, sig);
        // high-s malleated signature
        bytes memory mal = _malleate(sig);
        VM.prank(alice); VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.purchase(a, mal);
        // ok then replay
        VM.prank(alice); arcade.purchase(a, sig);
        VM.prank(alice); VM.expectRevert(RunArcade.NonceUsed.selector); arcade.purchase(a, sig);
    }

    function testAdmissionExpiryInclusive() public {
        RunVerifier.Admission memory a = _adm(alice, 1, 0);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); token.approve(address(arcade), E);
        VM.warp(a.expiry + 1);
        VM.prank(alice); VM.expectRevert(RunVerifier.Expired.selector); arcade.purchase(a, sig);
        VM.warp(a.expiry);
        VM.prank(alice); arcade.purchase(a, sig);
    }

    function testWrongEpochAndCutoff() public {
        RunVerifier.Admission memory a = _adm(alice, 1, 0);
        a.epoch = EPOCH + 1;
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); VM.expectRevert(RunArcade.WrongEpoch.selector); arcade.purchase(a, sig);
        VM.warp(arcade.entryCutoff(EPOCH) - 1);
        _buy(alice, 1, 0);
        VM.warp(arcade.entryCutoff(EPOCH));
        a = _adm(alice, 1, 0); sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); VM.expectRevert(RunArcade.EntriesClosed.selector); arcade.purchase(a, sig);
        a = _adm(alice, 3, 21); sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); VM.expectRevert(RunArcade.EntriesClosed.selector); arcade.purchase(a, sig);
        _buy(alice, 2, 3); // skins remain purchasable until week end
        require(arcade.ownsSkin(alice, 3));
    }

    // ------------------------------------------------------------ inventory
    function testSkinsOnceAndBounds() public {
        for (uint256 s = 1; s <= 20; s++) _buy(alice, 2, s);
        for (uint256 s = 1; s <= 20; s++) require(arcade.ownsSkin(alice, s));
        require(!arcade.ownsSkin(bob, 5));
        RunVerifier.Admission memory a = _adm(alice, 2, 4);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); token.approve(address(arcade), 5 * E);
        VM.prank(alice); VM.expectRevert(RunArcade.AlreadyOwned.selector); arcade.purchase(a, sig);
        uint256[3] memory badSkus = [uint256(0), 21, 22];
        for (uint256 i; i < 3; i++) {
            a = _adm(bob, 2, badSkus[i]); sig = _signAdm(a, AUTH_KEY);
            VM.prank(bob); token.approve(address(arcade), 5 * E);
            VM.prank(bob); VM.expectRevert(RunArcade.BadAction.selector); arcade.purchase(a, sig);
        }
        a = _adm(bob, 9, 0); sig = _signAdm(a, AUTH_KEY);
        VM.prank(bob); VM.expectRevert(RunArcade.BadAction.selector); arcade.purchase(a, sig);
        // entry with unowned skin
        a = _adm(bob, 1, 5); sig = _signAdm(a, AUTH_KEY);
        VM.prank(bob); token.approve(address(arcade), E);
        VM.prank(bob); VM.expectRevert(RunArcade.SkinNotOwned.selector); arcade.purchase(a, sig);
        uint256 id = _buy(alice, 1, 5);
        require(arcade.entryOf(id).skin == 5);
    }

    function testRoyalWeeklyNoStackingSnapshot() public {
        uint256 plain = _buy(alice, 1, 0);
        _buy(alice, 3, 21);
        require(arcade.royalActive(alice));
        RunVerifier.Admission memory a = _adm(alice, 3, 21);
        bytes memory sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); token.approve(address(arcade), 10 * E);
        VM.prank(alice); VM.expectRevert(RunArcade.RoyalActive.selector); arcade.purchase(a, sig);
        a = _adm(alice, 3, 7); sig = _signAdm(a, AUTH_KEY);
        VM.prank(alice); VM.expectRevert(RunArcade.BadAction.selector); arcade.purchase(a, sig);
        uint256 royalEntry = _buy(alice, 1, 0);
        require(!arcade.entryOf(plain).royal && arcade.entryOf(royalEntry).royal);
        // expires at week end; repurchase next week allowed
        VM.warp(arcade.epochEnd(EPOCH));
        require(!arcade.royalActive(alice));
        uint256 next = _buy(alice, 1, 0);
        require(!arcade.entryOf(next).royal);
        _buy(alice, 3, 21);
        require(arcade.royalActive(alice));
        // royal score must declare royal=true and shares the paid ranking
        VM.warp(arcade.epochStart(EPOCH) + 1000);
        RunVerifier.Score memory s = _score(royalEntry, 50);
        s.royal = false;
        bytes memory s1 = _sigScore(s, AUTH_KEY); bytes memory s2 = _sigScore(s, REPLAY_KEY);
        VM.expectRevert(RunArcade.ScoreMismatch.selector); arcade.submitScore(s, s1, s2);
        _submit(royalEntry, 50);
        _submit(plain, 40);
        require(arcade.weekOf(EPOCH).bestEntryId == royalEntry);
    }

    function testEntryIdsMonotonic() public {
        for (uint256 i = 1; i <= 5; i++) require(_buy(i % 2 == 0 ? bob : alice, 1, 0) == i);
        require(arcade.lastEntryId() == 5);
        require(arcade.entryOf(3).entryBlock == block.number);
    }

    // ------------------------------------------------------------ scores
    function testScoreMutationsAndReplay() public {
        uint256 id = _buy(alice, 1, 0);
        RunVerifier.Score memory s = _score(id, 123);
        bytes memory a1 = _sigScore(s, AUTH_KEY);
        bytes memory r1 = _sigScore(s, REPLAY_KEY);
        RunVerifier.Score memory m = _copyS(s); m.distanceMeters = 124;
        VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.submitScore(m, a1, r1);
        m = _copyS(s); m.replayHash = 0;
        VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.submitScore(m, a1, r1);
        m = _copyS(s); m.seedCommitment = 0;
        VM.expectRevert(RunArcade.ScoreMismatch.selector); arcade.submitScore(m, a1, r1);
        m = _copyS(s); m.rulesHash = 0;
        VM.expectRevert(RunArcade.ScoreMismatch.selector); arcade.submitScore(m, a1, r1);
        m = _copyS(s); m.wallet = bob;
        VM.expectRevert(RunArcade.ScoreMismatch.selector); arcade.submitScore(m, a1, r1);
        m = _copyS(s); m.sessionId = bytes32(uint256(99));
        VM.expectRevert(RunArcade.UnknownEntry.selector); arcade.submitScore(m, a1, r1);
        VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.submitScore(s, a1, a1); // same signer twice
        VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.submitScore(s, r1, a1); // swapped
        VM.expectRevert(RunVerifier.InvalidSignature.selector); arcade.submitScore(s, a1, _malleate(r1));
        arcade.submitScore(s, a1, r1);
        VM.expectRevert(RunArcade.AlreadyScored.selector); arcade.submitScore(s, a1, r1);
        require(arcade.entryOf(id).scored && arcade.weekOf(EPOCH).bestMeters == 123);
    }

    function testScoreDeadlineStrictBeforeClose() public {
        uint256 id = _buy(alice, 1, 0);
        uint256 id2 = _buy(bob, 1, 0);
        VM.warp(arcade.epochEnd(EPOCH) - 1);
        RunVerifier.Score memory s = _score(id, 10);
        bytes memory a1 = _sigScore(s, AUTH_KEY); bytes memory r1 = _sigScore(s, REPLAY_KEY);
        VM.warp(arcade.epochEnd(EPOCH)); // signature still within inclusive expiry, but week closed
        require(block.timestamp <= s.expiry);
        VM.expectRevert(RunArcade.ScoreAfterClose.selector); arcade.submitScore(s, a1, r1);
        VM.warp(arcade.epochEnd(EPOCH) - 1);
        arcade.submitScore(s, a1, r1);
        // expired score signature
        s = _score(id2, 10); s.expiry = block.timestamp - 1;
        a1 = _sigScore(s, AUTH_KEY); r1 = _sigScore(s, REPLAY_KEY);
        VM.expectRevert(RunVerifier.Expired.selector); arcade.submitScore(s, a1, r1);
    }

    function testTieLowerEntryWinsRegardlessOfOrder() public {
        uint256 a = _buy(alice, 1, 0);
        uint256 b = _buy(bob, 1, 0);
        _submit(b, 500);
        _submit(a, 500);
        require(arcade.weekOf(EPOCH).bestEntryId == a);
        uint256 c = _buy(bob, 1, 0);
        _submit(c, 499);
        require(arcade.weekOf(EPOCH).bestEntryId == a);
        uint256 d = _buy(bob, 1, 0);
        _submit(d, 501);
        require(arcade.weekOf(EPOCH).bestEntryId == d);
    }

    function testZeroMeterScoreStillWins() public {
        uint256 a = _buy(alice, 1, 0);
        _submit(a, 0);
        _toEnd(EPOCH);
        uint256 b0 = token.balanceOf(alice);
        arcade.settle();
        require(token.balanceOf(alice) - b0 == E / 2);
    }

    // ------------------------------------------------------------ settlement
    function testSettlePaysWholePotOnce() public {
        uint256 a = _buy(alice, 1, 0);
        uint256 b = _buy(bob, 1, 0);
        _buy(bob, 2, 1);
        _submit(a, 10); _submit(b, 20);
        VM.expectRevert(RunArcade.WeekOpen.selector); arcade.settle();
        _toEnd(EPOCH);
        uint256 b0 = token.balanceOf(bob);
        VM.prank(address(0xCAFE)); arcade.settle(); // permissionless
        require(token.balanceOf(bob) - b0 == 3.5e18, "pot");
        require(token.balanceOf(address(arcade)) == 0 && arcade.liabilities() == 0);
        require(arcade.weekOf(EPOCH).settled && arcade.nextUnsettledEpoch() == EPOCH + 1);
        VM.expectRevert(RunArcade.WeekOpen.selector); arcade.settle();
    }

    function testMultiweekRolloverNoLoss() public {
        _buy(alice, 3, 21); // 5 IMD to pot, no score
        VM.warp(arcade.epochStart(EPOCH + 1) + 10);
        _buy(bob, 2, 2); // 2.5 IMD, no score
        VM.warp(arcade.epochStart(EPOCH + 3) + 10); // weeks +2 skipped entirely
        uint256 id = _buy(alice, 1, 0); // 0.5 IMD
        _submit(id, 77);
        VM.warp(arcade.epochEnd(EPOCH + 3) + 5 * weeksSec());
        uint256 total = token.balanceOf(address(arcade));
        require(total == 8e18 && arcade.liabilities() == total);
        for (uint256 i; i < 3; i++) { arcade.settle(); _conserved(); }
        require(arcade.weekOf(EPOCH + 3).pot == total);
        uint256 a0 = token.balanceOf(alice);
        require(arcade.settle() == EPOCH + 3);
        require(token.balanceOf(alice) - a0 == total);
        require(token.balanceOf(address(arcade)) == 0 && arcade.liabilities() == 0);
        // catch-up for remaining empty weeks is O(1) each and moves 0
        arcade.settle();
        require(arcade.nextUnsettledEpoch() == EPOCH + 5);
    }

    function weeksSec() internal pure returns (uint256) { return 604_800; }

    function testDonationAccounting() public {
        _buy(alice, 1, 0);
        VM.prank(bob); token.transfer(address(arcade), 3 * E);
        require(arcade.liabilities() == E / 2);
        _conserved();
        require(arcade.absorbDonations() == 3 * E);
        require(arcade.absorbDonations() == 0);
        require(arcade.weekOf(EPOCH).pot == 3.5e18 && arcade.liabilities() == 3.5e18);
        uint256 id = _buy(bob, 1, 0);
        _submit(id, 1);
        _toEnd(EPOCH);
        uint256 b0 = token.balanceOf(bob);
        arcade.settle();
        require(token.balanceOf(bob) - b0 == 4e18 && token.balanceOf(address(arcade)) == 0);
    }

    function testSettleFailedPayoutReverts() public {
        uint256 id = _buy(alice, 1, 0);
        _submit(id, 1);
        _toEnd(EPOCH);
        token.setMode(4);
        VM.expectRevert(RunArcade.TokenTransferFailed.selector); arcade.settle();
        require(!arcade.weekOf(EPOCH).settled);
        token.setMode(0);
        arcade.settle();
    }

    function testFuzzConservation(uint8 n, uint256 seed) public {
        uint256 paid;
        for (uint256 i; i < uint256(n) % 12; i++) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            address w = r & 1 == 0 ? alice : bob;
            if (r % 3 == 0) { uint256 id = _buy(w, 1, 0); paid += E; _submit(id, r % 1000); }
            else if (r % 3 == 1 && !arcade.royalActive(w)) { _buy(w, 3, 21); paid += 10 * E; }
            else if (!arcade.ownsSkin(w, 1 + r % 20)) { _buy(w, 2, 1 + r % 20); paid += 5 * E; }
            _conserved();
        }
        require(token.balanceOf(address(arcade)) == paid / 2 && arcade.liabilities() == paid / 2);
        require(token.balanceOf(DEV) == paid / 4 && token.totalSupply() == 2000 * E - paid / 4);
        _toEnd(EPOCH);
        arcade.settle();
        uint256 rest = token.balanceOf(address(arcade));
        require(rest == arcade.liabilities());
    }

    // ------------------------------------------------------------ utils
    function _copy(RunVerifier.Admission memory a) internal pure returns (RunVerifier.Admission memory) {
        return RunVerifier.Admission(a.wallet, a.action, a.sku, a.epoch, a.nonce, a.expiry, a.rulesHash, a.termsHash, a.policyHash, a.seedCommitment);
    }

    function _copyS(RunVerifier.Score memory s) internal pure returns (RunVerifier.Score memory) {
        return RunVerifier.Score(s.wallet, s.sessionId, s.epoch, s.distanceMeters, s.royal, s.seedCommitment, s.rulesHash, s.replayHash, s.expiry);
    }

    function _malleate(bytes memory sig) internal pure returns (bytes memory) {
        bytes32 r; bytes32 s; uint8 v;
        assembly { r := mload(add(sig, 32)) s := mload(add(sig, 64)) v := byte(0, mload(add(sig, 96))) }
        uint256 n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;
        return abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
    }
}

/// @notice Fork conformance against pinned mainnet state. Skips unless IMD_FORK_RPC is set.
contract RunArcadeForkTest {
    Vm internal constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant IMD = 0xD34a99Bc0f67aE1bbd63C660e6d0b0dd03E263B7;
    uint256 internal constant PINNED_BLOCK = 26_511_406;
    bytes32 internal constant RUNTIME_CODEHASH = 0x79a1ae149d27d4aae006d4dd75cb834222c9623799bbf34359428aaf66fec3bf;

    function testForkImdHasNoBurn() public {
        string memory rpc = VM.envOr("IMD_FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        VM.createSelectFork(rpc, PINNED_BLOCK);
        require(IMD.codehash == RUNTIME_CODEHASH, "code identity");
        (, bytes memory d) = IMD.staticcall(abi.encodeWithSignature("decimals()"));
        require(abi.decode(d, (uint8)) == 18, "decimals");
        (bool ok,) = IMD.call(abi.encodeWithSignature("burn(uint256)", 1));
        require(!ok, "burn unexpectedly exists");
        (ok,) = IMD.call(abi.encodeWithSignature("transfer(address,uint256)", address(0), 0));
        require(!ok, "transfer to zero unexpectedly allowed");
        // A deployed RunArcade therefore cannot complete any purchase on mainnet (fails closed).
        RunVerifier v = new RunVerifier();
        RunArcade arcade = new RunArcade(v, address(0xA1), address(0xB2));
        require(arcade.UNIT() == 1e18);
    }
}
