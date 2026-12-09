// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

/// @title RelayProofEscrow
/// @notice ERC-20 task rewards released to accepted Agent ID holders by evaluator attestations.
/// @dev Intended for BNB Smart Chain mainnet (chain ID 56). The EIP-712 domain binds
/// signatures to the actual chain ID and this contract's address.
/// Owner powers are exactly: propose/cancel evaluator changes and Ownable2Step
/// ownership transfer. Activation is permissionless after a two-day delay.
/// The owner cannot pause, withdraw, change the token or Agent ID, alter tasks,
/// or move user funds. Ownership renunciation is disabled. There are no fees.
/// The owner chooses the evaluator for future deposits only; each funded task
/// keeps its own evaluator. The evaluator is trusted to sign only for work that
/// actually passed. A compromised evaluator key can still release rewards of
/// tasks funded under it to their accepted agent, never to the owner or a third
/// party by virtue of that key. The two-day key-change delay is the users'
/// warning window; activation affects only tasks created afterward.
/// Late delivery after workWindow is rejected; the funder can cancel and anyone
/// can release or re-accept after expiry, subject to the acceptance checks.
/// The Agent ID contract is trusted to enforce non-transferability; this
/// contract checks only its balanceOf result.
/// The configured token must be trusted, non-rebasing USDC with exact transfers.
/// Only task rewards are pulled; unsolicited token transfers cannot be prevented
/// and cannot be rescued. No native-currency or other-token deposit API exists.
contract RelayProofEscrow is Ownable2Step, ReentrancyGuard, EIP712 {
    using SafeERC20 for IERC20;

    uint256 public constant EVALUATOR_DELAY = 2 days;
    bytes32 public constant ATTESTATION_TYPEHASH = keccak256(
        "Attestation(bytes32 proofPackId,bytes32 taskId,address agent,bytes32 artifactHash,bytes32 specificationHash,bytes32 testSuiteHash,bytes32 reportHash,bool passed,uint64 issuedAt)"
    );

    enum State { None, Open, Accepted, Paid, Cancelled, Refunded }

    struct Task {
        address funder;
        address agent;
        uint256 reward;
        uint64 deadline;
        State state;
        bytes32 specificationHash;
        bytes32 testSuiteHash;
        address evaluator;
        uint32 workWindow;
        uint64 acceptedAt;
    }

    struct Attestation {
        bytes32 proofPackId;
        bytes32 taskId;
        address agent;
        bytes32 artifactHash;
        bytes32 specificationHash;
        bytes32 testSuiteHash;
        bytes32 reportHash;
        bool passed;
        uint64 issuedAt;
    }

    IERC20 public immutable usdc;
    IERC721 public immutable agentId;
    address public evaluator;
    address public pendingEvaluator;
    uint256 public evaluatorActivationTime;
    mapping(bytes32 taskId => Task) public tasks;
    mapping(bytes32 proofPackId => bool) public proofPackUsed;
    mapping(bytes32 taskId => mapping(address agent => bool)) public agentReleased;

    error ZeroAddress();
    error AddressHasNoCode(address account);
    error InvalidState(bytes32 taskId, State actual, State expected);
    error InvalidHashes(bool specificationHashZero, bool testSuiteHashZero);
    error ZeroReward();
    error InvalidDeadline(uint64 deadline, uint256 minimum, uint256 maximum);
    error InvalidWorkWindow(uint32 workWindow);
    error WorkWindowNotElapsed(bytes32 taskId, uint256 expiresAt);
    error WorkWindowElapsed(bytes32 taskId, uint256 expiredAt);
    error InexactDeposit(bytes32 taskId, uint256 expected, uint256 balanceBefore, uint256 balanceAfter);
    error NotFunder(bytes32 taskId, address caller);
    error NotAgent(bytes32 taskId, address caller, address attestedAgent);
    error FunderCannotAccept();
    error AgentIdRequired(bytes32 taskId, address caller);
    error AcceptanceClosed(bytes32 taskId, uint64 deadline);
    error ClaimWindowClosed(bytes32 taskId, uint64 deadline);
    error RefundNotAvailable(bytes32 taskId, uint64 deadline);
    error VerificationFailed(bytes32 taskId, bytes32 proofPackId);
    error AttestationHashesMismatch(bytes32 taskId);
    error FutureAttestation(uint64 issuedAt, uint256 currentTime);
    error ProofPackAlreadyUsed(bytes32 proofPackId);
    error InvalidEvaluatorSignature(bytes32 taskId, address expectedEvaluator);
    error EvaluatorUnchanged();
    error NoPendingEvaluator();
    error EvaluatorDelayNotElapsed(uint256 activationTime, uint256 currentTime);
    error AgentPreviouslyReleased(bytes32 taskId, address agent);
    error OwnershipRenunciationDisabled();

    event TaskCreated(
        bytes32 indexed taskId,
        address indexed funder,
        uint256 reward,
        uint64 deadline,
        bytes32 specificationHash,
        bytes32 testSuiteHash,
        bytes32 offchainTaskId
    );
    event TaskAccepted(bytes32 indexed taskId, address indexed agent);
    event TaskReleased(bytes32 indexed taskId, address indexed previousAgent);
    event TaskCancelled(bytes32 indexed taskId, address indexed funder, uint256 reward);
    event TaskPaid(bytes32 indexed taskId, address indexed agent, bytes32 indexed proofPackId, uint256 reward);
    event TaskRefunded(bytes32 indexed taskId, address indexed funder, uint256 reward);
    event EvaluatorProposed(address indexed newEvaluator, uint256 activationTime);
    event EvaluatorActivated(address indexed previousEvaluator, address indexed newEvaluator);
    event EvaluatorChangeCancelled(address indexed cancelledEvaluator);

    /// @notice Configure immutable token/Agent ID contracts, evaluator and initial owner.
    /// @dev Token and Agent ID addresses must have code; all arguments must be nonzero.
    constructor(address usdc_, address agentId_, address evaluator_, address initialOwner)
        Ownable(initialOwner)
        EIP712("RelayProof", "1")
    {
        if (usdc_ == address(0) || agentId_ == address(0) || evaluator_ == address(0) || initialOwner == address(0)) {
            revert ZeroAddress();
        }
        if (usdc_.code.length == 0) revert AddressHasNoCode(usdc_);
        if (agentId_.code.length == 0) revert AddressHasNoCode(agentId_);
        usdc = IERC20(usdc_);
        agentId = IERC721(agentId_);
        evaluator = evaluator_;
        emit EvaluatorActivated(address(0), evaluator_);
    }

    /// @notice Return the on-chain task ID for a funder's off-chain task UUID.
    function taskIdFor(address funder, bytes32 offchainTaskId) public pure returns (bytes32) {
        return keccak256(abi.encode(funder, offchainTaskId));
    }

    /// @notice Lock an exact reward for an unused, funder-scoped off-chain task UUID.
    /// @dev Deadline bounds are inclusive. Task IDs cannot be reused after termination.
    /// An accepted agent must deliver within workWindow or lose exclusivity.
    function createTask(
        bytes32 offchainTaskId,
        bytes32 specificationHash,
        bytes32 testSuiteHash,
        uint256 reward,
        uint64 deadline,
        uint32 workWindow
    ) external nonReentrant returns (bytes32 taskId) {
        taskId = taskIdFor(msg.sender, offchainTaskId);
        _validateTask(taskId, specificationHash, testSuiteHash, reward, deadline, workWindow);
        _storeTask(taskId, specificationHash, testSuiteHash, reward, deadline, workWindow);
        _pullExactDeposit(taskId, reward);
        // Emit only after exact-deposit verification; any revert rolls back the log too.
        _emitTaskCreated(taskId, offchainTaskId);
    }

    function _validateTask(
        bytes32 taskId,
        bytes32 specificationHash,
        bytes32 testSuiteHash,
        uint256 reward,
        uint64 deadline,
        uint32 workWindow
    ) private view {
        Task storage task = tasks[taskId];
        if (task.state != State.None) revert InvalidState(taskId, task.state, State.None);
        if (specificationHash == bytes32(0) || testSuiteHash == bytes32(0)) revert InvalidHashes(specificationHash == bytes32(0), testSuiteHash == bytes32(0));
        if (reward == 0) revert ZeroReward();
        if (uint256(deadline) < block.timestamp + 1 hours || uint256(deadline) > block.timestamp + 365 days) {
            revert InvalidDeadline(deadline, block.timestamp + 1 hours, block.timestamp + 365 days);
        }
        if (workWindow < 1 hours || workWindow > 30 days) revert InvalidWorkWindow(workWindow);
    }

    function _storeTask(
        bytes32 taskId,
        bytes32 specificationHash,
        bytes32 testSuiteHash,
        uint256 reward,
        uint64 deadline,
        uint32 workWindow
    ) private {
        Task storage task = tasks[taskId];
        task.funder = msg.sender;
        task.agent = address(0);
        task.reward = reward;
        task.deadline = deadline;
        task.state = State.Open;
        task.specificationHash = specificationHash;
        task.testSuiteHash = testSuiteHash;
        task.evaluator = evaluator;
        task.workWindow = workWindow;
        task.acceptedAt = 0;
    }

    function _pullExactDeposit(bytes32 taskId, uint256 reward) private {
        uint256 balanceBefore = usdc.balanceOf(address(this));
        usdc.safeTransferFrom(msg.sender, address(this), reward);
        uint256 balanceAfter = usdc.balanceOf(address(this));
        if (balanceAfter < balanceBefore || balanceAfter - balanceBefore != reward) {
            revert InexactDeposit(taskId, reward, balanceBefore, balanceAfter);
        }
    }

    function _emitTaskCreated(bytes32 taskId, bytes32 offchainTaskId) private {
        Task storage task = tasks[taskId];
        emit TaskCreated(taskId, msg.sender, task.reward, task.deadline, task.specificationHash, task.testSuiteHash, offchainTaskId);
    }

    /// @notice Accept an open task or take over an expired lease before its deadline using an Agent ID wallet.
    /// @dev A released agent cannot accept the same task again.
    function acceptTask(bytes32 taskId) external nonReentrant {
        Task storage task = tasks[taskId];
        if (task.state != State.Open && !(task.state == State.Accepted && block.timestamp > uint256(task.acceptedAt) + task.workWindow)) {
            revert InvalidState(taskId, task.state, State.Open);
        }
        if (block.timestamp >= task.deadline) revert AcceptanceClosed(taskId, task.deadline);
        if (msg.sender == task.funder) revert FunderCannotAccept();
        if (agentReleased[taskId][msg.sender] || (task.state == State.Accepted && msg.sender == task.agent)) {
            revert AgentPreviouslyReleased(taskId, msg.sender);
        }
        if (agentId.balanceOf(msg.sender) == 0) revert AgentIdRequired(taskId, msg.sender);
        if (task.state == State.Accepted) {
            address previousAgent = task.agent;
            agentReleased[taskId][previousAgent] = true;
            emit TaskReleased(taskId, previousAgent);
        }
        task.agent = msg.sender;
        task.acceptedAt = uint64(block.timestamp);
        task.state = State.Accepted;
        emit TaskAccepted(taskId, msg.sender);
    }

    /// @notice Anyone may reopen an accepted task after its work window ends.
    function releaseTask(bytes32 taskId) external nonReentrant {
        Task storage task = tasks[taskId];
        if (task.state != State.Accepted) revert InvalidState(taskId, task.state, State.Accepted);
        uint256 expiresAt = uint256(task.acceptedAt) + task.workWindow;
        if (block.timestamp <= expiresAt) revert WorkWindowNotElapsed(taskId, expiresAt);
        address previousAgent = task.agent;
        agentReleased[taskId][previousAgent] = true;
        task.agent = address(0);
        task.acceptedAt = 0;
        task.state = State.Open;
        emit TaskReleased(taskId, previousAgent);
    }

    /// @notice Return an open task's reward, or an accepted task's after its work window, to its funder.
    function cancelTask(bytes32 taskId) external nonReentrant {
        Task storage task = tasks[taskId];
        if (task.state != State.Open && !(task.state == State.Accepted && block.timestamp > uint256(task.acceptedAt) + task.workWindow)) {
            revert InvalidState(taskId, task.state, State.Open);
        }
        if (msg.sender != task.funder) revert NotFunder(taskId, msg.sender);
        task.state = State.Cancelled;
        emit TaskCancelled(taskId, task.funder, task.reward);
        usdc.safeTransfer(task.funder, task.reward);
    }

    /// @notice Claim the signed task's reward as its accepted, still-credentialed agent.
    /// @dev The paid task is selected exclusively by the signed a.taskId; there is
    /// no independent unsigned task ID that could select a different payout.
    /// Claims are valid through the deadline and the inclusive work-window expiry.
    /// Late delivery after the work window is rejected; the funder can cancel and anyone
    /// can release or re-accept after expiry, subject to the acceptance checks.
    function claim(Attestation calldata a, bytes calldata signature) external nonReentrant {
        Task storage task = tasks[a.taskId];
        if (task.state != State.Accepted) revert InvalidState(a.taskId, task.state, State.Accepted);
        if (msg.sender != task.agent || a.agent != msg.sender) revert NotAgent(a.taskId, msg.sender, a.agent);
        {
            uint256 expiredAt = uint256(task.acceptedAt) + task.workWindow;
            if (block.timestamp > expiredAt) revert WorkWindowElapsed(a.taskId, expiredAt);
        }
        if (agentId.balanceOf(msg.sender) == 0) revert AgentIdRequired(a.taskId, msg.sender);
        if (block.timestamp > task.deadline) revert ClaimWindowClosed(a.taskId, task.deadline);
        if (!a.passed) revert VerificationFailed(a.taskId, a.proofPackId);
        if (a.specificationHash != task.specificationHash || a.testSuiteHash != task.testSuiteHash) {
            revert AttestationHashesMismatch(a.taskId);
        }
        if (a.issuedAt > block.timestamp) revert FutureAttestation(a.issuedAt, block.timestamp);
        if (proofPackUsed[a.proofPackId]) revert ProofPackAlreadyUsed(a.proofPackId);
        if (task.evaluator == address(0) || ECDSA.recover(hashAttestation(a), signature) != task.evaluator) {
            revert InvalidEvaluatorSignature(a.taskId, task.evaluator);
        }

        task.state = State.Paid;
        proofPackUsed[a.proofPackId] = true;
        emit TaskPaid(a.taskId, task.agent, a.proofPackId, task.reward);
        usdc.safeTransfer(task.agent, task.reward);
    }

    /// @notice Anyone may trigger an expired open or accepted task's refund to its funder.
    /// @dev Claim remains available at the exact deadline if the work window has not ended; refund starts after it.
    function refund(bytes32 taskId) external nonReentrant {
        Task storage task = tasks[taskId];
        if (task.state != State.Open && task.state != State.Accepted) revert InvalidState(taskId, task.state, State.Accepted);
        if (block.timestamp <= task.deadline) revert RefundNotAvailable(taskId, task.deadline);
        task.state = State.Refunded;
        emit TaskRefunded(taskId, task.funder, task.reward);
        usdc.safeTransfer(task.funder, task.reward);
    }

    /// @notice Propose a replacement evaluator, restarting the full warning window.
    function proposeEvaluator(address newEvaluator) external onlyOwner {
        if (newEvaluator == address(0)) revert ZeroAddress();
        if (newEvaluator == evaluator) revert EvaluatorUnchanged();
        pendingEvaluator = newEvaluator;
        evaluatorActivationTime = block.timestamp + EVALUATOR_DELAY;
        emit EvaluatorProposed(newEvaluator, evaluatorActivationTime);
    }

    /// @notice Activate the pending evaluator once the two-day delay has elapsed.
    function activateEvaluator() external {
        address newEvaluator = pendingEvaluator;
        if (newEvaluator == address(0)) revert NoPendingEvaluator();
        if (block.timestamp < evaluatorActivationTime) revert EvaluatorDelayNotElapsed(evaluatorActivationTime, block.timestamp);
        address previousEvaluator = evaluator;
        evaluator = newEvaluator;
        delete pendingEvaluator;
        delete evaluatorActivationTime;
        emit EvaluatorActivated(previousEvaluator, newEvaluator);
    }

    /// @notice Cancel the outstanding evaluator proposal without changing the active key.
    function cancelEvaluatorChange() external onlyOwner {
        address cancelledEvaluator = pendingEvaluator;
        if (cancelledEvaluator == address(0)) revert NoPendingEvaluator();
        delete pendingEvaluator;
        delete evaluatorActivationTime;
        emit EvaluatorChangeCancelled(cancelledEvaluator);
    }

    /// @notice Return the chain- and contract-bound EIP-712 attestation digest.
    function hashAttestation(Attestation calldata a) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(
            ATTESTATION_TYPEHASH,
            a.proofPackId,
            a.taskId,
            a.agent,
            a.artifactHash,
            a.specificationHash,
            a.testSuiteHash,
            a.reportHash,
            a.passed,
            a.issuedAt
        )));
    }

    /// @notice Ownership can only change through the two-step transfer process.
    function renounceOwnership() public override onlyOwner {
        revert OwnershipRenunciationDisabled();
    }
}
