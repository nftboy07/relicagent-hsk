// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title MockHSK — minimal hand-written ERC-20 for offline tests
/// @author Crypto Relic
/// @notice Stands in for the real settlement token on HashKey Chain testnet
///         (TODO(live): the real token address comes from the official
///         HashKey Chain docs) so the RelicSettle flow can be built and
///         tested fully offline. NOT for production: `mint` is public on
///         purpose, for tests and local demos only.
contract MockHSK {
    string public constant name = "Mock HashKey Token";
    string public constant symbol = "mHSK";
    uint8 public constant decimals = 18;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 amount);
    event Approval(address indexed owner, address indexed spender, uint256 amount);

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "MockHSK: insufficient allowance");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - amount;
        }
        _transfer(from, to, amount);
        return true;
    }

    /// @notice Public mint — tests and local demos only.
    function mint(address to, uint256 amount) external {
        require(to != address(0), "MockHSK: mint to zero address");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(to != address(0), "MockHSK: transfer to zero address");
        require(balanceOf[from] >= amount, "MockHSK: insufficient balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}
