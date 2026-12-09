// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EscrowTestBase, ReentrantToken, Reenterer} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowReentrancyTest is EscrowTestBase {
    ReentrantToken internal tok;
    Reenterer internal re;
    bytes32 internal constant P = keccak256("reentrant-proof");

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

    function _guardSelector() internal pure returns (bytes4) {
        return ReentrancyGuard.ReentrancyGuardReentrantCall.selector;
    }

    /// Agent contract re-enters claim() from the payout transfer hook; the attempt is swallowed.
    function test_Reentrancy_ClaimDoubleClaimBlocked() public {
        bytes32 id = _create(OFF);
        re.accept(id);
        RelayProofEscrow.Attestation memory a = _att(id, address(re), P);
        bytes memory sig = _sign(evalPk, a);
        re.setPayload(abi.encodeCall(escrow.claim, (a, sig)), false);
        tok.setHook(address(re));

        re.claim(a, sig);

        assertEq(re.attempts(), 1);
        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), _guardSelector());
        assertEq(tok.balanceOf(address(re)), 100 * REWARD + REWARD);
        assertEq(tok.balanceOf(address(escrow)), 0);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
    }

    /// If the reentrant revert bubbles through the token, the entire claim reverts atomically.
    function test_Reentrancy_ClaimBubblingRevertRollsBackAll() public {
        bytes32 id = _create(OFF);
        re.accept(id);
        RelayProofEscrow.Attestation memory a = _att(id, address(re), P);
        bytes memory sig = _sign(evalPk, a);
        re.setPayload(abi.encodeCall(escrow.claim, (a, sig)), true);
        tok.setHook(address(re));

        vm.expectRevert(_guardSelector());
        re.claim(a, sig);

        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Accepted));
        assertFalse(escrow.proofPackUsed(P));
        assertEq(tok.balanceOf(address(escrow)), REWARD);
    }

    /// During the payout the agent tries to pull a refund/cancel of the same task through other entry points.
    function test_Reentrancy_ClaimThenRefundBlocked() public {
        bytes32 id = _create(OFF);
        re.accept(id);
        RelayProofEscrow.Attestation memory a = _att(id, address(re), P);
        bytes memory sig = _sign(evalPk, a);
        re.setPayload(abi.encodeCall(escrow.refund, (id)), false);
        tok.setHook(address(re));

        re.claim(a, sig);

        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), _guardSelector());
        assertEq(tok.balanceOf(funder), 100 * REWARD - REWARD);
        assertEq(tok.balanceOf(address(escrow)), 0);
    }

    function test_Reentrancy_ClaimThenReleaseBlocked() public {
        bytes32 id = _create(OFF);
        re.accept(id);
        RelayProofEscrow.Attestation memory a = _att(id, address(re), P);
        bytes memory sig = _sign(evalPk, a);
        re.setPayload(abi.encodeCall(escrow.releaseTask, (id)), false);
        tok.setHook(address(re));
        re.claim(a, sig);
        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), _guardSelector());
    }

    /// Funder contract re-enters cancelTask() from the refund transfer.
    function test_Reentrancy_CancelDoubleCancelBlocked() public {
        vm.prank(address(re));
        bytes32 id = re.create(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        uint256 before = tok.balanceOf(address(re));
        re.setPayload(abi.encodeCall(escrow.cancelTask, (id)), false);
        tok.setHook(address(re));

        vm.prank(address(re));
        escrow.cancelTask(id);

        assertEq(re.attempts(), 1);
        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), _guardSelector());
        assertEq(tok.balanceOf(address(re)), before + REWARD);
        assertEq(tok.balanceOf(address(escrow)), 0);
    }

    /// Funder contract re-enters refund() from the refund transfer.
    function test_Reentrancy_RefundDoubleRefundBlocked() public {
        vm.prank(address(re));
        bytes32 id = re.create(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        // an unrelated task keeps escrow balance high enough that a double payout would succeed
        _create(keccak256("other"));
        uint256 before = tok.balanceOf(address(re));
        re.setPayload(abi.encodeCall(escrow.refund, (id)), false);
        tok.setHook(address(re));
        vm.warp(_taskDeadline(id) + 1);

        escrow.refund(id);

        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), _guardSelector());
        assertEq(tok.balanceOf(address(re)), before + REWARD);
        assertEq(tok.balanceOf(address(escrow)), REWARD); // other task's reward untouched
    }

    /// Funder contract re-enters createTask() from the deposit transferFrom.
    function test_Reentrancy_CreateTaskNestedCreateBlocked() public {
        bytes memory inner =
            abi.encodeCall(escrow.createTask, (keccak256("nested"), SPEC, TESTS, REWARD, _deadline(), WINDOW));
        re.setPayload(inner, false);
        tok.setHook(address(re));

        bytes32 id = re.create(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);

        assertEq(re.attempts(), 1);
        assertFalse(re.lastOk());
        assertEq(bytes4(re.lastRet()), _guardSelector());
        assertEq(tok.balanceOf(address(escrow)), REWARD);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Open));
        assertEq(uint8(_state(escrow.taskIdFor(address(re), keccak256("nested")))), uint8(RelayProofEscrow.State.None));
    }
}
