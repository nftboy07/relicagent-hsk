// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MinimalTest} from "./MinimalTest.sol";
import {RelicSettle} from "../src/RelicSettle.sol";
import {MockHSK} from "../src/MockHSK.sol";

/// @title RelicSettle tests — fully offline, no forge-std.
/// @author Crypto Relic
contract RelicSettleTest is MinimalTest {
    uint256 internal constant CAP = 1_000 ether; // per-settlement cap (raw units)
    uint256 internal constant AMOUNT = 250 ether;

    MockHSK internal token;
    RelicSettle internal settle;

    address internal payerAgent = address(0xA11CE5);
    address internal payeeAgent = address(0xBEC191);
    address internal stranger = address(0x57AA6E);

    function setUp() public {
        token = new MockHSK();
        settle = new RelicSettle(address(token), CAP);
        token.mint(payerAgent, 10_000 ether);
    }

    function _expiry() internal view returns (uint256) {
        return block.timestamp + 1 days;
    }

    function _create(uint256 amount) internal returns (uint256 id) {
        vm.prank(payerAgent);
        token.approve(address(settle), amount);
        vm.prank(payerAgent);
        id = settle.createSettlement(payeeAgent, amount, _expiry());
    }

    // --- happy path: the full lifecycle ------------------------------------

    function testCreateEscrowsFunds() public {
        uint256 id = _create(AMOUNT);
        assertEq(id, 0, "first settlement id is 0");
        assertEq(token.balanceOf(payerAgent), 10_000 ether - AMOUNT, "payer debited");
        assertEq(token.balanceOf(address(settle)), AMOUNT, "escrow holds the amount");
        assertEq(token.balanceOf(payeeAgent), 0, "payee not paid yet");
        assertEq(settle.settlementCount(), 1, "one settlement recorded");
    }

    function testCreateThenReleasePaysPayee() public {
        uint256 id = _create(AMOUNT);
        vm.prank(payerAgent);
        settle.release(id);
        assertEq(token.balanceOf(payeeAgent), AMOUNT, "payee paid in full");
        assertEq(token.balanceOf(address(settle)), 0, "escrow emptied");
        assertEq(token.balanceOf(payerAgent), 10_000 ether - AMOUNT, "payer balance unchanged by release");
    }

    function testPayerCanRefundBeforeExpiry() public {
        uint256 id = _create(AMOUNT);
        vm.prank(payerAgent);
        settle.refund(id);
        assertEq(token.balanceOf(payerAgent), 10_000 ether, "payer made whole");
        assertEq(token.balanceOf(address(settle)), 0, "escrow emptied");
        assertEq(token.balanceOf(payeeAgent), 0, "payee never paid");
    }

    function testAnyoneCanRefundAfterExpiry() public {
        uint256 id = _create(AMOUNT);
        vm.warp(_expiry() + 1);
        vm.prank(stranger);
        settle.refund(id);
        assertEq(token.balanceOf(payerAgent), 10_000 ether, "payer refunded after expiry");
        assertEq(token.balanceOf(address(settle)), 0, "escrow emptied");
    }

    // --- guardrails ----------------------------------------------------------

    function testCreateAboveCapReverts() public {
        vm.prank(payerAgent);
        token.approve(address(settle), CAP + 1);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.createSettlement(payeeAgent, CAP + 1, _expiry());
    }

    function testCreateAtCapSucceeds() public {
        uint256 id = _create(CAP);
        assertEq(token.balanceOf(address(settle)), CAP, "cap-sized settlement escrowed");
        vm.prank(payerAgent);
        settle.release(id);
        assertEq(token.balanceOf(payeeAgent), CAP, "cap-sized settlement released");
    }

    function testCreateZeroAmountReverts() public {
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.createSettlement(payeeAgent, 0, _expiry());
    }

    function testCreateZeroPayeeReverts() public {
        vm.prank(payerAgent);
        token.approve(address(settle), AMOUNT);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.createSettlement(address(0), AMOUNT, _expiry());
    }

    function testCreatePastExpiryReverts() public {
        vm.prank(payerAgent);
        token.approve(address(settle), AMOUNT);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.createSettlement(payeeAgent, AMOUNT, block.timestamp);
    }

    function testReleaseByNonPayerReverts() public {
        uint256 id = _create(AMOUNT);
        vm.prank(stranger);
        vm.expectRevert();
        settle.release(id);
    }

    function testReleaseAfterExpiryReverts() public {
        uint256 id = _create(AMOUNT);
        vm.warp(_expiry() + 1);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.release(id);
    }

    function testDoubleReleaseReverts() public {
        uint256 id = _create(AMOUNT);
        vm.prank(payerAgent);
        settle.release(id);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.release(id);
    }

    function testDoubleRefundReverts() public {
        uint256 id = _create(AMOUNT);
        vm.prank(payerAgent);
        settle.refund(id);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.refund(id);
    }

    function testRefundAfterReleaseReverts() public {
        uint256 id = _create(AMOUNT);
        vm.prank(payerAgent);
        settle.release(id);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.refund(id);
    }

    function testReleaseAfterRefundReverts() public {
        uint256 id = _create(AMOUNT);
        vm.prank(payerAgent);
        settle.refund(id);
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.release(id);
    }

    function testStrangerRefundBeforeExpiryReverts() public {
        uint256 id = _create(AMOUNT);
        vm.prank(stranger);
        vm.expectRevert();
        settle.refund(id);
    }

    function testUnknownSettlementReverts() public {
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.release(999);
    }

    function testCreateWithoutAllowanceReverts() public {
        vm.prank(payerAgent);
        vm.expectRevert();
        settle.createSettlement(payeeAgent, AMOUNT, _expiry());
    }

    function testConstructorZeroTokenReverts() public {
        vm.expectRevert();
        new RelicSettle(address(0), CAP);
    }

    function testConstructorZeroCapReverts() public {
        vm.expectRevert();
        new RelicSettle(address(token), 0);
    }
}
