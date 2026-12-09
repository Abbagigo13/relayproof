// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Vm} from "forge-std/Vm.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {EscrowTestBase, FeeToken} from "./RelayProofEscrow.Base.t.sol";
import {BonusToken} from "./RelayProofEscrow.Mocks.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

/// Exact-deposit enforcement and Agent ID gating.
contract EscrowDepositTest is EscrowTestBase {
    function test_Deposit_RejectsOverDeliveringToken() public {
        BonusToken bt = new BonusToken();
        RelayProofEscrow e = _deploy(address(bt));
        bt.mint(funder, REWARD);
        bytes32 id = e.taskIdFor(funder, OFF);
        vm.startPrank(funder);
        bt.approve(address(e), REWARD);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InexactDeposit.selector, id, REWARD, 0, REWARD + 1));
        e.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
        assertEq(bt.balanceOf(address(e)), 0);
        (,,,, RelayProofEscrow.State s,,,,,) = e.tasks(id);
        assertEq(uint8(s), uint8(RelayProofEscrow.State.None));
    }

    function test_Deposit_FeeTokenRevertDoesNotRecordTaskOrEmit() public {
        FeeToken fee = new FeeToken();
        RelayProofEscrow e = _deploy(address(fee));
        fee.mint(funder, REWARD);
        bytes32 id = e.taskIdFor(funder, OFF);
        vm.startPrank(funder);
        fee.approve(address(e), REWARD);
        vm.recordLogs();
        vm.expectRevert(
            abi.encodeWithSelector(RelayProofEscrow.InexactDeposit.selector, id, REWARD, 0, REWARD - REWARD / 100)
        );
        e.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            assertTrue(logs[i].emitter != address(e), "escrow emitted a log");
        }
        (address f,,,, RelayProofEscrow.State s,,,,,) = e.tasks(id);
        assertEq(f, address(0));
        assertEq(uint8(s), uint8(RelayProofEscrow.State.None));
    }

    function testFuzz_Deposit_FeeTokenAlwaysRejectedOnceFeeNonZero(uint256 reward) public {
        reward = bound(reward, 100, 1e30);
        FeeToken fee = new FeeToken();
        RelayProofEscrow e = _deploy(address(fee));
        fee.mint(funder, reward);
        bytes32 id = e.taskIdFor(funder, OFF);
        vm.startPrank(funder);
        fee.approve(address(e), reward);
        vm.expectRevert(
            abi.encodeWithSelector(RelayProofEscrow.InexactDeposit.selector, id, reward, 0, reward - reward / 100)
        );
        e.createTask(OFF, SPEC, TESTS, reward, _deadline(), WINDOW);
        vm.stopPrank();
    }

    function test_Deposit_RevertsInsufficientAllowance() public {
        vm.prank(funder);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(escrow), 0, REWARD)
        );
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
    }

    function test_Deposit_RevertsInsufficientBalance() public {
        vm.startPrank(stranger);
        usdc.approve(address(escrow), REWARD);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, stranger, 0, REWARD));
        escrow.createTask(OFF, SPEC, TESTS, REWARD, _deadline(), WINDOW);
        vm.stopPrank();
    }

    // ---------------- Agent ID gating (mock balanceOf is controlled by the test) ----------------

    function test_AgentId_AcceptRevertsWhenBalanceZero() public {
        bytes32 id = _create(OFF);
        ids.burnOne(agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentIdRequired.selector, id, agent));
        escrow.acceptTask(id);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Open));
    }

    function test_AgentId_AcceptOkWithMultipleIds() public {
        bytes32 id = _create(OFF);
        ids.mint(agent); // balance 2
        _accept(id, agent);
        assertEq(_taskAgent(id), agent);
    }

    function test_AgentId_FreshHolderCanAccept() public {
        bytes32 id = _create(OFF);
        ids.mint(stranger);
        _accept(id, stranger);
        assertEq(_taskAgent(id), stranger);
    }

    function test_AgentId_ClaimRevertsIfIdLostAfterAccept_FundsStayEscrowed() public {
        bytes32 id = _create(OFF);
        _accept(id, agent);
        ids.burnOne(agent);
        RelayProofEscrow.Attestation memory a = _att(id, agent, keccak256("p"));
        bytes memory sig = _sign(evalPk, a);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentIdRequired.selector, id, agent));
        escrow.claim(a, sig);
        assertEq(usdc.balanceOf(address(escrow)), REWARD);
        assertFalse(escrow.proofPackUsed(keccak256("p")));
    }

    function test_AgentId_FunderCannotAcceptEvenWithAgentId() public {
        ids.mint(funder);
        bytes32 id = _create(OFF);
        vm.prank(funder);
        vm.expectRevert(RelayProofEscrow.FunderCannotAccept.selector);
        escrow.acceptTask(id);
    }

    function test_AgentId_FunderCheckPrecedesAgentIdCheck() public {
        bytes32 id = _create(OFF); // funder holds no Agent ID
        vm.prank(funder);
        vm.expectRevert(RelayProofEscrow.FunderCannotAccept.selector);
        escrow.acceptTask(id);
    }
}
