// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// Token that over-delivers: mints 1 extra unit to the recipient of every real transfer.
contract BonusToken is ERC20 {
    constructor() ERC20("Bonus Token", "BONUS") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from != address(0) && to != address(0)) super._update(address(0), to, 1);
    }
}

/// Malicious Agent ID. The escrow reaches `balanceOf` through a STATICCALL (it is `view` in IERC721),
/// so this mock cannot record anything in storage. Instead, on every `balanceOf` it fires `payload`
/// at `target` and communicates the outcome through its return value:
///  - inner call blocked by ReentrancyGuard  -> returns the real holder count (flow continues normally)
///  - inner call did anything else           -> returns 0 (the escrow then reverts AgentIdRequired)
/// With `bubble` set the inner revert data is re-thrown, so the whole outer call reverts with it.
contract MaliciousAgentId {
    mapping(address => uint256) public held;
    address public target;
    bytes public payload;
    bool public bubble;

    function mint(address to) external {
        held[to]++;
    }

    function setAttack(address t, bytes calldata p, bool b) external {
        target = t;
        payload = p;
        bubble = b;
    }

    // Deliberately not `view` (a view function cannot perform a low-level call).
    function balanceOf(address who) external returns (uint256) {
        if (payload.length == 0) return held[who];
        (bool ok, bytes memory ret) = target.call(payload);
        if (bubble && !ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        if (!ok && ret.length >= 4 && bytes4(ret) == ReentrancyGuard.ReentrancyGuardReentrantCall.selector) {
            return held[who];
        }
        return 0;
    }
}
