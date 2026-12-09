// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

/// Atomic takeover of an expired lease through acceptTask, plus lease-expiry interactions.
contract EscrowTakeoverTest is EscrowTestBase {
    bytes32 internal id;
    address internal agent3 = makeAddr("agent3");
    RelayProofEscrow.State internal constant OPEN = RelayProofEscrow.State.Open;
    RelayProofEscrow.State internal constant ACCEPTED = RelayProofEscrow.State.Accepted;

    function setUp() public override {
        super.setUp();
        ids.mint(agent3);
        id = _create(OFF); // deadline T0 + 7d, window 1d
        _accept(id, agent); // acceptedAt = T0
    }

    function _invalidState(RelayProofEscrow.State actual, RelayProofEscrow.State expected)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodeWithSelector(RelayProofEscrow.InvalidState.selector, id, actual, expected);
    }

    function test_Takeover_AfterWindowReassignsAtomically() public {
        vm.warp(T0 + WINDOW + 1);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit RelayProofEscrow.TaskReleased(id, agent);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit RelayProofEscrow.TaskAccepted(id, agent2);
        _accept(id, agent2);

        assertEq(uint8(_state(id)), uint8(ACCEPTED));
        assertEq(_taskAgent(id), agent2);
        assertEq(_acceptedAt(id), uint64(T0 + WINDOW + 1));
        assertTrue(escrow.agentReleased(id, agent));
        assertFalse(escrow.agentReleased(id, agent2));
        assertEq(usdc.balanceOf(address(escrow)), REWARD); // funds untouched
    }

    function test_Takeover_RevertsAtExactEndOfWindow() public {
        vm.warp(T0 + WINDOW);
        vm.prank(agent2);
        vm.expectRevert(_invalidState(ACCEPTED, OPEN));
        escrow.acceptTask(id);
        assertEq(_taskAgent(id), agent);
    }

    function test_Takeover_RevertsWhileWindowRunning() public {
        vm.warp(T0 + 1);
        vm.prank(agent2);
        vm.expectRevert(_invalidState(ACCEPTED, OPEN));
        escrow.acceptTask(id);
    }

    function test_Takeover_PreviousAgentCannotRetakeItsOwnExpiredLease() public {
        vm.warp(T0 + WINDOW + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentPreviouslyReleased.selector, id, agent));
        escrow.acceptTask(id);
        assertEq(_taskAgent(id), agent);
        assertFalse(escrow.agentReleased(id, agent));
    }

    function test_Takeover_PreviousAgentBarredAfterTakeover() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        // agent2's lease expires as well; agent is barred, agent2 (current holder) is barred from self-takeover
        vm.warp(block.timestamp + WINDOW + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentPreviouslyReleased.selector, id, agent));
        escrow.acceptTask(id);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentPreviouslyReleased.selector, id, agent2));
        escrow.acceptTask(id);
        // a third agent can still take over and both predecessors are now recorded as released
        _accept(id, agent3);
        assertEq(_taskAgent(id), agent3);
        assertTrue(escrow.agentReleased(id, agent));
        assertTrue(escrow.agentReleased(id, agent2));
    }

    function test_Takeover_ReleasedAgentBarredEvenAfterOtherAgentTakeover() public {
        // explicit release first, then agent2 accepts the Open task, then its lease expires
        vm.warp(T0 + WINDOW + 1);
        escrow.releaseTask(id);
        _accept(id, agent2);
        vm.warp(block.timestamp + WINDOW + 1);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentPreviouslyReleased.selector, id, agent));
        escrow.acceptTask(id);
    }

    function test_Takeover_PreviousAgentCannotClaimAnymore() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotAgent.selector, id, agent, agent));
        escrow.claim(a, sig);
        assertEq(usdc.balanceOf(agent), 0);
    }

    function test_Takeover_NewAgentGetsFreshWindowAndIsPaid() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        uint256 newEnd = T0 + WINDOW + 1 + WINDOW;
        vm.warp(newEnd); // exactly at the end of the new window
        _claim(id, agent2, keccak256("p"));
        assertEq(usdc.balanceOf(agent2), REWARD);
        assertEq(usdc.balanceOf(agent), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
    }

    function test_Takeover_NewAgentClaimOneSecondAfterNewWindowReverts() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        uint256 newEnd = T0 + WINDOW + 1 + WINDOW;
        vm.warp(newEnd + 1);
        RelayProofEscrow.Attestation memory a = _att(id, agent2, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.WorkWindowElapsed.selector, id, newEnd));
        escrow.claim(a, sig);
    }

    function test_Takeover_RevertsAtDeadline() public {
        uint64 dl = _taskDeadline(id);
        vm.warp(dl);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AcceptanceClosed.selector, id, dl));
        escrow.acceptTask(id);
    }

    function test_Takeover_OkOneSecondBeforeDeadline() public {
        vm.warp(_taskDeadline(id) - 1);
        _accept(id, agent2);
        assertEq(_taskAgent(id), agent2);
    }

    function test_Takeover_RevertsForFunder() public {
        ids.mint(funder);
        vm.warp(T0 + WINDOW + 1);
        vm.prank(funder);
        vm.expectRevert(RelayProofEscrow.FunderCannotAccept.selector);
        escrow.acceptTask(id);
        assertEq(_taskAgent(id), agent);
    }

    function test_Takeover_RevertsWithoutAgentIdAndLeavesLeaseUntouched() public {
        vm.warp(T0 + WINDOW + 1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentIdRequired.selector, id, stranger));
        escrow.acceptTask(id);
        assertEq(_taskAgent(id), agent);
        assertEq(_acceptedAt(id), uint64(T0));
        assertFalse(escrow.agentReleased(id, agent));
    }

    function test_Takeover_RevertsWhenAgentIdBurned() public {
        ids.burnOne(agent2);
        vm.warp(T0 + WINDOW + 1);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentIdRequired.selector, id, agent2));
        escrow.acceptTask(id);
    }

    function test_Takeover_RevertsAfterFunderCancelled() public {
        vm.warp(T0 + WINDOW + 1);
        vm.prank(funder);
        escrow.cancelTask(id);
        vm.prank(agent2);
        vm.expectRevert(_invalidState(RelayProofEscrow.State.Cancelled, OPEN));
        escrow.acceptTask(id);
    }

    function test_Takeover_FunderCannotCancelWhileNewLeaseRuns() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        vm.prank(funder);
        vm.expectRevert(_invalidState(ACCEPTED, OPEN));
        escrow.cancelTask(id);
        vm.warp(T0 + 2 * WINDOW + 2); // new window (ends T0 + 2*WINDOW + 1 inclusive) elapsed
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(funder);
        escrow.cancelTask(id);
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(agent2), 0);
    }

    function test_Takeover_ReleaseNotPossibleWhileNewLeaseRuns() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.WorkWindowNotElapsed.selector, id, T0 + WINDOW + 1 + WINDOW
            )
        );
        escrow.releaseTask(id);
    }

    function test_Takeover_RefundAfterDeadlineGoesToFunderNotAgents() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        vm.warp(_taskDeadline(id) + 1);
        uint256 bal = usdc.balanceOf(funder);
        vm.prank(agent2);
        escrow.refund(id);
        assertEq(usdc.balanceOf(funder), bal + REWARD);
        assertEq(usdc.balanceOf(agent2), 0);
        assertEq(usdc.balanceOf(agent), 0);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Refunded));
    }

    function test_Takeover_ClaimPaysOnlyOnceAfterTakeoverChain() public {
        vm.warp(T0 + WINDOW + 1);
        _accept(id, agent2);
        vm.warp(block.timestamp + WINDOW + 1);
        _accept(id, agent3);
        _claim(id, agent3, keccak256("p"));
        assertEq(usdc.balanceOf(agent3), REWARD);
        assertEq(usdc.balanceOf(agent2), 0);
        assertEq(usdc.balanceOf(agent), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }
}
