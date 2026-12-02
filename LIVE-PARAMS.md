# HashKey Chain — Live Parameters for RelicAgent Deployment

Researched 23 Nov 2026 from official/public sources only. Nothing here was deployed or submitted.
Hackathon: HSK Chain Horizon Hackathon · Seoul (DoraHacks) — registration & submission deadline
**3 Dec 2026, 13:00 KST = 04:00 UTC = 09:30 IST**.

> ⚠️ **Read the DoraHacks section first.** The hackathon requires the project's smart contract to be
> deployed on **HSK Chain mainnet** — projects without a mainnet deployment automatically lose
> eligibility for demo selection, and winning teams must deploy on mainnet to claim a prize.
> The testnet parameters below are for development/rehearsal; a mainnet deployment step is
> additionally required by the rules.

---

## 1. HashKey Chain Testnet (current)

| Parameter | Value | Source |
|---|---|---|
| Chain ID | **133** (0x85) | Official docs sanity check: "chain id — mainnet 177 (0xb1), testnet 133 (0x85)" — https://docs.hskchain.net/docs/Build-on-HashKey-Chain/RPC-Node-Provider |
| Native / gas token symbol | **HSK** | Chainlink CCIP directory lists HSK as the testnet native gas token — https://docs.chain.link/ccip/directory/testnet/chain/ethereum-testnet-sepolia-hashkey-1 ; chain directory — https://www.chainindex.dev/chains/hashkey-chain-testnet |
| Public RPC (primary) | **https://testnet.hsk.xyz** | viem `hashkeyTestnet` config update changed the default RPC to this URL — https://github.com/wevm/viem/commit/042bf3963a7435adc1044a61df03cd65f31eeac9 ; the same host is the testnet sequencer endpoint in the official node docs — https://docs.hskchain.net/docs/Build-on-HashKey-Chain/RPC-Node-Provider |
| Public RPC (legacy / alternative) | https://hashkeychain-testnet.alt.technology | Chain directory (was also the previous viem default) — https://www.chainindex.dev/chains/hashkey-chain-testnet |
| Public RPC (third-party) | https://hashkey-testnet.drpc.org | dRPC chain list — https://drpc.org/chainlist/hashkey-testnet-rpc |
| Block explorer | **https://testnet-explorer.hsk.xyz** | viem `hashkeyTestnet` config update ("HashKey Chain Testnet explorer") — https://github.com/wevm/viem/commit/042bf3963a7435adc1044a61df03cd65f31eeac9 |
| Block explorer (legacy) | https://hashkeychain-testnet-explorer.alt.technology | dRPC chain list — https://drpc.org/chainlist/hashkey-testnet-rpc |

**Deprecated — do NOT use:** an older testnet, explicitly labelled "discard", exists with chain ID
**230315** and native token **tHSK** (RPC https://testnet.hashkeychain/rpc, explorer
https://testnet.hashkeyscan.io). It is superseded by chain 133 above.
Source: https://www.chainindex.dev/chains/hashkey-chain-testnet-discard

Mainnet reference (needed for the hackathon's mainnet-deployment rule): chain ID **177** (0xb1),
sequencer https://mainnet.hsk.xyz, explorer https://hashkey.blockscout.com.
Sources: https://docs.hskchain.net/docs/Build-on-HashKey-Chain/RPC-Node-Provider ;
https://thirdweb.com/hashkey-chain

## Desk testnet wallet

- **Desk testnet wallet (address only):** `0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F`
  Fresh, testnet-only wallet generated 23 Nov 2026 for the RelicAgent testnet deployment.
  The private key lives ONLY in `~/workspace/hsk-chain/secrets/testnet-wallet.env`
  (mode 600, never committed). Currently unfunded — one claim from the explorer faucet
  (https://faucet.hskchain.net/faucet) is the only step left before deploying.
  Do NOT use this wallet on mainnet.

## 2. Faucet

- **Explorer faucet:** https://faucet.hskchain.net/faucet — a faucet page exists on the
  official testnet explorer domain; referenced in a third-party project doc
  ("Get test HSK from faucet: https://faucet.hskchain.net/faucet") —
  https://github.com/venkat5599/ghost-shell/blob/HEAD/docs/VERCEL_ENV_VARIABLES.md
  It dispenses test **HSK** (gas). **Drip amount, rate limits and any eligibility steps
  (login, captcha, mainnet-balance requirement) could not be confirmed** — the explorer page
  itself could not be fetched during this research pass.
- **thirdweb universal faucet (0.01 tHSK / day)** applies to the **deprecated** testnet
  (chain 230315), not to chain 133 — do not rely on it.
  Source: https://blog.thirdweb.com/faucet-guides/how-to-get-free-hashkey-token-thsk-from-hashkey-chain-testnet-faucet/
- No official HashKey faucet page for chain 133 was found in the official docs
  (docs.hskchain.net) during this pass.

## 3. Test token addresses on testnet (chain 133)

- **LINK (Chainlink):** `0x8418c4d7e8e17ab90232DC72150730E6c4b84F57` — 18 decimals.
  Source (official Chainlink docs): https://docs.chain.link/resources/link-token-contracts
- **Test USDT / USDC:** **No test stablecoin contract addresses for chain 133 are officially
  published by HashKey** in the sources checked (official docs, DoraHacks page). A third-party
  x402 SDK notes the testnet USDC is an EIP-3009 token named "USD Coin", version "2", but
  publishes no address — https://pypi.org/project/uvd-x402-sdk/0.104.0/
  → **Plan stands: deploy our own MockHSK** (and, if a stablecoin-like token is needed for the
  demo, deploy our own mock ERC-20) rather than relying on an official test stablecoin.
- Note: HashPay (a third-party dApp) runs a mock-USDT mint faucet for its own app on HashKey
  Chain — it is not an official HashKey test token: https://www.hashpay.tech/docs
- **PINNED (2 Dec 2026):** the HSP QA rail's testnet USDC on chain 133 is
  `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6` — name "USD Coin", symbol "USDC",
  **6 decimals**, verified by direct `cast call` (name/symbol/decimals) against
  https://testnet.hsk.xyz on 2 Dec 2026. Address source: AgentSettle's README (the working
  HSP integration), cross-checked on-chain. The live `get_chain_config` probe (FLOW.md §8.1)
  could not be completed from this VM on 2 Dec: the only working egress exits are
  Cloudflare-blocked (HTTP 403 "Attention Required") for mcp-qa.hashkeymerchant.com and all
  other routes were down — re-run §8.1 when an unblocked route exists to confirm the server
  still returns this same token. Desk wallet USDC balance at pinning time: **0** (funding
  route still open — see FLOW.md §8.2).

## 4. Contract source verification (testnet explorer)

- **Not directly confirmable in this pass:** the testnet explorer
  (https://testnet-explorer.hsk.xyz) could not be fetched, so its verification UI could not be
  inspected.
- Strong indication it is a **Blockscout** instance: the mainnet explorer is Blockscout
  (https://hashkey.blockscout.com — https://thirdweb.com/hashkey-chain), and Blockscout
  instances support both:
  - **UI verification** (contract page → "Verify & publish"), and
  - **`forge verify-contract`** with `--verifier blockscout --verifier-url https://testnet-explorer.hsk.xyz/api/`
    (standard Blockscout API convention — treat the exact verifier URL as **to be confirmed**
    against the live explorer before use).

## 5. DoraHacks hackathon page — submission requirements

Source: https://dorahacks.io/hackathon/hskchainseoul/detail (fetched 23 Nov 2026)

- **Tracks (select one when submitting):**
  1. **AI Agent Trading** — AI agent for automated trading on a DEX such as HSKSwap; market
     monitoring, on-chain analysis, autonomous order execution, arbitrage/spread spotting,
     strict risk controls / stop-loss, conversational interface for positions & PnL.
  2. **Agent Payments & A2A Settlement (HSP: HashKey Settlement Platform)** — use **HSP's API**
     for agent-to-agent payments: the Payment Agent takes the receiving agent's payment terms,
     creates a **Payment Mandate**, completes the wallet signature, and uses HSP's Gateway to
     verify and execute the on-chain payment. The HSP user manual is in the top menu at
     **HashFans**. Using HSP is stated as a requirement for the payment track.
- **Prize pool:** 12,000 USDT total, 6,000 USDT per track (1st 3,000 / 2nd 2,000 / 3rd 1,000).
  Prizes distributed within 14 working days; winner announcement 6 Dec 2026.
- **⚠️ Mainnet rule:** "Deploy the project's smart contract on HSK Chain mainnet. Projects
  without a mainnet deployment automatically lose eligibility for demo selection." /
  "Winning teams must deploy their projects on HSK Chain mainnet to claim a prize."
- **Originality:** entries must be original and built or rebuilt during the hackathon
  (event window 20 Nov – 5 Dec 2026).
- **Bonus points:** using officially recommended products and frameworks earns bonus points.
- **Eligibility:** individuals and teams from any country may enter.
- **Demo Day:** 5 Dec 2026, Seoul (venue TBA). In-person pitchers receive priority for demo
  selection; online presenters must attend at their assigned time to keep their slot. Demo
  selection announced 4 Dec 2026.
- **No fees:** the organizer states it never charges any fee for registration, review,
  deposits or services.
- **Exact "Submit Build" form fields:** not visible on the public detail page (the submission
  form sits behind DoraHacks login/registration) — the page text specifies the requirements
  above but does not enumerate form fields. Track selection is part of the DoraHacks
  submission flow per the two-track structure; the precise field list is **unknown** until the
  form is opened by a registered participant.

## Still unknown

1. Explorer faucet drip amount, claim frequency, and eligibility steps for chain 133.
2. Whether the testnet explorer is Blockscout and the exact `forge verify-contract`
   verifier URL (explorer could not be fetched this pass).
3. Any official HashKey-published test USDT/USDC address on chain 133 (none found — assumed
   none; MockHSK plan stands).
4. The exact field list of the DoraHacks "Submit Build" form (behind login).
5. HSP API endpoint/credentials details — the manual lives on HashFans (referenced by the
   DoraHacks page, not read in this pass); relevant only to the payments track.

## Correction (23 Nov 2026, faucet run)
- The old explorer domain testnet-explorer.hsk.xyz NO LONGER RESOLVES (DNS dead). The live official faucet is https://faucet.hskchain.net/faucet (per docs.hskchain.net Faucet page): 1 testnet HSK per address per 24h, Google reCAPTCHA required.
- FAUCET CLAIM DONE 23 Nov 15:41 IST: 1 testnet HSK sent to the desk wallet 0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F, tx 0x3c7f82e80fb9626e3ca46a995cdffbc154549ba3871f46eeacbce6ed4b4a3b73 (per the faucet page's own transaction record).
- Deployment (FLOW.md §3–§4) is queued: all routes from the VM to testnet.hsk.xyz were down at 15:45 IST (egress flap); run as soon as a route returns.

## Refinement (23 Nov 2026, HSP integration) — testnet USDC exists via the HSP chain config

- §3's finding stands for **published** addresses: HashKey publishes no test USDT/USDC address
  for chain 133 in its docs. However, a testnet USDC **does exist** on chain 133 — it is the
  settlement token of the HSP QA rail, and its full address is **returned at runtime by the HSP
  MCP server's `get_chain_config`** (address prefix `0x8FE3…`; the full address is only
  obtainable from that runtime call — pin it into §3 during the first HSP rehearsal run,
  FLOW.md §8.1). Source: HSP-AND-MAINNET.md §1 (AgentSettle's working integration).
- **MockHSK remains the settlement token for the escrow rail** (the RelicSettle rehearsal in
  FLOW.md §§3–4). The HSP rail uses the chain-config token above; the toolkit fetches its
  address and decimals from `get_chain_config` at runtime and never hardcodes them
  (`toolkit/src/hsp.js`, tested offline against a mock MCP transport).
- HSP access (resolves "Still unknown" #5): MCP QA endpoint **https://mcp-qa.hashkeymerchant.com/**,
  network `hashkey-testnet` (fallback `base-sepolia`), **no credentials**. The REST Merchant API
  is a separate rail requiring merchant-console registration and is not used. HashKey also
  directs teams to test USDC payments on Ethereum Sepolia with Circle's USDC.
- Accordingly, "Still unknown" #3 is narrowed: no *published* test stablecoin address exists,
  but the HSP chain config provides one at runtime (above).
