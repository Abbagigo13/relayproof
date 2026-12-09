// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowClaimTest is EscrowTestBase {
    bytes32 internal constant PROOF = keccak256("proof-1");
    bytes32 internal id;

    function setUp() public override {
        super.setUp();
        id = _create(OFF);
        _accept(id, agent);
    }

    function _expectInvalidSig(bytes32 taskId, address expected) internal {
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, taskId, expected));
    }

    function _submit(address who, RelayProofEscrow.Attestation memory a, bytes memory sig) internal {
        vm.prank(who);
        escrow.claim(a, sig);
    }

    // ---------------- success ----------------

    function test_Claim_PaysAcceptedAgentOnly() public {
        uint256 before = usdc.balanceOf(agent);
        _claim(id, agent, PROOF);
        assertEq(usdc.balanceOf(agent), before + REWARD);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(agent2), 0);
        assertEq(usdc.balanceOf(funder), 1e36 - REWARD);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
        assertTrue(escrow.proofPackUsed(PROOF));
    }

    function test_Claim_EmitsTaskPaid() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit RelayProofEscrow.TaskPaid(id, agent, PROOF, REWARD);
        _submit(agent, a, sig);
    }

    function test_Claim_AtExactEndOfWorkWindowSucceeds() public {
        vm.warp(T0 + WINDOW);
        _claim(id, agent, PROOF);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
    }

    function test_Claim_OneSecondAfterWorkWindowReverts() public {
        vm.warp(T0 + WINDOW + 1);
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.WorkWindowElapsed.selector, id, T0 + WINDOW));
        _submit(agent, a, sig);
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Accepted));
    }

    function test_Claim_AtExactDeadlineSucceedsIfWindowOpen() public {
        bytes32 id2 = _createFull(keccak256("long"), REWARD, uint64(T0 + 2 hours), 30 days);
        _accept(id2, agent);
        vm.warp(T0 + 2 hours);
        _claim(id2, agent, PROOF);
        assertEq(uint8(_state(id2)), uint8(RelayProofEscrow.State.Paid));
    }

    function test_Claim_AfterDeadlineReverts() public {
        bytes32 id2 = _createFull(keccak256("long"), REWARD, uint64(T0 + 2 hours), 30 days);
        _accept(id2, agent);
        vm.warp(T0 + 2 hours + 1);
        RelayProofEscrow.Attestation memory a = _att(id2, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.ClaimWindowClosed.selector, id2, uint64(T0 + 2 hours)));
        _submit(agent, a, sig);
    }

    // ---------------- reverts ----------------

    function test_Claim_RevertsWrongAgentInAttestation() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent2, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotAgent.selector, id, agent, agent2));
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsCallerNotAcceptedAgent() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent2, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotAgent.selector, id, agent2, agent2));
        _submit(agent2, a, sig);
    }

    function test_Claim_RevertsCallerIsAcceptedAgentButAttestsOther() public {
        // attestation names the accepted agent but a stranger relays it
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.NotAgent.selector, id, stranger, agent));
        _submit(stranger, a, sig);
    }

    function test_Claim_RevertsAgentLostAgentId() public {
        ids.burnOne(agent);
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AgentIdRequired.selector, id, agent));
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsPassedFalse() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        a.passed = false;
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.VerificationFailed.selector, id, PROOF));
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsSpecHashMismatch() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        a.specificationHash = keccak256("other-spec");
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AttestationHashesMismatch.selector, id));
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsTestHashMismatch() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        a.testSuiteHash = keccak256("other-tests");
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.AttestationHashesMismatch.selector, id));
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsFutureIssuedAt() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        a.issuedAt = uint64(block.timestamp + 1);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.FutureAttestation.selector, a.issuedAt, block.timestamp));
        _submit(agent, a, sig);
    }

    function test_Claim_IssuedAtEqualNowAndPastOk() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        a.issuedAt = uint64(T0 - 1000);
        _submit(agent, a, _sign(evalPk, a));
        assertEq(uint8(_state(id)), uint8(RelayProofEscrow.State.Paid));
    }

    function test_Claim_RevertsReplayedProofPackOnOtherTask() public {
        bytes32 id2 = _create(keccak256("second"));
        _accept(id2, agent);
        _claim(id, agent, PROOF);

        RelayProofEscrow.Attestation memory a = _att(id2, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.ProofPackAlreadyUsed.selector, PROOF));
        _submit(agent, a, sig);
        assertEq(uint8(_state(id2)), uint8(RelayProofEscrow.State.Accepted));
    }

    function test_Claim_RevertsSecondClaimOnPaidTask() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        _submit(agent, a, sig);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector, id, RelayProofEscrow.State.Paid, RelayProofEscrow.State.Accepted
            )
        );
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsSignatureByNonEvaluator() public {
        (, uint256 badPk) = makeAddrAndKey("attacker");
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(badPk, a);
        _expectInvalidSig(id, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsSignatureByNewEvaluatorNotYetActive() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk2, a);
        _expectInvalidSig(id, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsMalformedSignature() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        vm.expectRevert();
        _submit(agent, a, hex"1234");
    }

    function test_Claim_RevertsTamperedProofPackId() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        a.proofPackId = keccak256("tampered");
        _expectInvalidSig(id, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsTamperedArtifactHash() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        a.artifactHash = keccak256("tampered");
        _expectInvalidSig(id, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsTamperedReportHash() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        a.reportHash = keccak256("tampered");
        _expectInvalidSig(id, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsTamperedIssuedAt() public {
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        a.issuedAt = a.issuedAt - 1;
        _expectInvalidSig(id, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsSignatureReusedForAnotherTaskId() public {
        bytes32 id2 = _create(keccak256("second"));
        _accept(id2, agent);
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        a.taskId = id2; // signature was issued for `id`
        _expectInvalidSig(id2, evaluator);
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsAttestationForNonAcceptedTask() public {
        bytes32 id2 = _create(keccak256("second")); // Open, not accepted
        RelayProofEscrow.Attestation memory a = _att(id2, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector, id2, RelayProofEscrow.State.Open, RelayProofEscrow.State.Accepted
            )
        );
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsUnknownTask() public {
        bytes32 bogus = keccak256("bogus");
        RelayProofEscrow.Attestation memory a = _att(bogus, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector, bogus, RelayProofEscrow.State.None, RelayProofEscrow.State.Accepted
            )
        );
        _submit(agent, a, sig);
    }

    function test_Claim_RevertsAfterCancelRefundFlows() public {
        vm.warp(T0 + WINDOW + 1);
        vm.prank(funder);
        escrow.cancelTask(id);
        RelayProofEscrow.Attestation memory a = _att(id, agent, PROOF);
        bytes memory sig = _sign(evalPk, a);
        vm.expectRevert(
            abi.encodeWithSelector(
                RelayProofEscrow.InvalidState.selector,
                id,
                RelayProofEscrow.State.Cancelled,
                RelayProofEscrow.State.Accepted
            )
        );
        _submit(agent, a, sig);
    }
}
