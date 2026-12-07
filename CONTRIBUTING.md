# Contributing to RelicAgent

Thanks for looking. RelicAgent is a small project with two strong opinions;
contributions that respect them are welcome.

## The two house rules

1. **Zero dependencies.** The Node toolkit runs on the standard library
   alone, and the Solidity contract is dependency-free. A pull request that
   adds a runtime dependency needs a very good reason in its description.
2. **Guardrails are terminal.** A step blocked by a guardrail (counterparty
   allowlist, contract allowlist, spend cap) must stay blocked — human
   approval never overrides a block. Changes that soften this are out of
   scope by design.

## Getting set up

Requirements: Node.js ≥ 18 and Foundry.

```sh
git clone https://github.com/nftboy07/relicagent-hsk.git
cd relicagent-hsk
npm test
```

`npm test` runs the toolkit suites (`toolkit/test/`) and the Foundry
contract tests (`test/`).

## Making a change

- Keep changes focused; one concern per pull request.
- Add or update tests for behaviour you change — the escrow's refund rule
  and the guardrail blocks in particular must stay covered.
- Live-network parameters are never guessed. If your change needs one, add
  it to LIVE-PARAMS.md as a `TODO(live)` entry instead of inventing a value.
- Anything that would move real funds belongs behind the live-executor
  boundary, which stays a refusing stub until the going-live checklist in
  LIVE-PARAMS.md is complete.

## Reporting issues

Open an issue with what you ran, what you expected, and what happened. For
anything security-sensitive in the escrow or the signing path, please say so
in the issue title so it gets looked at first.
