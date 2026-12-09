// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowFuzzTest is EscrowTestBase {
    uint256 internal constant SECP_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function testFuzz_CreateTask_StoresAndPullsExactReward(uint256 reward, uint256 dlOff, uint256 win, bytes32 off)
        public
    {
        reward = bound(reward, 1, 1e30);
        dlOff = bound(dlOff, 1 hours, 365 days);
        win = bound(win, 1 hours, 30 days);
        uint256 bal = usdc.balanceOf(funder);

        bytes32 id = _createFull(off, reward, uint64(block.timestamp + dlOff), uint32(win));

        assertEq(id, escrow.taskIdFor(funder, off));
        assertEq(usdc.balanceOf(address(escrow)), reward);
        assertEq(usdc.balanceOf(funder), bal - reward);
        assertEq(_taskReward(id), reward);
        assertEq(_taskDeadline(id), uint64(block.timestamp + dlOff));
    }

    function testFuzz_CreateTask_RevertsDeadlineOutOfRange(uint256 dlOff, bool tooLate) public {
        uint64 dl;
        if (tooLate) dl = uint64(block.timestamp + bound(dlOff, 365 days + 1, 3650 days));
        else dl = uint64(block.timestamp + bound(dlOff, 0, 1 hours - 1));
        vm.prank(funder);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidDeadline.selector, dl, block.timestamp + 1 hours, block.timestamp + 365 days
            )
        );
        escrow.createTask(OFF, SPEC, TESTS, REWARD, dl, WINDOW);
    }

    function testFuzz_CreateTask_RevertsWorkWindowOutOfRange(uint32 win) public {
        vm.assume(win < 1 hours || win > 30 days);
        vm.prank(funder);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidWorkWindow.selector, win));
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), win);
    }

    function testFuzz_TaskIdFor_UniquePerFunder(address a, address b, bytes32 off) public view {
        vm.assume(a != b);
        assertNotEq(escrow.taskIdFor(a, off), escrow.taskIdFor(b, off));
    }

    /// Claim succeeds iff t <= min(deadline, acceptedAt + window), and pays exactly the reward.
    function testFuzz_Claim_Timing(uint256 reward, uint256 dlOff, uint256 win, uint256 t) public {
        reward = bound(reward, 1, 1e30);
        dlOff = bound(dlOff, 1 hours, 365 days);
        win = bound(win, 1 hours, 30 days);
        t = bound(t, 0, 400 days);
        bytes32 id = _createFull(OFF, reward, uint64(T0 + dlOff), uint32(win));
        _accept(id, agent);
        vm.warp(T0 + t);

        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent);
        if (t <= dlOff && t <= win) {
            escrow.claim(a, sig);
            assertEq(usdc.balanceOf(agent), reward);
            assertEq(usdc.balanceOf(address(escrow)), 0);
        } else {
            // the contract checks the work window first, then the deadline
            if (t > win) {
                vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.WorkWindowElapsed.selector, id, T0 + win));
            } else {
                vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.ClaimWindowClosed.selector, id, uint64(T0 + dlOff)));
            }
            escrow.claim(a, sig);
            assertEq(usdc.balanceOf(agent), 0);
        }
    }

    /// Refund works iff strictly after the deadline and always returns exactly the reward to the funder.
    function testFuzz_Refund_Timing(uint256 reward, uint256 dlOff, uint256 t, bool accepted) public {
        reward = bound(reward, 1, 1e30);
        dlOff = bound(dlOff, 1 hours, 365 days);
        t = bound(t, 0, 400 days);
        bytes32 id = _createFull(OFF, reward, uint64(T0 + dlOff), WINDOW);
        if (accepted) _accept(id, agent);
        vm.warp(T0 + t);
        uint256 bal = usdc.balanceOf(funder);
        if (t > dlOff) {
            vm.prank(stranger);
            escrow.refund(id);
            assertEq(usdc.balanceOf(funder), bal + reward);
            assertEq(usdc.balanceOf(stranger), 0);
            assertEq(usdc.balanceOf(agent), 0);
        } else {
            vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.RefundNotAvailable.selector, id, uint64(T0 + dlOff)));
            escrow.refund(id);
        }
    }

    /// Release succeeds iff strictly after acceptedAt + window.
    function testFuzz_Release_Timing(uint256 win, uint256 t) public {
        win = bound(win, 1 hours, 30 days);
        t = bound(t, 0, 60 days);
        bytes32 id = _createFull(OFF, REWARD, uint64(T0 + 365 days), uint32(win));
        _accept(id, agent);
        vm.warp(T0 + t);
        if (t > win) {
            escrow.releaseTask(id);
            assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Open));
        } else {
            vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.WorkWindowNotElapsed.selector, id, T0 + win));
            escrow.releaseTask(id);
        }
    }

    /// Any attestation signed by a key other than the task's evaluator is rejected.
    function testFuzz_Claim_RejectsForeignSigner(uint256 pk) public {
        pk = bound(pk, 1, SECP_N - 1);
        vm.assume(pk != evalPk);
        bytes32 id = _create(OFF);
        _accept(id, agent);
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(pk, a);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, id, evaluator));
        escrow.claim(a, sig);
    }

    /// Cancel returns exactly the reward to the funder; nobody else gains.
    function testFuzz_Cancel_ReturnsExactReward(uint256 reward) public {
        reward = bound(reward, 1, 1e30);
        bytes32 id = _createFull(OFF, reward, _deadline(), WINDOW);
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(funder);
        escrow.cancelTask(id);
        assertEq(usdc.balanceOf(funder), bal + reward);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }
}
