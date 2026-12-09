// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EscrowTestBase, ReentrantToken, Reenterer} from "./RelayProofEscrow.Base.t.sol";
import {MaliciousAgentId} from "./RelayProofEscrow.Mocks.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

/// A malicious Agent ID contract tries to re-enter the escrow from inside balanceOf().
contract EscrowAgentIdReentrancyTest is EscrowTestBase {
    MaliciousAgentId internal mal;
    bytes32 internal constant P = keccak256("agentid-proof");

    function setUp() public override {
        super.setUp();
        mal = new MaliciousAgentId();
        escrow = new RelayProofEscrow(address(usdc), address(mal), evaluator, owner);
        mal.mint(agent);
        mal.mint(agent2);
    }

    function _guard() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }

    /// Payloads covering every state-changing entry point of the escrow.
    function _payloads(bytes32 id, bytes32 other) internal view returns (bytes[] memory p) {
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("inner-proof"));
        p = new bytes[](6);
        p[0] = abi.encodeCall(escrow.acceptTask, (other));
        p[1] = abi.encodeCall(escrow.releaseTask, (id));
        p[2] = abi.encodeCall(escrow.cancelTask, (id));
        p[3] = abi.encodeCall(escrow.refund, (id));
        p[4] = abi.encodeCall(escrow.createTask, (keccak256("nested"), SPEC, TESTS, REWARD, _deadline(), WINDOW));
        bytes memory noSig = new bytes(0);
        p[5] = abi.encodeCall(escrow.claim, (a, noSig));
    }

    /// Re-entry during acceptTask: with `bubble` the guard error surfaces and nothing changes.
    function test_AgentId_ReentryDuringAccept_BubblingRevertRollsBack() public {
        bytes32 id = _create(OFF);
        bytes32 other = _create(keccak256("other"));
        bytes[] memory p = _payloads(id, other);
        for (uint256 i; i < p.length; i++) {
            mal.setAttack(address(escrow), p[i], true);
            vm.prank(agent);
            vm.expectRevert(_guard());
            escrow.acceptTask(id);
            assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Open), "state changed");
            assertEq(_taskAgent(id), address(0));
        }
        assertEq(usdc.balanceOf(address(escrow)), 2 * REWARD);
    }

    /// Re-entry during acceptTask that is swallowed by the malicious contract: every inner call was
    /// blocked by the guard (otherwise balanceOf returns 0 and acceptTask would revert AgentIdRequired).
    function test_AgentId_ReentryDuringAccept_AllInnerCallsBlocked() public {
        bytes32 id = _create(OFF);
        bytes32 other = _create(keccak256("other"));
        bytes[] memory p = _payloads(id, other);
        for (uint256 i; i < p.length; i++) {
            mal.setAttack(address(escrow), p[i], false);
            bytes32 fresh = _create(keccak256(abi.encode("fresh", i)));
            vm.prank(agent2);
            escrow.acceptTask(fresh);
            assertEq(_taskAgent(fresh), agent2, "accept should succeed once inner call is blocked");
        }
        // the targeted tasks were not touched by any inner call
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Open));
        assertEq(uint8(_state(other)), uint8(RelayProofEscrow.State.Open));
        assertEq(usdc.balanceOf(address(escrow)), (2 + p.length) * REWARD);
    }

    /// Re-entry during claim (balanceOf is consulted there too): bubbling revert -> atomic rollback.
    function test_AgentId_ReentryDuringClaim_BubblingRevertRollsBack() public {
        bytes32 id = _create(OFF);
        bytes32 other = _create(keccak256("other"));
        _accept(id, agent);
        bytes[] memory p = _payloads(id, other);
        RelayProofEscrow.Attestation memory a = _att(id, agent, P);
        bytes memory sig = _sign(evalPk, a);
        for (uint256 i; i < p.length; i++) {
            mal.setAttack(address(escrow), p[i], true);
            vm.prank(agent);
            vm.expectRevert(_guard());
            escrow.claim(a, sig);
            assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Accepted));
            assertFalse(escrow.proofPackUsed(P));
            assertEq(usdc.balanceOf(agent), 0);
        }
        assertEq(usdc.balanceOf(address(escrow)), 2 * REWARD);
    }

    /// Swallowed re-entry during claim: the agent is paid exactly once.
    function test_AgentId_ReentryDuringClaim_PaidExactlyOnce() public {
        bytes32 id = _create(OFF);
        bytes32 other = _create(keccak256("other"));
        _accept(id, agent);
        bytes[] memory p = _payloads(id, other);
        mal.setAttack(address(escrow), p[2], false); // cancelTask(id) from the malicious contract
        RelayProofEscrow.Attestation memory a = _att(id, agent, P);
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent);
        escrow.claim(a, sig);
        assertEq(usdc.balanceOf(agent), REWARD);
        assertEq(usdc.balanceOf(address(escrow)), REWARD); // `other` still funded
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
        assertEq(uint8(_state(other)), uint8(RelayProofEscrow.State.Open));
    }

    /// Re-entry during a takeover accept (previous agent's lease expired): bubbling revert leaves lease untouched.
    function test_AgentId_ReentryDuringTakeover_RollsBackLease() public {
        bytes32 id = _create(OFF);
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        mal.setAttack(address(escrow), abi.encodeCall(escrow.releaseTask, (id)), true);
        vm.prank(agent2);
        vm.expectRevert(_guard());
        escrow.acceptTask(id);
        assertEq(_taskAgent(id), agent);
        assertFalse(escrow.agentReleased(id, agent));
    }
}

/// Extra malicious-token re-entry attempts from the payout/deposit hook.
contract EscrowTokenReentrancyExtraTest is EscrowTestBase {
    ReentrantToken internal tok;
    Reenterer internal re;
    bytes32 internal constant P = keccak256("reentrant-proof-2");

    function setUp() public override {
        super.setUp();
        tok = new ReentrantToken();
        escrow = _deploy(address(tok));
        re = new Reenterer(escrow);
        ids.mint(address(re));
        tok.mint(funder, 100 * REWARD);
        tok.mint(address(re), 100 * REWARD);
        re.approveToken(tok);
    }

    function _claimWithHook(bytes memory payload) internal returns (bytes32 id) {
        id = _create(OFF);
        _create(keccak256("other")); // keeps extra balance in escrow so a double payout would be possible
        re.accept(id);
        RelayProofEscrow.Attestation memory a = _att(id, address(re), P);
        bytes memory sig = _sign(evalPk, a);
        re.setPayload(payload, false);
        tok.setHook(address(re));
        re.claim(a, sig);
        assertEq(re.attempts(), 1);
        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(tok.balanceOf(address(re)), 100 * REWARD + REWARD, "paid exactly once");
        assertEq(tok.balanceOf(address(escrow)), REWARD, "only the other task remains");
    }

    function test_TokenReentry_DuringClaimPayout_AcceptBlocked() public {
        bytes32 other = escrow.taskIdFor(funder, keccak256("other"));
        _claimWithHook(abi.encodeCall(escrow.acceptTask, (other)));
        assertEq(uint8(_state(other)), uint8(RelayProofEscrow.State.Open));
    }

    function test_TokenReentry_DuringClaimPayout_CancelBlocked() public {
        bytes32 id = escrow.taskIdFor(funder, OFF);
        _claimWithHook(abi.encodeCall(escrow.cancelTask, (id)));
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
    }

    function test_TokenReentry_DuringClaimPayout_CreateBlocked() public {
        _claimWithHook(
            abi.encodeCall(escrow.createTask, (keccak256("nested"), SPEC, TESTS, REWARD, _deadline(), WINDOW))
        );
        assertEq(uint8(_state(escrow.taskIdFor(address(re), keccak256("nested")))), uint8(RelayProofEscrow.State.None));
    }

    /// A refund payout to a contract funder re-enters cancel of a different, still-open task of the same funder.
    function test_TokenReentry_DuringRefund_CancelOfOtherTaskBlocked() public {
        vm.prank(address(re));
        bytes32 id = re.create(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.prank(address(re));
        bytes32 id2 = re.create(keccak256("second"), SPEC, TESTS, REWARD, _deadline(), WINDOW);
        uint256 before = tok.balanceOf(address(re));
        re.setPayload(abi.encodeCall(escrow.cancelTask, (id2)), false);
        tok.setHook(address(re));
        vm.warp(_taskDeadline(id) + 1);
        escrow.refund(id);
        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(tok.balanceOf(address(re)), before + REWARD);
        assertEq(uint8(_state(id2)), uint8(RelayProofEscrow.State.Open));
        assertEq(tok.balanceOf(address(escrow)), REWARD);
    }
}
