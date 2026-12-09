// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {EscrowTestBase} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

/// Per-task evaluator snapshot, rotation corner cases and the owner's lack of power over funds.
contract EscrowRotationTest is EscrowTestBase {
    function _unauth(address who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, who);
    }

    function _rotate(address to) internal {
        vm.prank(owner);
        escrow.proposeEvaluator(to);
        vm.warp(block.timestamp + 2 days);
        escrow.activateEvaluator();
    }

    /// A signature from an evaluator rotated in AFTER funding is rejected for that task.
    function test_Rotation_SigFromEvaluatorRotatedInAfterFundingRejected() public {
        bytes32 id = _createFull(OFF, REWARD, uint64(T0 + 30 days), 10 days);
        _accept(id, agent);
        _rotate(evaluator2);
        assertEq(escrow.evaluator(), evaluator2);

        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory newSig = _sign(evalPk2, a);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, id, evaluator));
        escrow.claim(a, newSig);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Accepted));
        assertEq(usdc.balanceOf(address(escrow)), REWARD);

        bytes memory oldSig = _sign(evalPk, a);
        vm.prank(agent);
        escrow.claim(a, oldSig);
        assertEq(usdc.balanceOf(agent), REWARD);
    }

    /// A task funded while a proposal is merely pending still snapshots the old evaluator.
    function test_Rotation_TaskFundedWhileProposalPendingUsesCurrentEvaluator() public {
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 1 days);
        bytes32 id = _createFull(OFF, REWARD, uint64(T0 + 30 days), 10 days);
        _accept(id, agent);
        vm.warp(T0 + 3 days);
        escrow.activateEvaluator();

        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory newSig = _sign(evalPk2, a);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, id, evaluator));
        escrow.claim(a, newSig);
    }

    /// Tasks funded before and after a rotation each accept only their own evaluator, concurrently.
    function test_Rotation_EachTaskKeepsOwnEvaluatorConcurrently() public {
        bytes32 oldId = _createFull(keccak256("old"), REWARD, uint64(T0 + 30 days), 10 days);
        _rotate(evaluator2);
        bytes32 newId = _createFull(keccak256("new"), REWARD, uint64(block.timestamp + 30 days), 10 days);
        _accept(oldId, agent);
        _accept(newId, agent2);

        RelayProofEscrow.Attestation memory aOld = _att(oldId, agent, keccak256("p1"));
        RelayProofEscrow.Attestation memory aNew = _att(newId, agent2, keccak256("p2"));
        bytes memory sigOldTaskNewKey = _sign(evalPk2, aOld);
        bytes memory sigNewTaskOldKey = _sign(evalPk, aNew);
        bytes memory sigOldTaskOldKey = _sign(evalPk, aOld);
        bytes memory sigNewTaskNewKey = _sign(evalPk2, aNew);

        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, oldId, evaluator));
        escrow.claim(aOld, sigOldTaskNewKey);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, newId, evaluator2));
        escrow.claim(aNew, sigNewTaskOldKey);

        vm.prank(agent);
        escrow.claim(aOld, sigOldTaskOldKey);
        vm.prank(agent2);
        escrow.claim(aNew, sigNewTaskNewKey);
        assertEq(usdc.balanceOf(agent), REWARD);
        assertEq(usdc.balanceOf(agent2), REWARD);
    }

    function test_Rotation_CancelledProposalNeverActivatesAndTasksUseOldEvaluator() public {
        vm.startPrank(owner);
        escrow.proposeEvaluator(evaluator2);
        escrow.cancelEvaluatorChange();
        vm.stopPrank();
        vm.warp(T0 + 5 days);
        vm.expectRevert(RelayProofEscrow.NoPendingEvaluator.selector);
        escrow.activateEvaluator();
        bytes32 id = _create(OFF);
        (,,,,,,, address ev,,) = escrow.tasks(id);
        assertEq(ev, evaluator);
    }

    function test_Rotation_ProposingCurrentEvaluatorAfterRotationReverts() public {
        _rotate(evaluator2);
        vm.prank(owner);
        vm.expectRevert(RelayProofEscrow.EvaluatorUnchanged.selector);
        escrow.proposeEvaluator(evaluator2);
    }

    function test_Rotation_CanRotateBackToPreviousEvaluator() public {
        _rotate(evaluator2);
        _rotate(evaluator);
        assertEq(escrow.evaluator(), evaluator);
    }

    function test_Rotation_ProposeAllowedWhileAnotherPendingAndRestartsDelay() public {
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 2 days - 1);
        address third = makeAddr("third");
        vm.prank(owner);
        escrow.proposeEvaluator(third);
        vm.warp(T0 + 2 days); // old proposal would be activatable; the restarted one is not
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.EvaluatorDelayNotElapsed.selector, T0 + 4 days - 1, T0 + 2 days
            )
        );
        escrow.activateEvaluator();
    }

    function test_Rotation_CancelAfterActivationReverts() public {
        _rotate(evaluator2);
        vm.prank(owner);
        vm.expectRevert(RelayProofEscrow.NoPendingEvaluator.selector);
        escrow.cancelEvaluatorChange();
    }

    function test_Rotation_ProposeOnlyOwnerCancelOnlyOwnerActivateAnyone() public {
        vm.prank(agent);
        vm.expectRevert(_unauth(agent));
        escrow.proposeEvaluator(evaluator2);
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.prank(agent);
        vm.expectRevert(_unauth(agent));
        escrow.cancelEvaluatorChange();
        vm.warp(T0 + 2 days);
        vm.prank(agent);
        escrow.activateEvaluator();
        assertEq(escrow.evaluator(), evaluator2);
    }

    // ---------------- ownership ----------------

    function test_Ownership_NewOwnerInheritsEvaluatorPowers() public {
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.prank(owner);
        escrow.transferOwnership(newOwner);
        vm.prank(newOwner);
        escrow.acceptOwnership();

        vm.prank(owner);
        vm.expectRevert(_unauth(owner));
        escrow.cancelEvaluatorChange();
        vm.prank(newOwner);
        escrow.cancelEvaluatorChange();
        assertEq(escrow.pendingEvaluator(), address(0));
    }

    function test_Ownership_SecondTransferOverwritesPendingOwner() public {
        address o1 = makeAddr("o1");
        address o2 = makeAddr("o2");
        vm.startPrank(owner);
        escrow.transferOwnership(o1);
        escrow.transferOwnership(o2);
        vm.stopPrank();
        assertEq(escrow.pendingOwner(), o2);
        vm.prank(o1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, o1));
        escrow.acceptOwnership();
    }

    function test_Ownership_RenounceDisabledAfterTransferToo() public {
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        escrow.transferOwnership(newOwner);
        vm.prank(newOwner);
        escrow.acceptOwnership();
        vm.prank(newOwner);
        vm.expectRevert(RelayProofEscrow.OwnershipRenunciationDisabled.selector);
        escrow.renounceOwnership();
        assertEq(escrow.owner(), newOwner);
    }

    /// The owner has no special rights over user funds or tasks.
    function test_Owner_CannotCancelReleaseOrAcceptTasksOfOthers() public {
        bytes32 id = _create(OFF);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotFunder.selector, id, owner));
        escrow.cancelTask(id);

        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotFunder.selector, id, owner));
        escrow.cancelTask(id);

        // owner-initiated refund goes to the funder
        vm.warp(_taskDeadline(id) + 1);
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(owner);
        escrow.refund(id);
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(owner), 0);
    }
}
