// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Minimal subset of Foundry's cheatcode interface, declared locally
///         so the test suite needs no external dependencies (forge-std is not
///         vendored in this offline workspace).
interface Vm {
    function prank(address msgSender) external;
    function expectRevert() external;
    function warp(uint256 newTimestamp) external;
}

/// @notice Tiny assertion base for the tests. A failed assertion reverts,
///         which Foundry reports as a test failure with the message attached.
contract MinimalTest {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function assertTrue(bool condition, string memory message) internal pure {
        if (!condition) revert(message);
    }

    function assertFalse(bool condition, string memory message) internal pure {
        if (condition) revert(message);
    }

    function assertEq(uint256 a, uint256 b, string memory message) internal pure {
        if (a != b) revert(message);
    }

    function assertEq(address a, address b, string memory message) internal pure {
        if (a != b) revert(message);
    }
}
