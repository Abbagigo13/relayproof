// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RelayProofEscrow} from "../RelayProofEscrow.sol";

/// Plain 18-decimal ERC20 standing in for USDC.
contract MockUSDC is ERC20 {
    constructor() ERC20("Mock USDC", "USDC") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Non-transferable ERC721-like Agent ID: only balanceOf matters to the escrow.
contract MockAgentId {
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => address) public ownerOf;
    uint256 public nextId;

    function mint(address to) external returns (uint256 id) {
        id = ++nextId;
        ownerOf[id] = to;
        balanceOf[to]++;
    }

    function burnOne(address from) external {
        balanceOf[from]--;
    }

    function transferFrom(address, address, uint256) external pure {
        revert("SOULBOUND");
    }

    function approve(address, uint256) external pure {
        revert("SOULBOUND");
    }
}

/// Token that burns 1% of every transfer (fee-on-transfer).
contract FeeToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// Token whose transfer/transferFrom return false (without moving funds) while `failing` is set.
contract FalseToken is ERC20 {
    bool public failing = true;

    constructor() ERC20("False Token", "FALSE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setFailing(bool f) external {
        failing = f;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (failing) return false;
        return super.transfer(to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (failing) return false;
        return super.transferFrom(from, to, amount);
    }
}

/// Agent / funder contract that re-enters the escrow from a token transfer hook.
contract Reenterer {
    RelayProofEscrow public escrow;
    bytes public payload;
    bool public bubble;
    bool public lastOk;
    bytes public lastRet;
    uint256 public attempts;

    constructor(RelayProofEscrow e) {
        escrow = e;
    }

    function setPayload(bytes calldata p, bool b) external {
        payload = p;
        bubble = b;
    }

    function onToken() external {
        if (payload.length == 0) return;
        attempts++;
        (bool ok, bytes memory ret) = address(escrow).call(payload);
        lastOk = ok;
        lastRet = ret;
        if (bubble && !ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function approveToken(IERC20 t) external {
        t.approve(address(escrow), type(uint256).max);
    }

    function create(bytes32 off, bytes32 spec, bytes32 tests, uint256 reward, uint64 dl, uint32 win)
        external
        returns (bytes32)
    {
        return escrow.createTask(off, spec, tests, reward, dl, win);
    }

    function accept(bytes32 id) external {
        escrow.acceptTask(id);
    }

    function claim(RelayProofEscrow.Attestation calldata a, bytes calldata sig) external {
        escrow.claim(a, sig);
    }
}

/// ERC20 that calls a hook contract after each real transfer.
contract ReentrantToken is ERC20 {
    address public hook;

    constructor() ERC20("Reentrant", "RE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setHook(address h) external {
        hook = h;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (hook != address(0) && from != address(0) && to != address(0)) Reenterer(hook).onToken();
    }
}

abstract contract EscrowTestBase is Test {
    RelayProofEscrow internal escrow;
    MockUSDC internal usdc;
    MockAgentId internal ids;

    uint256 internal evalPk;
    address internal evaluator;
    uint256 internal evalPk2;
    address internal evaluator2;

    address internal owner = makeAddr("owner");
    address internal funder = makeAddr("funder");
    address internal agent = makeAddr("agent");
    address internal agent2 = makeAddr("agent2");
    address internal stranger = makeAddr("stranger");

    bytes32 internal constant SPEC = keccak256("spec");
    bytes32 internal constant TESTS = keccak256("tests");
    bytes32 internal constant OFF = keccak256("offchain-1");
    uint256 internal constant REWARD = 1_000e18;
    uint32 internal constant WINDOW = 1 days;
    uint256 internal constant T0 = 1_700_000_000;

    function setUp() public virtual {
        vm.warp(T0);
        (evaluator, evalPk) = makeAddrAndKey("evaluator");
        (evaluator2, evalPk2) = makeAddrAndKey("evaluator2");
        usdc = new MockUSDC();
        ids = new MockAgentId();
        escrow = _deploy(address(usdc));
        usdc.mint(funder, 1e36);
        ids.mint(agent);
        ids.mint(agent2);
    }

    function _deploy(address token) internal returns (RelayProofEscrow) {
        return new RelayProofEscrow(token, address(ids), evaluator, owner);
    }

    function _deadline() internal view returns (uint64) {
        return uint64(block.timestamp + 7 days);
    }

    function _create(bytes32 off) internal returns (bytes32 id) {
        id = _createFull(off, REWARD, _deadline(), WINDOW);
    }

    function _createFull(bytes32 off, uint256 reward, uint64 dl, uint32 win) internal returns (bytes32 id) {
        vm.startPrank(funder);
        IERC20(address(escrow.usdc())).approve(address(escrow), type(uint256).max);
        id = escrow.createTask(off, SPEC, TESTS, reward, dl, win);
        vm.stopPrank();
    }

    function _accept(bytes32 id, address who) internal {
        vm.prank(who);
        escrow.acceptTask(id);
    }

    function _att(bytes32 id, address who, bytes32 proofId)
        internal
        view
        returns (RelayProofEscrow.Attestation memory a)
    {
        a = RelayProofEscrow.Attestation({
            proofPackId: proofId,
            taskId: id,
            agent: who,
            artifactHash: keccak256("artifact"),
            specificationHash: SPEC,
            testSuiteHash: TESTS,
            reportHash: keccak256("report"),
            passed: true,
            issuedAt: uint64(block.timestamp)
        });
    }

    function _sign(uint256 pk, RelayProofEscrow.Attestation memory a) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, escrow.hashAttestation(a));
        return abi.encodePacked(r, s, v);
    }

    /// Build + sign (with the default evaluator) + submit a valid claim as `who`.
    function _claim(bytes32 id, address who, bytes32 proofId) internal {
        RelayProofEscrow.Attestation memory a = _att(id, who, proofId);
        bytes memory sig = _sign(evalPk, a);
        vm.prank(who);
        escrow.claim(a, sig);
    }

    function _state(bytes32 id) internal view returns (RelayProofEscrow.State s) {
        (,,,, s,,,,,) = escrow.tasks(id);
    }

    function _taskAgent(bytes32 id) internal view returns (address a) {
        (, a,,,,,,,,) = escrow.tasks(id);
    }

    function _taskReward(bytes32 id) internal view returns (uint256 r) {
        (,, r,,,,,,,) = escrow.tasks(id);
    }

    function _taskDeadline(bytes32 id) internal view returns (uint64 d) {
        (,,, d,,,,,,) = escrow.tasks(id);
    }

    function _acceptedAt(bytes32 id) internal view returns (uint64 t) {
        (,,,,,,,,, t) = escrow.tasks(id);
    }
}
