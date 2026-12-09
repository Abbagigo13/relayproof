// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EscrowTestBase, FalseToken} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowLifecycleTest is EscrowTestBase {
    bytes32 internal id;
    RelayProofEscrow.State internal constant OPEN = RelayProofEscrow.State.Open;
    RelayProofEscrow.State internal constant ACCEPTED = RelayProofEscrow.State.Accepted;

    function setUp() public override {
        super.setUp();
        id = _create(OFF);
    }

    function _invalidState(bytes32 t, RelayProofEscrow.State actual, RelayProofEscrow.State expected)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodeWithSelector(RelayProofEscrow.InvalidState.selector, t, actual, expected);
    }

    // ---------------- releaseTask ----------------

    function test_Release_RevertsWhenOpen() public {
        vm.expectRevert(_invalidState(id, OPEN, ACCEPTED));
        escrow.releaseTask(id);
    }

    function test_Release_RevertsDuringAndAtEndOfWorkWindow() public {
        _accept(id, agent);
        vm.warp(T0 + 1);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.WorkWindowNotElapsed.selector, id, T0 + WINDOW));
        escrow.releaseTask(id);
        vm.warp(T0 + WINDOW);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.WorkWindowNotElapsed.selector, id, T0 + WINDOW));
        escrow.releaseTask(id);
    }

    function test_Release_ByAnyoneAfterWindowReopensTask() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit RelayProofEscrow.TaskReleased(id, agent);
        vm.prank(stranger);
        escrow.releaseTask(id);
        assertEq(uint8(_state(id)), uint8(OPEN));
        assertEq(_taskAgent(id), address(0));
        assertEq(_acceptedAt(id), 0);
        assertTrue(escrow.agentReleased(id, agent));
        assertEq(usdc.balanceOf(address(escrow)), REWARD);
    }

    function test_Release_ReleasedAgentCannotReaccept() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        escrow.releaseTask(id);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentPreviouslyReleased.selector, id, agent));
        escrow.acceptTask(id);
    }

    function test_Release_AnotherAgentCanAcceptAndGetPaid() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        escrow.releaseTask(id);
        _accept(id, agent2);
        assertEq(_taskAgent(id), agent2);
        assertEq(_acceptedAt(id), uint64(block.timestamp));
        _claim(id, agent2, keccak256("p"));
        assertEq(usdc.balanceOf(agent2), REWARD);
    }

    function test_Release_ReleasedAgentCannotClaimAnymore() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        escrow.releaseTask(id);
        // attestation is time-valid but the task is Open again
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent);
        vm.expectRevert(_invalidState(id, OPEN, ACCEPTED));
        escrow.claim(a, sig);
    }

    function test_Release_PreviousAgentsStayBlockedAcrossMultipleCycles() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        escrow.releaseTask(id);
        _accept(id, agent2);
        vm.warp(block.timestamp + WINDOW + 1);
        escrow.releaseTask(id);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentPreviouslyReleased.selector, id, agent2));
        escrow.acceptTask(id);
    }

    // ---------------- cancelTask ----------------

    function test_Cancel_FunderWhenOpen() public {
        uint256 bal = usdc.balanceOf(funder);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit RelayProofEscrow.TaskCancelled(id, funder, REWARD);
        vm.prank(funder);
        escrow.cancelTask(id);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Cancelled));
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_Cancel_RevertsNonFunderWhenOpen() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotFunder.selector, id, stranger));
        escrow.cancelTask(id);
    }

    function test_Cancel_RevertsWhileWorkWindowRunning() public {
        _accept(id, agent);
        vm.prank(funder);
        vm.expectRevert(_invalidState(id, ACCEPTED, OPEN));
        escrow.cancelTask(id);
        vm.warp(T0 + WINDOW); // exactly at end of window: still running
        vm.prank(funder);
        vm.expectRevert(_invalidState(id, ACCEPTED, OPEN));
        escrow.cancelTask(id);
    }

    function test_Cancel_FunderAfterWorkWindowWhenAccepted() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(funder);
        escrow.cancelTask(id);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Cancelled));
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(agent), 0);
    }

    function test_Cancel_RevertsNonFunderAfterWorkWindowWhenAccepted() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotFunder.selector, id, agent));
        escrow.cancelTask(id);
    }

    function test_Cancel_RevertsWhenPaid() public {
        _accept(id, agent);
        _claim(id, agent, keccak256("p"));
        vm.prank(funder);
        vm.expectRevert(_invalidState(id, RelayProofEscrow.State.Paid, OPEN));
        escrow.cancelTask(id);
    }

    function test_Cancel_RevertsTwice() public {
        vm.startPrank(funder);
        escrow.cancelTask(id);
        vm.expectRevert(_invalidState(id, RelayProofEscrow.State.Cancelled, OPEN));
        escrow.cancelTask(id);
        vm.stopPrank();
    }

    function test_Cancel_RevertsNonexistent() public {
        bytes32 bogus = keccak256("x");
        vm.prank(funder);
        vm.expectRevert(_invalidState(bogus, RelayProofEscrow.State.None, OPEN));
        escrow.cancelTask(bogus);
    }

    // ---------------- refund ----------------

    function test_Refund_OpenAfterDeadlineByAnyoneGoesToFunder() public {
        uint64 dl = _taskDeadline(id);
        uint256 bal = usdc.balanceOf(funder);
        vm.warp(dl + 1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit RelayProofEscrow.TaskRefunded(id, funder, REWARD);
        vm.prank(stranger);
        escrow.refund(id);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Refunded));
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(stranger), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_Refund_AcceptedAfterDeadlineGoesToFunderNotAgent() public {
        _accept(id, agent);
        vm.warp(_taskDeadline(id) + 1);
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(agent);
        escrow.refund(id);
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(agent), 0);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Refunded));
    }

    function test_Refund_RevertsBeforeAndAtDeadline() public {
        uint64 dl = _taskDeadline(id);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.RefundNotAvailable.selector, id, dl));
        escrow.refund(id);
        vm.warp(dl);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.RefundNotAvailable.selector, id, dl));
        escrow.refund(id);
    }

    function test_Refund_RevertsBeforeDeadlineEvenIfWorkWindowElapsed() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1); // window over, deadline (7d) not reached
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.RefundNotAvailable.selector, id, _taskDeadline(id)));
        escrow.refund(id);
    }

    function test_Refund_RevertsWhenPaid() public {
        _accept(id, agent);
        _claim(id, agent, keccak256("p"));
        vm.warp(_taskDeadline(id) + 1);
        vm.expectRevert(_invalidState(id, RelayProofEscrow.State.Paid, ACCEPTED));
        escrow.refund(id);
    }

    function test_Refund_RevertsWhenCancelled() public {
        vm.prank(funder);
        escrow.cancelTask(id);
        vm.warp(_taskDeadline(id) + 1);
        vm.expectRevert(_invalidState(id, RelayProofEscrow.State.Cancelled, ACCEPTED));
        escrow.refund(id);
    }

    function test_Refund_RevertsWhenAlreadyRefunded() public {
        vm.warp(_taskDeadline(id) + 1);
        escrow.refund(id);
        vm.expectRevert(_invalidState(id, RelayProofEscrow.State.Refunded, ACCEPTED));
        escrow.refund(id);
    }

    function test_Refund_RevertsNonexistent() public {
        bytes32 bogus = keccak256("x");
        vm.expectRevert(_invalidState(bogus, RelayProofEscrow.State.None, ACCEPTED));
        escrow.refund(bogus);
    }

    function test_Refund_ReleasedThenOpenAfterDeadlineRefunds() public {
        _accept(id, agent);
        vm.warp(T0 + WINDOW + 1);
        escrow.releaseTask(id);
        vm.warp(_taskDeadline(id) + 1);
        escrow.refund(id);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    // ---------------- token returns false on payout ----------------

    function test_Payouts_RevertWhenTokenReturnsFalse() public {
        FalseToken ft = new FalseToken();
        RelayProofEscrow e = _deploy(address(ft));
        ft.mint(funder, 10 * REWARD);
        ft.setFailing(false);
        vm.startPrank(funder);
        ft.approve(address(e), type(uint256).max);
        bytes32 t1 = e.createTask(keccak256("a"), SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
        ft.setFailing(true);
        bytes memory err = abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(ft));

        vm.prank(funder);
        vm.expectRevert(err);
        e.cancelTask(t1);

        vm.warp(_deadline() + 1);
        vm.expectRevert(err);
        e.refund(t1);
        // funds remain escrowed and task untouched
        (,,,, RelayProofEscrow.State s,,,,,) = e.tasks(t1);
        assertEq(uint8(s), uint8(OPEN));
        assertEq(ft.balanceOf(address(e)), REWARD);
    }
}
