// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EscrowTestBase, FeeToken, FalseToken} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowCreateTest is EscrowTestBase {
    // ---------------- constructor ----------------

    function test_Constructor_SetsState() public view {
        assertEq(address(escrow.usdc()), address(usdc));
        assertEq(address(escrow.agentId()), address(ids));
        assertEq(escrow.evaluator(), evaluator);
        assertEq(escrow.owner(), owner);
        assertEq(escrow.pendingEvaluator(), address(0));
        assertEq(escrow.EVALUATOR_DELAY(), 2 days);
    }

    function test_Constructor_EmitsEvaluatorActivated() public {
        vm.expectEmit(true, true, false, false);
        emit RelayProofEscrow.EvaluatorActivated(address(0), evaluator);
        new RelayProofEscrow(address(usdc), address(ids), evaluator, owner);
    }

    function test_Constructor_RevertsZeroUsdc() public {
        vm.expectRevert(RelayProofEscrow.ZeroAddress.selector);
        new RelayProofEscrow(address(0), address(ids), evaluator, owner);
    }

    function test_Constructor_RevertsZeroAgentId() public {
        vm.expectRevert(RelayProofEscrow.ZeroAddress.selector);
        new RelayProofEscrow(address(usdc), address(0), evaluator, owner);
    }

    function test_Constructor_RevertsZeroEvaluator() public {
        vm.expectRevert(RelayProofEscrow.ZeroAddress.selector);
        new RelayProofEscrow(address(usdc), address(ids), address(0), owner);
    }

    /// The base Ownable constructor runs first, so a zero owner surfaces as OwnableInvalidOwner.
    function test_Constructor_RevertsZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new RelayProofEscrow(address(usdc), address(ids), evaluator, address(0));
    }

    function test_Constructor_RevertsUsdcNoCode() public {
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AddressHasNoCode.selector, stranger));
        new RelayProofEscrow(stranger, address(ids), evaluator, owner);
    }

    function test_Constructor_RevertsAgentIdNoCode() public {
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AddressHasNoCode.selector, stranger));
        new RelayProofEscrow(address(usdc), stranger, evaluator, owner);
    }

    // ---------------- createTask ----------------

    function test_TaskIdFor_IsFunderScoped() public view {
        bytes32 a = escrow.taskIdFor(funder, OFF);
        assertEq(a, keccak256(abi.encode(funder, OFF)));
        assertNotEq(a, escrow.taskIdFor(stranger, OFF));
    }

    function test_CreateTask_PullsExactDepositAndStoresTask() public {
        uint64 dl = _deadline();
        uint256 bal = usdc.balanceOf(funder);
        bytes32 id = _createFull(OFF, REWARD, dl, WINDOW);

        assertEq(id, escrow.taskIdFor(funder, OFF));
        assertEq(usdc.balanceOf(address(escrow)), REWARD);
        assertEq(usdc.balanceOf(funder), bal - REWARD);

        (address f, address ag, uint256 r, uint64 d, RelayProofEscrow.State s, bytes32 sp, bytes32 ts, address ev, uint32 w, uint64 acc) =
            escrow.tasks(id);
        assertEq(f, funder);
        assertEq(ag, address(0));
        assertEq(r, REWARD);
        assertEq(d, dl);
        assertEq(uint8(s), uint8(RelayProofEscrow.State.Open));
        assertEq(sp, SPEC);
        assertEq(ts, TESTS);
        assertEq(ev, evaluator);
        assertEq(w, WINDOW);
        assertEq(acc, 0);
    }

    function test_CreateTask_EmitsTaskCreated() public {
        uint64 dl = _deadline();
        bytes32 id = escrow.taskIdFor(funder, OFF);
        vm.startPrank(funder);
        usdc.approve(address(escrow), REWARD);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit RelayProofEscrow.TaskCreated(id, funder, REWARD, dl, SPEC, TESTS, OFF);
        escrow.createTask(OFF, SPEC, TESTS, REWARD, dl, WINDOW);
        vm.stopPrank();
    }

    function test_CreateTask_SameOffchainIdDifferentFunders() public {
        bytes32 id1 = _create(OFF);
        usdc.mint(stranger, REWARD);
        vm.startPrank(stranger);
        usdc.approve(address(escrow), REWARD);
        bytes32 id2 = escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
        assertNotEq(id1, id2);
        assertEq(usdc.balanceOf(address(escrow)), 2 * REWARD);
    }

    function test_CreateTask_RevertsZeroSpecHash() public {
        vm.prank(funder);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidHashes.selector, true, false));
        escrow.createTask(OFF, bytes32(0), TESTS, REWARD, _deadline(), WINDOW);
    }

    function test_CreateTask_RevertsZeroTestHash() public {
        vm.prank(funder);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidHashes.selector, false, true));
        escrow.createTask(OFF, SPEC, bytes32(0), REWARD, _deadline(), WINDOW);
    }

    function test_CreateTask_RevertsZeroReward() public {
        vm.prank(funder);
        vm.expectRevert(RelayProofEscrow.ZeroReward.selector);
        escrow.createTask(OFF, SPEC, TESTS, 0, _deadline(), WINDOW);
    }

    function test_CreateTask_DeadlineBoundsInclusive() public {
        uint64 minDl = uint64(block.timestamp + 1 hours);
        uint64 maxDl = uint64(block.timestamp + 365 days);
        _createFull(keccak256("min"), REWARD, minDl, WINDOW);
        _createFull(keccak256("max"), REWARD, maxDl, WINDOW);
    }

    function test_CreateTask_RevertsDeadlineTooSoon() public {
        uint64 dl = uint64(block.timestamp + 1 hours - 1);
        vm.prank(funder);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidDeadline.selector, dl, block.timestamp + 1 hours, block.timestamp + 365 days
            )
        );
        escrow.createTask(OFF, SPEC, TESTS, REWARD, dl, WINDOW);
    }

    function test_CreateTask_RevertsDeadlineTooFar() public {
        uint64 dl = uint64(block.timestamp + 365 days + 1);
        vm.prank(funder);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidDeadline.selector, dl, block.timestamp + 1 hours, block.timestamp + 365 days
            )
        );
        escrow.createTask(OFF, SPEC, TESTS, REWARD, dl, WINDOW);
    }

    function test_CreateTask_WorkWindowBoundsInclusive() public {
        _createFull(keccak256("min"), REWARD, _deadline(), 1 hours);
        _createFull(keccak256("max"), REWARD, _deadline(), 30 days);
    }

    function test_CreateTask_RevertsWorkWindowTooShort() public {
        vm.prank(funder);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidWorkWindow.selector, uint32(1 hours - 1)));
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), 1 hours - 1);
    }

    function test_CreateTask_RevertsWorkWindowTooLong() public {
        vm.prank(funder);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidWorkWindow.selector, uint32(30 days + 1)));
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), 30 days + 1);
    }

    function test_CreateTask_RevertsReusedIdWhileOpen() public {
        bytes32 id = _create(OFF);
        vm.prank(funder);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector, id, RelayProofEscrow.State.Open, RelayProofEscrow.State.None
            )
        );
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
    }

    function test_CreateTask_RevertsReusedIdAfterTermination() public {
        bytes32 id = _create(OFF);
        vm.prank(funder);
        escrow.cancelTask(id);
        vm.prank(funder);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector,
                id,
                RelayProofEscrow.State.Cancelled,
                RelayProofEscrow.State.None
            )
        );
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
    }

    function test_CreateTask_RevertsWithoutAllowance() public {
        vm.prank(stranger);
        vm.expectRevert();
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
    }

    function test_CreateTask_RejectsFeeOnTransferToken() public {
        FeeToken fee = new FeeToken();
        RelayProofEscrow e = _deploy(address(fee));
        fee.mint(funder, REWARD);
        bytes32 id = e.taskIdFor(funder, OFF);
        vm.startPrank(funder);
        fee.approve(address(e), REWARD);
        vm.expectRevert(
            abi.encodeWithSelector(RelayProofEscrow.InexactDeposit.selector, id, REWARD, 0, REWARD - REWARD / 100)
        );
        e.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
        assertEq(fee.balanceOf(funder), REWARD);
        assertEq(fee.balanceOf(address(e)), 0);
    }

    function test_CreateTask_RevertsWhenTokenReturnsFalse() public {
        FalseToken ft = new FalseToken();
        RelayProofEscrow e = _deploy(address(ft));
        ft.mint(funder, REWARD);
        vm.startPrank(funder);
        ft.approve(address(e), REWARD);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(ft)));
        e.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
    }

    // ---------------- acceptTask ----------------

    function test_AcceptTask_Success() public {
        bytes32 id = _create(OFF);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit RelayProofEscrow.TaskAccepted(id, agent);
        _accept(id, agent);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Accepted));
        assertEq(_taskAgent(id), agent);
        assertEq(_acceptedAt(id), uint64(block.timestamp));
    }

    function test_AcceptTask_RevertsWithoutAgentId() public {
        bytes32 id = _create(OFF);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentIdRequired.selector, id, stranger));
        escrow.acceptTask(id);
    }

    function test_AcceptTask_RevertsFunder() public {
        ids.mint(funder);
        bytes32 id = _create(OFF);
        vm.prank(funder);
        vm.expectRevert(RelayProofEscrow.FunderCannotAccept.selector);
        escrow.acceptTask(id);
    }

    function test_AcceptTask_RevertsAtDeadline() public {
        bytes32 id = _create(OFF);
        uint64 dl = _taskDeadline(id);
        vm.warp(dl);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AcceptanceClosed.selector, id, dl));
        escrow.acceptTask(id);
    }

    function test_AcceptTask_OkOneSecondBeforeDeadline() public {
        bytes32 id = _create(OFF);
        vm.warp(_taskDeadline(id) - 1);
        _accept(id, agent);
        assertEq(_taskAgent(id), agent);
    }

    function test_AcceptTask_RevertsWhenAlreadyAccepted() public {
        bytes32 id = _create(OFF);
        _accept(id, agent);
        vm.prank(agent2);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector,
                id,
                RelayProofEscrow.State.Accepted,
                RelayProofEscrow.State.Open
            )
        );
        escrow.acceptTask(id);
    }

    function test_AcceptTask_RevertsNonexistentTask() public {
        bytes32 id = keccak256("nope");
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector, id, RelayProofEscrow.State.None, RelayProofEscrow.State.Open
            )
        );
        escrow.acceptTask(id);
    }

    function test_AcceptTask_RevertsWhenCancelled() public {
        bytes32 id = _create(OFF);
        vm.prank(funder);
        escrow.cancelTask(id);
        vm.prank(agent);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector,
                id,
                RelayProofEscrow.State.Cancelled,
                RelayProofEscrow.State.Open
            )
        );
        escrow.acceptTask(id);
    }
}
