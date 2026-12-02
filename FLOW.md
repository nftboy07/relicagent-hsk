# FLOW.md — the exact end-to-end live run (HashKey Chain testnet)

**Author: Crypto Relic** · HSK Chain Horizon Hackathon · RelicAgent
Track: Agent Payments & A2A Settlement · Submit before **3 Dec 2026, 09:30 IST**

This is the copy-paste runbook for deploying RelicAgent on HashKey Chain
testnet and running one full agent-to-agent settlement rehearsal
(release path + refund path). Everything is prepared: the desk testnet
wallet exists and the parameters are pinned. **The only step left before
§3 is claiming testnet HSK for gas (§2).**

> ⚠️ **Mainnet rule (hackathon):** the DoraHacks rules require the project
> contract on HSK Chain **mainnet** (chain 177) for demo eligibility.
> This runbook is the testnet rehearsal only — the mainnet deployment is a
> separate, later step with a different wallet. Never reuse the desk
> testnet key on mainnet. See LIVE-PARAMS.md §5.

---

## 0. Pinned parameters (researched 23 Nov 2026 — sources in LIVE-PARAMS.md)

| Parameter | Value |
|---|---|
| Network | HashKey Chain Testnet |
| Chain ID | **133** (0x85) |
| RPC URL | **https://testnet.hsk.xyz** |
| Block explorer | **https://testnet-explorer.hsk.xyz** |
| Native gas token | **HSK** |
| Faucet | https://testnet-explorer.hsk.xyz/faucet (drip amount / eligibility unconfirmed) |
| Settlement token | **Our own MockHSK** — no official test USDT/USDC is published for chain 133 |
| Desk testnet wallet | `0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F` (key in `secrets/testnet-wallet.env`, testnet only) |
| Per-settlement cap | 10,000 tokens @ 18 decimals = `10000000000000000000000` raw units |

## 1. Prerequisites

- Foundry installed (`forge --version`); Node ≥ 18 for the toolkit.
- This repo checked out; `forge test --offline` and
  `node toolkit/test/run-tests.js` green offline.
- `secrets/testnet-wallet.env` present (mode 600) — it holds the desk
  testnet wallet's `EVM_PRIVATE_KEY`. Never commit it (`secrets/` is
  gitignored).

## 2. Fund the desk wallet (the one remaining step before deploy)

1. Open https://testnet-explorer.hsk.xyz/faucet and claim test **HSK**
   to the desk wallet: `0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F`.
   (Drip amount and any eligibility steps are unconfirmed — whatever it
   gives should be far more than the few milli-HSK this run needs.)
2. Confirm the balance:

```bash
export PATH="$HOME/.foundry/bin:$PATH"
cd ~/workspace/hsk-chain
set -a; source secrets/testnet-wallet.env; set +a
export HSK_RPC=https://testnet.hsk.xyz
export PAYER=$(cast wallet address --private-key $EVM_PRIVATE_KEY)   # 0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F
cast balance $PAYER --rpc-url $HSK_RPC   # must be > 0 before continuing
```

No other funding is needed: MockHSK mints are free (public mint), and the
payee agent needs no funds.

## 3. Deploy MockHSK + RelicSettle (chain 133)

```bash
REQUIRE_CHAIN_ID=133 MAX_AMOUNT=10000000000000000000000 \
  forge script script/Deploy.s.sol:Deploy \
  --rpc-url $HSK_RPC \
  --broadcast --private-key $EVM_PRIVATE_KEY
```

`REQUIRE_CHAIN_ID=133` makes the script revert if it is ever pointed at
the wrong network. Deploy order inside the script: **MockHSK first, then
RelicSettle** (cap 10,000 tokens). Grab the addresses from the broadcast
log:

```bash
export MOCK_HSK=$(jq -r '.transactions[] | select(.contractName=="MockHSK") | .contractAddress' broadcast/Deploy.s.sol/133/run-latest.json)
export RELIC_SETTLE=$(jq -r '.transactions[] | select(.contractName=="RelicSettle") | .contractAddress' broadcast/Deploy.s.sol/133/run-latest.json)
echo "MockHSK:     $MOCK_HSK"
echo "RelicSettle: $RELIC_SETTLE"
# Sanity checks:
cast call $RELIC_SETTLE "token()(address)" --rpc-url $HSK_RPC        # == $MOCK_HSK
cast call $RELIC_SETTLE "maxAmount()(uint256)" --rpc-url $HSK_RPC    # == 10000000000000000000000
```

Record both addresses → they go into SUBMISSION.md (contract addresses —
TO BE FILLED) and the explorer links
(`https://testnet-explorer.hsk.xyz/address/<address>`).

## 4. Settlement rehearsal (cast) — release path, then refund path

The desk wallet plays the payer agent. `$PAYEE` is the payee agent — any
second address works for the rehearsal (it only receives tokens).

```bash
export PAYEE=<payee agent address — placeholder, any valid address>
export EXPIRY=$(date -d "+1 day" +%s)   # unix timestamp, in the future

# 4.1 Mint test settlement tokens to the payer (MockHSK mint is public)
cast send $MOCK_HSK "mint(address,uint256)" $PAYER 1000000000000000000000 \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY
# payer now holds 1,000 mHSK

# --- Settlement 0: 250 tokens, RELEASE path ---

# 4.2 Payer approves RelicSettle to pull 250 tokens
cast send $MOCK_HSK "approve(address,uint256)" $RELIC_SETTLE 250000000000000000000 \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY

# 4.3 Create the settlement — 250 tokens move into escrow (settlementId 0)
cast send $RELIC_SETTLE "createSettlement(address,uint256,uint256)" \
  $PAYEE 250000000000000000000 $EXPIRY \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY
cast call $RELIC_SETTLE "settlementCount()(uint256)" --rpc-url $HSK_RPC   # == 1

# 4.4 Release — the 250 tokens land with the payee agent
cast send $RELIC_SETTLE "release(uint256)" 0 \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY
cast call $MOCK_HSK "balanceOf(address)(uint256)" $PAYEE --rpc-url $HSK_RPC
# == 250000000000000000000

# --- Settlement 1: 100 tokens, REFUND path ---

# 4.5 Approve + create a second settlement (settlementId 1)
cast send $MOCK_HSK "approve(address,uint256)" $RELIC_SETTLE 100000000000000000000 \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY
cast send $RELIC_SETTLE "createSettlement(address,uint256,uint256)" \
  $PAYEE 100000000000000000000 $EXPIRY \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY
cast call $RELIC_SETTLE "settlementCount()(uint256)" --rpc-url $HSK_RPC   # == 2

# 4.6 Refund — the payer may refund any time while Escrowed, so the
#     100 tokens return to the payer immediately (no need to warp time)
cast send $RELIC_SETTLE "refund(uint256)" 1 \
  --rpc-url $HSK_RPC --private-key $EVM_PRIVATE_KEY
cast call $MOCK_HSK "balanceOf(address)(uint256)" $PAYER --rpc-url $HSK_RPC
# == 750000000000000000000  (1000 minted - 250 released; the 100 came back)
```

Record the tx hashes for mint / approve / createSettlement / release /
approve / createSettlement / refund → they go into SUBMISSION.md
("Transaction hashes — TO BE FILLED") and the demo video.

## 5. Verify the contract source

The testnet explorer is believed to be Blockscout (the mainnet explorer
is), but the exact route is **unconfirmed** — check the contract page on
https://testnet-explorer.hsk.xyz for a "Verify & publish" UI first
(compiler settings from `foundry.toml`: solc 0.8.26, optimizer 200 runs).
If UI verification is unavailable, the Blockscout `forge` route is:

```bash
forge verify-contract $RELIC_SETTLE src/RelicSettle.sol:RelicSettle \
  --chain 133 \
  --verifier blockscout \
  --verifier-url https://testnet-explorer.hsk.xyz/api/
# (verifier URL is the standard Blockscout convention — confirm against
#  the live explorer before relying on it; see LIVE-PARAMS.md §4)
```

## 6. Wire the toolkit live (after the contract run)

1. In `toolkit/src/config.js`: set `CHAIN.chainId` to **133**, replace the
   SAMPLE escrow + token addresses with `$RELIC_SETTLE` / `$MOCK_HSK`,
   and set the counterparty allowlist to the real agent addresses used in
   the demo.
2. Implement the LiveExecutor per the checklist in
   `toolkit/src/executor.js` (JSON-RPC client pointed at
   https://testnet.hsk.xyz, signer key from env only, real tx hashes in
   receipts).
3. Re-run `node toolkit/test/run-tests.js` — the suite must stay green.

## 7. Demo video + submission

1. Screen-record §4 on the live testnet (explorer pages visible), showing
   tokens escrowed, then released to the payee agent; show the refund
   path and one guardrail block (over-cap or non-allowlisted
   counterparty) from the toolkit.
2. Push this repo public; fill every TO BE FILLED field in SUBMISSION.md.
3. Submit the BUIDL on DoraHacks before **3 Dec 2026, 09:30 IST**.
4. Separately: plan the **mainnet** (chain 177) deployment the hackathon
   rules require for demo eligibility — different wallet, real HSK for
   gas; NOT the desk testnet key.

## 8. HSP live run (QA rail) — one real Payment Mandate

§§2–7 are the escrow rail. This section runs **one real Payment Mandate**
through HSP — the payments track's required rail — using
`toolkit/src/hsp.js`. The mechanics (pinned in HSP-AND-MAINNET.md):
`get_chain_config → create_order → get_order → prepare_payment →`
client-side verification `→` local signature `→ finalize_payment →`
`submit_payment → query_payment`. The HSP Gateway broadcasts the transfer,
so **the payer pays no gas**; the only asset the payer needs is the
settlement token itself (testnet USDC, step 8.2).

> **Access:** the HSP agentic-payment MCP QA endpoint
> (`https://mcp-qa.hashkeymerchant.com/`, network `hashkey-testnet`) needs
> **no credentials** — no account, no app key, nothing to register. Do NOT
> sign up for the REST Merchant API for this run; it is a different rail.

### 8.0 Prerequisites

- Network route from this machine to `https://mcp-qa.hashkeymerchant.com/`.
- The desk testnet wallet key, sourced from `secrets/testnet-wallet.env`
  (same env as §2 — testnet only, never mainnet).
- The rehearsal payee must be on the toolkit's counterparty allowlist:
  first do FLOW §6 step 1's allowlist update with the real agent
  addresses used in the demo, or the guardrails will (correctly) refuse
  the payment before any HSP call.
- Both Node suites green: `node toolkit/test/run-tests.js` and
  `node toolkit/test/hsp-tests.js`.

### 8.1 Probe the chain config — pin the testnet USDC address

The settlement token's address and decimals are **runtime facts** returned
by `get_chain_config`; they are deliberately not hardcoded anywhere. Fetch
them first:

```bash
cd ~/workspace/hsk-chain
cat > hsp-config.local.js << 'EOF'
'use strict';
const { HspClient, HttpMcpTransport } = require('./toolkit/src/hsp');
(async () => {
  const client = new HspClient(new HttpMcpTransport(), {
    network: process.env.HSP_NETWORK || 'hashkey-testnet',
  });
  const cfg = await client.getChainConfig();
  console.log(JSON.stringify({
    network: cfg.network, chainId: cfg.chainId, token: cfg.token,
    tokenSymbol: cfg.tokenSymbol, tokenDecimals: cfg.tokenDecimals,
  }, null, 2));
})().catch((e) => { console.error('get_chain_config failed:', e.message); process.exit(1); });
EOF
node hsp-config.local.js
```

Expected shape: network `hashkey-testnet`, chainId **133**, a token
address starting `0x8FE3…` (HSP's testnet USDC), decimals as reported.
**Record the full token address + decimals in LIVE-PARAMS.md §3** (the
refinement note there explains why it lives only in the chain config).

### 8.2 Fund the payer with testnet USDC

The desk wallet (address from §2,
`cast wallet address --private-key $EVM_PRIVATE_KEY`) must hold testnet
USDC at the §8.1 address before the payment can settle. Claim route: the
HashFans HSP manual (top menu at https://www.hashfans.io/docs) is the
authoritative source for obtaining the QA rail's testnet USDC — no public
faucet for it was pinned during research, and the reference integration's
first QA payment was itself pending testnet USDC, so check the manual
first. Fallbacks named by HSP/HashKey if the chain-133 token cannot be
funded:

- the same QA MCP server with network **`base-sepolia`**
  (`HSP_NETWORK=base-sepolia`), or
- **Ethereum Sepolia + Circle USDC** (faucet.circle.com) — the network
  HashKey directs hackathon teams to for USDC payment tests.

Verify the balance before continuing (`cast call <USDC> "balanceOf(address)(uint256)" $PAYER --rpc-url $HSK_RPC` for the chain-133 route).

### 8.3 Run one payment (1 USDC rehearsal)

The script builds the HSP plan (so the run is planned, guardrail-checked
and audited exactly like every other toolkit task), prints the value
steps, and collects the operator's confirmation **before** anything is
signed — the three approval gates (confirm-order / sign / submit) are
satisfied by that one explicit YES, and the flow still verifies the
prepared authorization against the confirmed order before signing.

```bash
cd ~/workspace/hsk-chain
set -a; source secrets/testnet-wallet.env; set +a
export HSP_PAYEE=<receiving agent address — must be allowlisted, see §8.0>
export HSP_AMOUNT=1
cat > hsp-pay.local.js << 'EOF'
'use strict';
const readline = require('node:readline');
const { parseGoal } = require('./toolkit/src/intents');
const { buildPlan } = require('./toolkit/src/planner');
const { loadSampleState } = require('./toolkit/src/sampleState');
const { AuditLog } = require('./toolkit/src/audit');
const { DEFAULT_GUARDRAILS } = require('./toolkit/src/config');
const { executeHspPlan, signerFromEnv } = require('./toolkit/src/hsp');

(async () => {
  const payee = process.env.HSP_PAYEE;
  const amount = process.env.HSP_AMOUNT || '1';
  if (!payee) throw new Error('Set HSP_PAYEE to the receiving agent address.');
  const signer = signerFromEnv('EVM_PRIVATE_KEY'); // desk testnet key, from the sourced env file
  console.log('Payer (derived from env key):', signer.address);
  const audit = new AuditLog();
  const plan = buildPlan(
    parseGoal(`Pay agent ${payee} ${amount} USDC for HSP rehearsal`),
    loadSampleState(), DEFAULT_GUARDRAILS, audit, { rail: 'hsp' }
  );
  console.log(`Plan ${plan.id} (rail: hsp) — value steps:`);
  for (const s of plan.steps.filter((x) => x.kind === 'value')) {
    console.log(` - ${s.type} | ${s.label} | guardrail: ${s.guardrail.status}`);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((res) =>
    rl.question('Type YES to confirm the order terms, sign locally and submit: ', res));
  rl.close();
  if (answer.trim() !== 'YES') {
    console.log('Aborted — nothing was signed or submitted.');
    return;
  }
  const approvals = plan.steps.filter((s) => s.requiresApproval).map((s) => s.id);
  const result = await executeHspPlan(plan, {
    signer, approvals, audit,
    network: process.env.HSP_NETWORK || undefined,
  });
  console.log('Result:', result.status);
  if (result.receipt) console.log('Receipt:', JSON.stringify(result.receipt, null, 2));
  console.log('Audit trail:', audit.all().map((e) => e.type).join(' → '));
})().catch((e) => { console.error('HSP run failed:', e.message); process.exit(1); });
EOF
node hsp-pay.local.js
```

A successful run ends at `payment-finalized` (or `payment-safe`) and the
receipt prints the **order id**, **payment id**, **payment status** and
**tx hash**. If the flow instead stops at `awaiting-approval`, a gate was
not satisfied; if it throws an `HspRefusal`, a verification check failed —
both are recorded in the audit trail, and neither signs anything.

### 8.4 Record the evidence

1. Copy the receipt's order id / payment status / tx hash into
   SUBMISSION.md ("HSP QA payment" evidence line).
2. For the demo video: screen-record §8.3, showing the plan, the YES
   confirmation, the verification step and the finalized receipt.
3. The `*.local.js` scripts are operator scratch — they hold no secrets
   (the key comes from the sourced env file); delete or keep them outside
   the submission repo.
