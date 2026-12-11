# Frontend

`frontend/`: Vue 3 + TypeScript + Vite + viem. No backend: the browser talks to the local Hardhat node over JSON-RPC.

## Screens

| Tab | Hash | For | Shows |
|---|---|---|---|
| Overview | `#overview` | audience | A, B and C side by side: wallet, locked deposit, pallets as tiles. A pallet stays in its sender's column until accepted. Recently moved pallets are highlighted. |
| Dashboard | `#dashboard` | acting account | Its balances and pallets, pending incoming and outgoing transfers, escrow contract totals |
| Pallet Inventory | `#inventory` | everyone | All pallets with status, owner, custodian and deposit, a QR code per pallet, and a **History** button that rebuilds the custody trail from events |
| Transfers | `#transfers` | organisations | Create a shipment, incoming shipments (scan, accept, accept all), outgoing (cancel) |
| Exceptions | `#exceptions` | organisations, resolver | Scan log, open a dispute with an optional evidence file, the resolver's view with the three outcomes and their effects |
| Break the rules | `#rules` | audience | Forbidden actions for the acting account, sent straight to the contract to show its refusal |

Shared on every screen: the account switcher, the connection banner, the "what changed" banner, the activity log and **Reset demo**.

A URL can set the account and screen, for example `/?account=3#transfers` (accounts 0–4: Admin, A, B, C, Resolver). The chosen account is remembered in `localStorage`.

## State

All shared state is module-level in the composables, so every component sees the same instance.

| Composable | Holds |
|---|---|
| `useSession` | connection status, `deployment`, latest `ChainData`, current account, `nameOf(address)`; polls every 2 s |
| `useTx` | the confirm dialog (plan, step states, error), the activity log, the last confirmed change |
| `useActions` | builds plans: dispatch, confirm receipt, cancel, open dispute, resolve dispute. It adds an `approve` step only when the allowance is too low |
| `useScans` | the scan log in `localStorage`, per deployment |
| `useReset` | reset button state |
| `useNav` | current tab, kept in sync with `location.hash` |

## Services

| File | Purpose |
|---|---|
| `chain.ts` | public client, demo accounts from the test mnemonic, the localhost and chain-ID guards, `walletFor(index)` |
| `deployment.ts` | parses `deployment.json`, `connect()` with the stale checks |
| `chainData.ts` | `loadChainData()`: the whole state at one block in one batch |
| `tx.ts` | `escrowWrite` / `tokenWrite` (simulate → send → receipt), `callDirectly` (for Break the rules) |
| `errors.ts` | decodes custom errors into readable messages |
| `selectors.ts` | held, sendable, incoming and pending lists, receipt checks (deposit needed, approval needed) |
| `board.ts` | Overview columns and tiles |
| `changes.ts` | `describeChanges(before, after)` for the banner |
| `disputes.ts` | dispute views, outcome effects, evidence hashing and matching |
| `scans.ts`, `qr.ts` | QR format and scan classification |
| `cheats.ts` | the list of forbidden attempts for the acting account |
| `history.ts` | pallet history from contract events |
| `reset.ts` | snapshot revert and renewal |
| `format.ts` | token amounts, shipment labels (`bytes32` ↔ text) |

## Conventions

- Services never import Vue. Composables never contain business rules. They call services.
- Logic is written as pure functions over a `ChainData` snapshot, and each has tests next to it (`*.test.ts`).
- Contract calls are typed from `generated/abi.ts`. Do not edit it by hand: run `npm run abi` in `blockchain/` after changing a contract.
- User-facing text names companies ("Retailer B"), not addresses.
