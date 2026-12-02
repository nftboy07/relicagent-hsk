# DEMO-SCRIPT.md — RelicAgent demo video shot list

**Target runtime: ≤ 3:00** (plan for ~2:50). Record on HashKey Chain
**testnet (chain 133)** only. Never show `secrets/`, any env file, or a
private key on screen — the payer key stays in the sourced env file
(FLOW.md §2). All values below are from the real live run of 2 Dec 2026
(see SUBMISSION.md → "Links & evidence").

## Shot list

| # | Time | Shot | What to show / say |
|---|---|---|---|
| 1 | 0:00–0:20 | **Title + repo tour** | Title card: "RelicAgent — guardrailed agent-to-agent settlements on HashKey Chain". Quick scroll of the repo layout: `src/RelicSettle.sol`, `toolkit/src/`, tests. One line: two rails — escrow contract + HSP Payment Mandates. |
| 2 | 0:20–0:50 | **Test suites pass** | Terminal: `npm test`. Show the three green results in turn — Foundry **20 passed** (contract lifecycle + every guardrail), Node escrow rail **24 passed**, Node HSP rail **23 passed** (mock MCP transport, incl. refusal tests). Caption: "67 tests, fully offline." |
| 3 | 0:50–1:15 | **Deployed contracts (explorer)** | Testnet explorer pages for **RelicSettle** `0x6C10de1271ec3fF15770c4B107075b9F29b81A79` and **MockHSK** `0xe7091E3AAcC06e0a65a4ed8E15C7A752ae1f2d21` (chain 133). Cut to terminal: `cast call` showing `token()` = MockHSK address and `maxAmount()` = 10,000 tokens — "the cap is set on-chain, at deployment." |
| 4 | 1:15–1:55 | **Release path — settlement 0** | Explorer: createSettlement tx `0xee6bf048f60cb167fc382b5bc1f93435e9c70b871725f0679aa9ef5364314b29` (250 MockHSK escrowed), then release tx `0x8789b83f3229d5c9c694df64ea19ad5bc4bc7943f40fdeb7dd80d3e0a4f70972`. Terminal: payee `balanceOf` = **250 MockHSK**. Narration: payer approved, escrowed, released on delivery — the full amount lands with the payee agent. |
| 5 | 1:55–2:25 | **Refund path — settlement 1** | Explorer: createSettlement tx `0xb7624603ee1401074d61910d28da2be4061cdf91570a03990d49012bf877f178` (100 MockHSK escrowed), then refund tx `0x1a1a99bb12bea4e1f13903a1431a16e5aabd9d74ccfcbcf155edcaf44aada9cf`. Terminal: payer `balanceOf` = **750 MockHSK** (1,000 minted − 250 released; the 100 came back). Narration: one clean refund rule — payer any time while escrowed, anyone after expiry. |
| 6 | 2:25–2:50 | **Guardrail block (toolkit)** | Terminal, toolkit demo: build a plan paying an agent that is **not** on the counterparty allowlist (or a plan over the $1,000 per-task cap). Show the step marked **BLOCKED**, show that an approval attempt does **not** unblock it, and show the block recorded in the append-only audit log. Narration: "Blocks are terminal — human approval can release a step, never override a guardrail." |
| 7 | 2:50–3:00 | **HSP rail — CONDITIONAL, see below** + close | If the HSP probe has landed: show the QA payment receipt — order id, payment status, tx hash — over the six-step mandate flow (`create_order → confirm → prepare → verify → sign locally → Gateway executes`). If still pending: show `toolkit/test/hsp-tests.js` passing and the mandate flow diagram from README.md, captioned "HSP QA payment: probe in progress". Close on the evidence card: both contract addresses + repo URL. |

## Values appendix (copy-paste for filming)

- Chain: HashKey Chain testnet, chain ID **133**, RPC https://testnet.hsk.xyz
- RelicSettle: `0x6C10de1271ec3fF15770c4B107075b9F29b81A79`
- MockHSK: `0xe7091E3AAcC06e0a65a4ed8E15C7A752ae1f2d21`
- Payer agent: `0x99865654f47C238EE1411aa96c9c3CF3eeE7ba3F`
- Payee agent: `0x0a036D003E7595eF535a4C72A696d85C797950B8`
- mint 1,000: `0x1419c81e88100bb649610d9e06cb25bd2f84f5aed63a80e0415f6368025a02c1` (block 36503341)
- approve 250: `0xfd92c29ab585bc87e7d5906f22a040d411879ed97e955db0b39b4d8be8a9ae37` (block 36503346)
- createSettlement 0: `0xee6bf048f60cb167fc382b5bc1f93435e9c70b871725f0679aa9ef5364314b29` (block 36503350)
- release 0: `0x8789b83f3229d5c9c694df64ea19ad5bc4bc7943f40fdeb7dd80d3e0a4f70972` (block 36503357)
- approve 100: `0x4ac7ccaf1b587e94d37ef451f2b8b582a23327133146cef9528e038f41d14cdd` (block 36503363)
- createSettlement 1: `0xb7624603ee1401074d61910d28da2be4061cdf91570a03990d49012bf877f178` (block 36503368)
- refund 1: `0x1a1a99bb12bea4e1f13903a1431a16e5aabd9d74ccfcbcf155edcaf44aada9cf` (block 36503376)
- Final balances: payee **250 MockHSK**, payer **750 MockHSK**

## Filming notes

- Explorer base: https://testnet-explorer.hsk.xyz (address pages:
  `/address/<address>`, tx pages: `/tx/<hash>`).
- Pre-open every explorer tab before recording; testnet pages can load
  slowly.
- The guardrail shot (#6) runs entirely on sample state — receipts are
  SIMULATED-labelled by design; keep that label visible, it is part of
  the honesty story.
- Do not claim a mainnet deployment in the video; if asked, the line is:
  "Mainnet deployment is pending the organizer-facing decision."
