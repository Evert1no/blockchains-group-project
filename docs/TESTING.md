# Testing

How the project is tested, and how to run each layer.

| Layer | Where | Run | Needs a node |
|---|---|---|---|
| Contract unit tests | `blockchain/test/Core.ts`, `Disputes.ts` | `npm test` in `blockchain/` | no (in-process) |
| Reentrancy | `blockchain/test/Reentrancy.ts` | same | no |
| Fuzz and invariants | `blockchain/test/EscrowFuzz.t.sol` | same | no |
| Scenario | `blockchain/test/Demo.ts` | same | no |
| Coverage | all contract tests | `npm run coverage` | no |
| Gas report | `blockchain/scripts/gas.ts` | `npm run gas` | no |
| Live scenario | `blockchain/scripts/demo.ts` | `npm run demo` | yes, freshly seeded |
| Frontend unit tests | `frontend/src/**/*.test.ts` | `npm test` in `frontend/` | no |
| End-to-end | `frontend/e2e/demo.e2e.test.ts` | `npm run e2e` | yes, freshly seeded |

## What each layer proves

**Contract unit tests.** Every function's success path, every custom error, every status transition, and the exact token movements and events.

**Reentrancy.** `HookToken` is an ERC-20 that calls back into the receiver on transfer. `ReentrantOrganisation` is a registered organisation that tries to re-enter `acceptTransfer(s)` and `resolveDispute` from that callback. The tests check that the guard blocks it, both when the attacker swallows the revert and when it propagates it, and that the state stays consistent.

**Fuzz and invariants.** Random sequences of actions by random actors: three organisations, the resolver and an outsider. After **every** step the test checks the invariants listed in [CONTRACT.md](CONTRACT.md#invariants). A coverage test makes sure the random runs reach every branch: every outcome, cancels, rejections and retirements. A separate fuzz test checks that `ForfeitToOwner` pays exactly the chosen amount, and rejects amounts above the deposit.

**Scenario.** The five demo steps from [FLOWS.md](FLOWS.md#demo-scenario), compared after each step with the expected balances and holdings table, including the rejected attempts.

**Frontend unit tests.** Pure services run with fixture `ChainData` (`src/testing/fixture.ts`): selectors, board, change descriptions, scan classification, disputes, history, cheats and view helpers. No chain and no browser.

**End-to-end.** Runs the whole scenario through the frontend's own composables and services (`useActions`, `useScans`, `connect`, …) against a real local node. This proves that the UI code sends the right transactions, not just that the contract works.

## Before a demo

```sh
# blockchain/
npm test
npm run node          # separate terminal
npm run seed
npm run demo          # checks the live run, then:
npm run reset
# frontend/
npm test
npm run e2e
```

Both `npm run demo` and `npm run e2e` change the chain, so run `npm run reset` (or press **Reset demo**) after them.
