// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {console2} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {EscrowTestBase} from "./RelayProofEscrow.Base.t.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

contract EscrowAdminTest is EscrowTestBase {
    function _unauth(address who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, who);
    }

    // ---------------- evaluator rotation ----------------

    function test_ProposeEvaluator_OnlyOwner() public {
        vm.prank(stranger);
        vm.expectRevert(_unauth(stranger));
        escrow.proposeEvaluator(evaluator2);
    }

    function test_ProposeEvaluator_StoresAndEmits() public {
        vm.expectEmit(true, false, false, true, address(escrow));
        emit RelayProofEscrow.EvaluatorProposed(evaluator2, T0 + 2 days);
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        assertEq(escrow.pendingEvaluator(), evaluator2);
        assertEq(escrow.evaluatorActivationTime(), T0 + 2 days);
        assertEq(escrow.evaluator(), evaluator);
    }

    function test_ProposeEvaluator_RevertsZeroAndUnchanged() public {
        vm.startPrank(owner);
        vm.expectRevert(RelayProofEscrow.ZeroAddress.selector);
        escrow.proposeEvaluator(address(0));
        vm.expectRevert(RelayProofEscrow.EvaluatorUnchanged.selector);
        escrow.proposeEvaluator(evaluator);
        vm.stopPrank();
    }

    function test_ProposeEvaluator_RepeatRestartsDelay() public {
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 1 days);
        address third = makeAddr("third");
        vm.prank(owner);
        escrow.proposeEvaluator(third);
        assertEq(escrow.pendingEvaluator(), third);
        assertEq(escrow.evaluatorActivationTime(), T0 + 3 days);
    }

    function test_ActivateEvaluator_RevertsWithNoProposal() public {
        vm.expectRevert(RelayProofEscrow.NoPendingEvaluator.selector);
        escrow.activateEvaluator();
    }

    function test_ActivateEvaluator_RevertsBeforeDelay() public {
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 2 days - 1);
        vm.expectRevert(
            abi.encodeWithSelector(RelayProofEscrow.EvaluatorDelayNotElapsed.selector, T0 + 2 days, T0 + 2 days - 1)
        );
        escrow.activateEvaluator();
    }

    function test_ActivateEvaluator_AnyoneAtExactDelay() public {
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 2 days);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit RelayProofEscrow.EvaluatorActivated(evaluator, evaluator2);
        vm.prank(stranger);
        escrow.activateEvaluator();
        assertEq(escrow.evaluator(), evaluator2);
        assertEq(escrow.pendingEvaluator(), address(0));
        assertEq(escrow.evaluatorActivationTime(), 0);
        vm.expectRevert(RelayProofEscrow.NoPendingEvaluator.selector);
        escrow.activateEvaluator();
    }

    function test_CancelEvaluatorChange_OwnerOnlyAndBlocksActivation() public {
        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);

        vm.prank(stranger);
        vm.expectRevert(_unauth(stranger));
        escrow.cancelEvaluatorChange();

        vm.expectEmit(true, false, false, false, address(escrow));
        emit RelayProofEscrow.EvaluatorChangeCancelled(evaluator2);
        vm.prank(owner);
        escrow.cancelEvaluatorChange();
        assertEq(escrow.pendingEvaluator(), address(0));
        assertEq(escrow.evaluatorActivationTime(), 0);

        vm.warp(T0 + 3 days);
        vm.expectRevert(RelayProofEscrow.NoPendingEvaluator.selector);
        escrow.activateEvaluator();
        assertEq(escrow.evaluator(), evaluator);
    }

    function test_CancelEvaluatorChange_RevertsWithNoProposal() public {
        vm.prank(owner);
        vm.expectRevert(RelayProofEscrow.NoPendingEvaluator.selector);
        escrow.cancelEvaluatorChange();
    }

    function test_EvaluatorRotation_TasksKeepTheirEvaluator() public {
        bytes32 oldTask = _create(keccak256("old"));
        _accept(oldTask, agent);

        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 2 days);
        escrow.activateEvaluator();

        // task funded after activation uses the new evaluator
        bytes32 newTask = _createFull(keccak256("new"), REWARD, uint64(block.timestamp + 7 days), 10 days);
        _accept(newTask, agent2);

        // For the pre-activation task (window of 1 day is over) use a fresh older task with a long window instead.
        // Verify evaluator snapshot stored per task:
        (,,,,,, , address evOld,,) = escrow.tasks(oldTask);
        (,,,,,, , address evNew,,) = escrow.tasks(newTask);
        assertEq(evOld, evaluator);
        assertEq(evNew, evaluator2);

        // new task: old key rejected, new key accepted
        RelayProofEscrow.Attestation memory a2 = _att(newTask, agent2, keccak256("p2"));
        bytes memory oldSig = _sign(evalPk, a2);
        vm.prank(agent2);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, newTask, evaluator2));
        escrow.claim(a2, oldSig);
        bytes memory goodSig = _sign(evalPk2, a2);
        vm.prank(agent2);
        escrow.claim(a2, goodSig);
        assertEq(usdc.balanceOf(agent2), REWARD);
    }

    function test_EvaluatorRotation_OldSignatureStillWorksForOldTask_NewKeyDoesNot() public {
        bytes32 oldTask = _createFull(keccak256("old"), REWARD, uint64(T0 + 7 days), 5 days);
        _accept(oldTask, agent);

        vm.prank(owner);
        escrow.proposeEvaluator(evaluator2);
        vm.warp(T0 + 2 days);
        escrow.activateEvaluator();
        assertEq(escrow.evaluator(), evaluator2);

        RelayProofEscrow.Attestation memory a = _att(oldTask, agent, keccak256("p1"));
        bytes memory newSig = _sign(evalPk2, a);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RelayProofEscrow.InvalidEvaluatorSignature.selector, oldTask, evaluator));
        escrow.claim(a, newSig);

        bytes memory goodSig = _sign(evalPk, a);
        vm.prank(agent);
        escrow.claim(a, goodSig);
        assertEq(usdc.balanceOf(agent), REWARD);
    }

    // ---------------- ownership ----------------

    function test_RenounceOwnership_AlwaysReverts() public {
        vm.prank(owner);
        vm.expectRevert(RelayProofEscrow.OwnershipRenunciationDisabled.selector);
        escrow.renounceOwnership();
        assertEq(escrow.owner(), owner);
    }

    function test_RenounceOwnership_NonOwnerReverts() public {
        vm.prank(stranger);
        vm.expectRevert(_unauth(stranger));
        escrow.renounceOwnership();
    }

    function test_Ownable2Step_TransferAndAccept() public {
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        escrow.transferOwnership(newOwner);
        assertEq(escrow.owner(), owner);
        assertEq(escrow.pendingOwner(), newOwner);

        // pending owner has no powers until accepting
        vm.prank(newOwner);
        vm.expectRevert(_unauth(newOwner));
        escrow.proposeEvaluator(evaluator2);

        vm.prank(stranger);
        vm.expectRevert(_unauth(stranger));
        escrow.acceptOwnership();

        vm.prank(newOwner);
        escrow.acceptOwnership();
        assertEq(escrow.owner(), newOwner);
        assertEq(escrow.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(_unauth(owner));
        escrow.proposeEvaluator(evaluator2);
        vm.prank(newOwner);
        escrow.proposeEvaluator(evaluator2);
    }

    function test_Ownable2Step_NonOwnerCannotTransfer() public {
        vm.prank(stranger);
        vm.expectRevert(_unauth(stranger));
        escrow.transferOwnership(stranger);
    }

    // ---------------- EIP-712 ----------------

    function test_Eip712_HashAttestationMatchesManualDigest() public view {
        RelayProofEscrow.Attestation memory a = _att(keccak256("t"), agent, keccak256("p"));
        bytes32 structHash = keccak256(
            abi.encode(
                escrow.ATTESTATION_TYPEHASH(),
                a.proofPackId,
                a.taskId,
                a.agent,
                a.artifactHash,
                a.specificationHash,
                a.testSuiteHash,
                a.reportHash,
                a.passed,
                a.issuedAt
            )
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("RelayProof"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        assertEq(escrow.hashAttestation(a), keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
    }

    function test_Eip712_DigestBoundToChainId() public {
        RelayProofEscrow.Attestation memory a = _att(keccak256("t"), agent, keccak256("p"));
        bytes32 d1 = escrow.hashAttestation(a);
        vm.chainId(block.chainid + 1);
        assertNotEq(escrow.hashAttestation(a), d1);
    }

    function test_Eip712_DigestBoundToContractAddress() public {
        RelayProofEscrow other = _deploy(address(usdc));
        RelayProofEscrow.Attestation memory a = _att(keccak256("t"), agent, keccak256("p"));
        assertNotEq(escrow.hashAttestation(a), other.hashAttestation(a));
    }

    uint256 internal constant FIX_EVAL_KEY = 0xA11CE5;
    uint256 internal constant FIX_DEPLOYER_KEY = 0xDE9107;

    function _fixedEscrow() internal returns (RelayProofEscrow e, address deployer) {
        vm.chainId(56);
        deployer = vm.addr(FIX_DEPLOYER_KEY);
        address fixedUsdc = address(0x1111111111111111111111111111111111111111);
        address fixedIds = address(0x2222222222222222222222222222222222222222);
        vm.etch(fixedUsdc, address(usdc).code);
        vm.etch(fixedIds, address(ids).code);
        vm.setNonce(deployer, 0);
        vm.prank(deployer);
        e = new RelayProofEscrow(fixedUsdc, fixedIds, vm.addr(FIX_EVAL_KEY), owner);
        assertEq(address(e), vm.computeCreateAddress(deployer, 0));
    }

    function _fixedAtt() internal pure returns (RelayProofEscrow.Attestation memory) {
        return RelayProofEscrow.Attestation({
            proofPackId: bytes32(uint256(0x01)),
            taskId: bytes32(uint256(0x02)),
            agent: address(0x3333333333333333333333333333333333333333),
            artifactHash: bytes32(uint256(0x04)),
            specificationHash: bytes32(uint256(0x05)),
            testSuiteHash: bytes32(uint256(0x06)),
            reportHash: bytes32(uint256(0x07)),
            passed: true,
            issuedAt: 1_700_000_000
        });
    }

    function _structHash(RelayProofEscrow e, RelayProofEscrow.Attestation memory a) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                e.ATTESTATION_TYPEHASH(),
                a.proofPackId,
                a.taskId,
                a.agent,
                a.artifactHash,
                a.specificationHash,
                a.testSuiteHash,
                a.reportHash,
                a.passed,
                a.issuedAt
            )
        );
    }

    function _domainSeparator(address e) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("RelayProof"),
                keccak256("1"),
                uint256(56),
                e
            )
        );
    }

    /// Prints values for comparison with an off-chain signer (run with -vv).
    function test_Eip712_PrintDomainSeparatorAndDigest() public {
        (RelayProofEscrow e, address deployer) = _fixedEscrow();
        RelayProofEscrow.Attestation memory a = _fixedAtt();
        bytes32 domainSeparator = _domainSeparator(address(e));
        bytes32 structHash = _structHash(e, a);
        bytes32 digest = e.hashAttestation(a);
        assertEq(digest, keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash)));

        {
            (bytes1 fields, string memory name, string memory version, uint256 cid, address vc,,) = e.eip712Domain();
            assertEq(uint8(fields), 0x0f);
            assertEq(name, "RelayProof");
            assertEq(version, "1");
            assertEq(cid, 56);
            assertEq(vc, address(e));
        }

        console2.log("chainId", block.chainid);
        console2.log("deployer", deployer);
        console2.log("deployer nonce", uint256(0));
        console2.log("verifyingContract", address(e));
        console2.log("usdc", address(e.usdc()));
        console2.log("agentId", address(e.agentId()));
        console2.log("evaluator", vm.addr(FIX_EVAL_KEY));
        console2.log("evaluator privateKey (uint)", FIX_EVAL_KEY);
        console2.log("typehash");
        console2.logBytes32(e.ATTESTATION_TYPEHASH());
        console2.log("domainSeparator");
        console2.logBytes32(domainSeparator);
        console2.log("structHash");
        console2.logBytes32(structHash);
        console2.log("digest");
        console2.logBytes32(digest);
        _printSig(digest);
    }

    function _printSig(bytes32 digest) internal view {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(FIX_EVAL_KEY, digest);
        require(ecrecover(digest, v, r, s) == vm.addr(FIX_EVAL_KEY), "bad sig");
        console2.log("signature r");
        console2.logBytes32(r);
        console2.log("signature s");
        console2.logBytes32(s);
        console2.log("signature v", uint256(v));
        console2.log("signature (r||s||v)");
        console2.logBytes(abi.encodePacked(r, s, v));
    }
}
