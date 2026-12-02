// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {RelicSettle} from "../src/RelicSettle.sol";
import {MockHSK} from "../src/MockHSK.sol";

/// @notice Minimal cheatcode surface for scripts, declared locally so this
///         project needs no forge-std (fully offline workspace).
interface ScriptVm {
    function envAddress(string memory name) external view returns (address);
    function envUint(string memory name) external view returns (uint256);
    function envOr(string memory name, uint256 defaultValue) external view returns (uint256);
    function startBroadcast() external;
    function stopBroadcast() external;
}

/// @title Deploy — RelicAgent deployment for HashKey Chain TESTNET (chain 133)
/// @author Crypto Relic
/// @notice Pinned testnet parameters (researched 23 Nov 2026 — see LIVE-PARAMS.md):
///           chain ID:  133 (0x85)
///           RPC:       https://testnet.hsk.xyz
///           explorer:  https://testnet-explorer.hsk.xyz
///           gas token: HSK (claim test HSK from https://testnet-explorer.hsk.xyz/faucet)
///         There is NO official HashKey test USDT/USDC on chain 133, so the
///         settlement token for the testnet run is our own MockHSK, deployed
///         by this script. Deploy order: MockHSK first, then RelicSettle
///         pointing at it.
///
///         Exact deploy command (from the repo root; wallet must already
///         hold testnet HSK for gas):
///
///           set -a; source secrets/testnet-wallet.env; set +a
///           REQUIRE_CHAIN_ID=133 MAX_AMOUNT=10000000000000000000000 \
///             forge script script/Deploy.s.sol:Deploy \
///             --rpc-url https://testnet.hsk.xyz \
///             --broadcast --private-key $EVM_PRIVATE_KEY
///
///         MAX_AMOUNT is the per-settlement cap in raw units; the value above
///         is 10,000 tokens at 18 decimals (also the script default when
///         MAX_AMOUNT is unset). REQUIRE_CHAIN_ID=133 makes the script
///         revert if it is ever pointed at the wrong network.
///         Deployed addresses land in broadcast/Deploy.s.sol/133/run-latest.json.
///
///         SETTLEMENT_TOKEN_ADDRESS override: if an official test token is
///         published later, set SETTLEMENT_TOKEN_ADDRESS=<address> and the
///         script skips MockHSK and deploys RelicSettle against that token.
///
/// @dev Mainnet note: the hackathon rules require a separate MAINNET
///      deployment (chain 177) for demo eligibility — this script and the
///      desk testnet wallet are TESTNET ONLY. Do not reuse the testnet key
///      or this exact command for mainnet.
contract Deploy {
    ScriptVm internal constant vm = ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// @notice Default per-settlement cap if MAX_AMOUNT is not set:
    ///         10,000 tokens at 18 decimals (raw units).
    uint256 internal constant DEFAULT_MAX_AMOUNT = 10_000 ether;

    function run() external returns (address relicSettle, address tokenUsed) {
        // Safety rail: if REQUIRE_CHAIN_ID is set (133 for HashKey testnet),
        // refuse to broadcast on any other network.
        uint256 requiredChainId = vm.envOr("REQUIRE_CHAIN_ID", 0);
        if (requiredChainId != 0) {
            require(block.chainid == requiredChainId, "Deploy: wrong chain id");
        }

        // address(0) when SETTLEMENT_TOKEN_ADDRESS is unset -> deploy MockHSK.
        // On HashKey testnet this is the intended path (no official test
        // stablecoin exists on chain 133 — see LIVE-PARAMS.md).
        try vm.envAddress("SETTLEMENT_TOKEN_ADDRESS") returns (address t) {
            tokenUsed = t;
        } catch {
            tokenUsed = address(0);
        }
        uint256 maxAmount = vm.envOr("MAX_AMOUNT", DEFAULT_MAX_AMOUNT);

        vm.startBroadcast();
        if (tokenUsed == address(0)) {
            tokenUsed = address(new MockHSK());
        }
        relicSettle = address(new RelicSettle(tokenUsed, maxAmount));
        vm.stopBroadcast();
    }
}
