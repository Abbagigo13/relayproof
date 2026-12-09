// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

/// Fuzzing over rewards and times around the deadline / acceptedAt + workWindow boundaries.
contract EscrowFuzzTimingTest is EscrowTestBase {
    /// Claim after a late acceptance: valid iff now <= acceptedAt + window AND now <= deadline.
    function testFuzz_Claim_LateAcceptanceBoundaries(uint256 reward, uint256 dlOff, uint256 win, uint256 ta, uint256 tc)
        public
    {
        reward = bound(reward, 1, 1e30);
        dlOff = bound(dlOff, 1 hours, 365 days);
        win = bound(win, 1 hours, 30 days);
        ta = bound(ta, 0, dlOff - 1); // acceptance strictly before the deadline
        tc = bound(tc, ta, dlOff + 31 days);
        bytes32 id = _createFull(OFF, reward, uint64(T0 + dlOff), uint32(win));
        vm.warp(T0 + ta);
        _accept(id, agent);
        vm.warp(T0 + tc);

        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        bool windowOk = tc <= ta + win;
        bool deadlineOk = tc <= dlOff;
        vm.prank(agent);
        if (windowOk && deadlineOk) {
            escrow.claim(a, sig);
            assertEq(usdc.balanceOf(agent), reward);
            assertEq(usdc.balanceOf(address(escrow)), 0);
            assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
        } else {
            if (!windowOk) {
                vm.expectRevert(
                    abi.encodeWithSelector(RelayProofEscrow.WorkWindowElapsed.selector, id, T0 + ta + win)
                );
            } else {
                vm.expectRevert(
                    abi.encodeWithSelector(RelayProofEscrow.ClaimWindowClosed.selector, id, uint64(T0 + dlOff))
                );
            }
            escrow.claim(a, sig);
        }
    }

    /// Takeover via acceptTask: valid iff now > acceptedAt + window AND now < deadline.
    function testFuzz_Takeover_Timing(uint256 dlOff, uint256 win, uint256 t) public {
        dlOff = bound(dlOff, 1 hours, 365 days);
        win = bound(win, 1 hours, 30 days);
        t = bound(t, 0, dlOff + 31 days);
        bytes32 id = _createFull(OFF, REWARD, uint64(T0 + dlOff), uint32(win));
        _accept(id, agent);
        vm.warp(T0 + t);
        vm.prank(agent2);
        if (t <= win) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    RelayProofEscrow.InvalidState.selector, id, RelayProofEscrow.State.Accepted, RelayProofEscrow.State.Open
                )
            );
            escrow.acceptTask(id);
        } else if (t >= dlOff) {
            vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AcceptanceClosed.selector, id, uint64(T0 + dlOff)));
            escrow.acceptTask(id);
        } else {
            escrow.acceptTask(id);
            assertEq(_taskAgent(id), agent2);
            assertTrue(escrow.agentReleased(id, agent));
            assertEq(_acceptedAt(id), uint64(T0 + t));
        }
    }

    /// Cancel of an Accepted task: funder only, only strictly after acceptedAt + window; reward goes to the funder.
    function testFuzz_Cancel_AcceptedTiming(uint256 reward, uint256 win, uint256 t) public {
        reward = bound(reward, 1, 1e30);
        win = bound(win, 1 hours, 30 days);
        t = bound(t, 0, 60 days);
        bytes32 id = _createFull(OFF, reward, uint64(T0 + 365 days), uint32(win));
        _accept(id, agent);
        vm.warp(T0 + t);
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(funder);
        if (t > win) {
            escrow.cancelTask(id);
            assertEq(usdc.balanceOf(funder), bal + reward);
            assertEq(usdc.balanceOf(agent), 0);
            assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Cancelled));
        } else {
            vm.expectRevert(
                abi.encodeWithSelector(
                    RelayProofEscrow.InvalidState.selector, id, RelayProofEscrow.State.Accepted, RelayProofEscrow.State.Open
                )
            );
            escrow.cancelTask(id);
            assertEq(usdc.balanceOf(funder), bal);
        }
    }

    /// issuedAt in the future always rejected; in the past/now accepted.
    function testFuzz_Claim_IssuedAt(uint256 offset, bool future) public {
        offset = bound(offset, 1, 100 days);
        bytes32 id = _create(OFF);
        _accept(id, agent);
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        a.issuedAt = future ? uint64(block.timestamp + offset) : uint64(block.timestamp - offset);
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent);
        if (future) {
            vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.FutureAttestation.selector, a.issuedAt, block.timestamp));
            escrow.claim(a, sig);
        } else {
            escrow.claim(a, sig);
            assertEq(usdc.balanceOf(agent), REWARD);
        }
    }

    /// Refund from Open or Accepted goes to the funder only, for every caller, and only after the deadline.
    function testFuzz_Refund_AlwaysToFunder(uint256 reward, address caller, bool accepted, uint256 extra) public {
        reward = bound(reward, 1, 1e30);
        extra = bound(extra, 1, 100 days);
        vm.assume(caller != address(escrow) && caller != funder && caller != address(vm));
        bytes32 id = _createFull(OFF, reward, uint64(T0 + 7 days), WINDOW);
        if (accepted) _accept(id, agent);
        vm.warp(T0 + 7 days + extra);
        uint256 funderBal = usdc.balanceOf(funder);
        uint256 callerBal = usdc.balanceOf(caller);
        vm.prank(caller);
        escrow.refund(id);
        assertEq(usdc.balanceOf(funder), funderBal + reward);
        assertEq(usdc.balanceOf(caller), callerBal);
        assertEq(usdc.balanceOf(agent), 0);
    }

    /// Wrong evaluator-signed fields: any mutated signed field invalidates the signature (never pays).
    function testFuzz_Claim_MutatedFieldRejected(uint8 which, bytes32 salt) public {
        bytes32 id = _create(OFF);
        _accept(id, agent);
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        which = uint8(bound(which, 0, 2));
        vm.assume(salt != a.proofPackId && salt != a.artifactHash && salt != a.reportHash);
        if (which == 0) a.proofPackId = salt;
        else if (which == 1) a.artifactHash = salt;
        else a.reportHash = salt;
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, id, evaluator));
        escrow.claim(a, sig);
        assertEq(usdc.balanceOf(agent), 0);
    }
}
