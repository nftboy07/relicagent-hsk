// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Minimal ERC-20 interface — only what RelicSettle needs.
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title RelicSettle — guardrailed agent-to-agent settlement escrow
/// @author Crypto Relic
/// @notice Built for the HSK Chain Horizon Hackathon (DoraHacks), track
///         "Agent Payments & A2A Settlement": a payer agent escrows ERC-20
///         tokens to settle with a payee agent; the payer releases them on
///         delivery, or the funds are refunded under the rule below.
/// @dev The token is supplied at construction — no token address, chain id,
///      or decimal count is hardcoded anywhere. All amounts are raw token
///      units. HashKey Chain deployment parameters are TODO(live).
///
///      REFUND RULE (the one clean rule for this contract):
///        - While a settlement is Escrowed, the PAYER may refund (cancel)
///          it at any time, before or after expiry.
///        - Once the expiry has passed, ANYONE may trigger the refund.
///        - A released settlement can never be refunded, and a refunded
///          settlement can never be released.
contract RelicSettle {
    enum Status {
        None,
        Escrowed,
        Released,
        Refunded
    }

    struct Settlement {
        address payerAgent;
        address payeeAgent;
        uint256 amount;
        uint256 expiry;
        Status status;
    }

    /// @notice The escrowed ERC-20 token (passed in at construction).
    IERC20 public immutable token;

    /// @notice Per-settlement cap, in raw token units. Set at construction.
    uint256 public immutable maxAmount;

    /// @notice All settlements ever created; the index is the settlement id.
    Settlement[] public settlements;

    // Hand-rolled reentrancy mutex (no external libraries).
    uint256 private _lock = 1;

    event SettlementCreated(
        uint256 indexed settlementId,
        address indexed payerAgent,
        address indexed payeeAgent,
        uint256 amount,
        uint256 expiry
    );
    event SettlementReleased(uint256 indexed settlementId, address indexed payeeAgent, uint256 amount);
    event SettlementRefunded(uint256 indexed settlementId, address indexed payerAgent, uint256 amount);

    modifier nonReentrant() {
        require(_lock == 1, "RelicSettle: reentrant call");
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @param token_ The ERC-20 token to escrow (TODO(live): the real
    ///        settlement token address on HashKey Chain testnet is passed
    ///        here at deploy time — see README "Going live").
    /// @param maxAmount_ Per-settlement cap in raw token units.
    constructor(address token_, uint256 maxAmount_) {
        require(token_ != address(0), "RelicSettle: token is zero address");
        require(maxAmount_ > 0, "RelicSettle: cap is zero");
        token = IERC20(token_);
        maxAmount = maxAmount_;
    }

    /// @notice Create a settlement: pulls `amount` of the token from the
    ///         caller (the payer agent) into escrow for `payeeAgent`
    ///         until `expiry`.
    /// @dev The payer must have approved this contract for at least `amount`.
    /// @return settlementId The id of the new settlement.
    function createSettlement(address payeeAgent, uint256 amount, uint256 expiry)
        external
        nonReentrant
        returns (uint256 settlementId)
    {
        require(payeeAgent != address(0), "RelicSettle: payee is zero address");
        require(amount > 0, "RelicSettle: amount is zero");
        require(amount <= maxAmount, "RelicSettle: amount exceeds cap");
        require(expiry > block.timestamp, "RelicSettle: expiry not in future");

        settlementId = settlements.length;
        settlements.push(
            Settlement({
                payerAgent: msg.sender,
                payeeAgent: payeeAgent,
                amount: amount,
                expiry: expiry,
                status: Status.Escrowed
            })
        );

        require(token.transferFrom(msg.sender, address(this), amount), "RelicSettle: transferFrom failed");

        emit SettlementCreated(settlementId, msg.sender, payeeAgent, amount, expiry);
    }

    /// @notice Release an escrowed settlement to its payee agent.
    /// @dev Only the payer, only while Escrowed, only before expiry.
    ///      State is set before the transfer (checks-effects-interactions).
    function release(uint256 settlementId) external nonReentrant {
        Settlement storage settlement = _settlement(settlementId);
        require(settlement.status == Status.Escrowed, "RelicSettle: not escrowed");
        require(msg.sender == settlement.payerAgent, "RelicSettle: not the payer");
        require(block.timestamp < settlement.expiry, "RelicSettle: settlement expired");

        settlement.status = Status.Released;
        require(token.transfer(settlement.payeeAgent, settlement.amount), "RelicSettle: transfer failed");

        emit SettlementReleased(settlementId, settlement.payeeAgent, settlement.amount);
    }

    /// @notice Refund an escrowed settlement back to its payer agent.
    /// @dev Rule: the payer may refund at any time while Escrowed; anyone
    ///      may refund once the expiry has passed. Never after release.
    function refund(uint256 settlementId) external nonReentrant {
        Settlement storage settlement = _settlement(settlementId);
        require(settlement.status == Status.Escrowed, "RelicSettle: not escrowed");
        require(
            msg.sender == settlement.payerAgent || block.timestamp >= settlement.expiry,
            "RelicSettle: refund not yet allowed"
        );

        settlement.status = Status.Refunded;
        require(token.transfer(settlement.payerAgent, settlement.amount), "RelicSettle: transfer failed");

        emit SettlementRefunded(settlementId, settlement.payerAgent, settlement.amount);
    }

    /// @notice Number of settlements created so far.
    function settlementCount() external view returns (uint256) {
        return settlements.length;
    }

    function _settlement(uint256 settlementId) internal view returns (Settlement storage settlement) {
        require(settlementId < settlements.length, "RelicSettle: unknown settlement");
        settlement = settlements[settlementId];
    }
}
