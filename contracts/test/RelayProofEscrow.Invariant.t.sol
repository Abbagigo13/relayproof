// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console2} from "forge-std/Test.sol";
import {EscrowTestBase, MockUSDC, MockAgentId} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowHandler is Test {
    RelayProofEscrow public escrow;
    MockUSDC public usdc;
    uint256 public evalPk;
    address[2] public funders;
    address[3] public agents;
    bytes32[] public taskIds;
    uint256 public proofCounter;
    uint256 public paidCount;
    uint256 public refundedCount;
    uint256 public cancelledCount;

    bytes32 internal constant SPEC = keccak256("spec");
    bytes32 internal constant TESTS = keccak256("tests");

    constructor(RelayProofEscrow e, MockUSDC u, MockAgentId ids, uint256 pk) {
        escrow = e;
        usdc = u;
        evalPk = pk;
        for (uint256 i; i < funders.length; i++) {
            funders[i] = makeAddr(string.concat("hfunder", vm.toString(i)));
            usdc.mint(funders[i], type(uint128).max);
            vm.prank(funders[i]);
            usdc.approve(address(e), type(uint256).max);
        }
        for (uint256 i; i < agents.length; i++) {
            agents[i] = makeAddr(string.concat("hagent", vm.toString(i)));
            ids.mint(agents[i]);
        }
    }

    function taskCount() external view returns (uint256) {
        return taskIds.length;
    }

    function _pick(uint256 seed) internal view returns (bytes32) {
        return taskIds[seed % taskIds.length];
    }

    /// Pick (starting from a seed) a task whose state is `want`; falls back to the seeded pick.
    function _pickState(uint256 seed, RelayProofEscrow.State want) internal view returns (bytes32) {
        uint256 n = taskIds.length;
        for (uint256 i; i < n; i++) {
            bytes32 id = taskIds[(seed + i) % n];
            (,,,, RelayProofEscrow.State st,,,,,) = escrow.tasks(id);
            if (st == want) return id;
        }
        return taskIds[seed % n];
    }

    function create(uint256 seed, uint256 reward, uint256 dlOff, uint256 win) external {
        address f = funders[seed % funders.length];
        reward = bound(reward, 1, 1e24);
        dlOff = bound(dlOff, 1 hours, 365 days);
        win = bound(win, 1 hours, 30 days);
        bytes32 off = keccak256(abi.encode(seed, taskIds.length));
        vm.prank(f);
        bytes32 id = escrow.createTask(off, SPEC, TESTS, reward, uint64(block.timestamp + dlOff), uint32(win));
        taskIds.push(id);
    }

    function accept(uint256 seed, uint256 agentSeed) external {
        if (taskIds.length == 0) return;
        vm.prank(agents[agentSeed % agents.length]);
        try escrow.acceptTask(seed % 3 == 0 ? _pick(seed) : _pickState(seed, RelayProofEscrow.State.Open)) {} catch {}
    }

    function release(uint256 seed) external {
        if (taskIds.length == 0) return;
        try escrow.releaseTask(_pick(seed)) {} catch {}
    }

    function cancel(uint256 seed) external {
        if (taskIds.length == 0) return;
        bytes32 id = _pick(seed);
        (address f,,,,,,,,,) = escrow.tasks(id);
        vm.prank(f);
        try escrow.cancelTask(id) {
            cancelledCount++;
        } catch {}
    }

    function refund(uint256 seed) external {
        if (taskIds.length == 0) return;
        try escrow.refund(_pick(seed)) {
            refundedCount++;
        } catch {}
    }

    function claim(uint256 seed, bool passed) external {
        if (taskIds.length == 0) return;
        bytes32 id = _pickState(seed, RelayProofEscrow.State.Accepted);
        (, address ag,,,,,,,,) = escrow.tasks(id);
        RelayProofEscrow.Attestation memory a = RelayProofEscrow.Attestation({
            proofPackId: keccak256(abi.encode("proof", ++proofCounter)),
            taskId: id,
            agent: ag,
            artifactHash: keccak256("artifact"),
            specificationHash: SPEC,
            testSuiteHash: TESTS,
            reportHash: keccak256("report"),
            passed: passed || seed % 4 != 0,
            issuedAt: uint64(block.timestamp)
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(evalPk, escrow.hashAttestation(a));
        vm.prank(ag);
        try escrow.claim(a, abi.encodePacked(r, s, v)) {
            paidCount++;
        } catch {}
    }

    function warp(uint256 delta) external {
        vm.warp(block.timestamp + bound(delta, 0, 30 days));
    }
}

contract EscrowInvariantTest is EscrowTestBase {
    EscrowHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new EscrowHandler(escrow, usdc, ids, evalPk);
        targetContract(address(handler));
        bytes4[] memory sels = new bytes4[](7);
        sels[0] = EscrowHandler.create.selector;
        sels[1] = EscrowHandler.accept.selector;
        sels[2] = EscrowHandler.release.selector;
        sels[3] = EscrowHandler.cancel.selector;
        sels[4] = EscrowHandler.refund.selector;
        sels[5] = EscrowHandler.claim.selector;
        sels[6] = EscrowHandler.warp.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sels}));
    }

    function afterInvariant() public view {
        console2.log("tasks/paid/refunded/cancelled", handler.taskCount(), handler.paidCount());
        console2.log(handler.refundedCount(), handler.cancelledCount());
    }

    /// CONSERVATION: token balance == sum of rewards of Open + Accepted tasks.
    function invariant_BalanceEqualsLiveRewards() public view {
        uint256 sum;
        uint256 n = handler.taskCount();
        for (uint256 i; i < n; i++) {
            bytes32 id = handler.taskIds(i);
            RelayProofEscrow.State s = _state(id);
            if (s == RelayProofEscrow.State.Open || s == RelayProofEscrow.State.Accepted) sum += _taskReward(id);
        }
        assertEq(usdc.balanceOf(address(escrow)), sum);
    }

    /// Open tasks have no agent; Accepted tasks always have one.
    function invariant_AgentConsistentWithState() public view {
        uint256 n = handler.taskCount();
        for (uint256 i; i < n; i++) {
            bytes32 id = handler.taskIds(i);
            RelayProofEscrow.State s = _state(id);
            if (s == RelayProofEscrow.State.Open) assertEq(_taskAgent(id), address(0));
            if (s == RelayProofEscrow.State.Accepted) assertTrue(_taskAgent(id) != address(0));
        }
    }

    /// Only the accepted agents/funders ever receive funds from the escrow: total supply unchanged.
    function invariant_TotalSupplyConserved() public view {
        uint256 supply = usdc.totalSupply();
        uint256 held = usdc.balanceOf(address(escrow));
        for (uint256 i; i < 2; i++) held += usdc.balanceOf(handler.funders(i));
        for (uint256 i; i < 3; i++) held += usdc.balanceOf(handler.agents(i));
        held += usdc.balanceOf(funder);
        assertEq(held, supply);
    }
}
