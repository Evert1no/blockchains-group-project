# Architecture

How CircularPack Escrow is put together. For the reasons behind each choice, see [DECISIONS.md](DECISIONS.md). For step-by-step behaviour, see [FLOWS.md](FLOWS.md).

## The problem

Reusable pallets move between companies (supplier → retailer → warehouse → back to the supplier). In practice they get lost, damaged or kept, and nobody can prove who had them last. CircularPack Escrow records every hand-over on a blockchain and uses a token deposit so that keeping someone else's pallet costs money, and returning it gets the money back.

## System overview

```
┌──────────────────────────┐        ┌────────────────────────────────┐
│ frontend/ (Vue 3 + viem) │  RPC   │ Local Hardhat chain (31337)    │
│  - reads full state      │ ─────▶ │  MockToken (ERC-20, "CPT")     │
│  - signs as demo account │        │  CircularPackEscrow            │
│  - scans, QR, history    │        └────────────────────────────────┘
└──────────────────────────┘                     ▲
            ▲                                    │ deploy + seed
            │ deployment.json, generated/abi.ts  │
            └──────────────── blockchain/scripts ┘
```

There are three parts and no backend:

| Part | Location | Role |
|---|---|---|
| Contracts | `blockchain/contracts/` | `CircularPackEscrow` holds all business rules. `MockToken` is the ERC-20 deposit token (CPT). |
| Scripts | `blockchain/scripts/` | Deploy and seed, reset, run the demo scenario, gas report, ABI export. |
| Frontend | `frontend/` | Single-page app that reads and writes the contracts directly from the browser. |

**The contract is the single source of truth.** Every rule is enforced on-chain. The frontend only displays contract state and sends transactions. Its one piece of state of its own is the scan log, which records observations and changes nothing on the chain.

## Repository layout

```
blockchain/
  contracts/
    CircularPackEscrow.sol     main contract
    MockToken.sol              ERC-20 test token, owner-only mint
    test/                      attack helpers: HookToken, ReentrantOrganisation
  scripts/
    seed.ts  reset.ts  demo.ts  preview.ts  gas.ts  export-abi.ts
    lib/  setup.ts (deploy + seed)  scenario.ts (5-step demo)  files.ts  seeding.ts
  test/                        Hardhat (TS) tests + Solidity fuzz test
frontend/
  public/deployment.json       written by the seed script
  src/
    generated/abi.ts           written by the seed / abi script
    services/                  chain access + pure logic (no Vue)
    composables/               Vue state: session, tx queue, actions, nav, reset
    views/  components/        screens
  e2e/                         full scenario through the frontend's code
presentation/                  recorded run: screenshots + video
docs/                          this documentation
```

## Contract data model

```
Organisation  { registered, name }                        by address
Pallet        { id, packagingType, owner, custodian,      by palletId
                status, depositor, depositAmount }
Transfer      { id, palletId, sender, receiver,           by transferId (1, 2, ...)
                shipmentId, status, createdAt }
Dispute       { id, palletId, transferId, reporter,       by disputeId (1, 2, ...)
                reason, evidenceHash, status, outcome, amountToOwner }

activeTransferOf[palletId]     -> the pending or disputed transfer, or 0
disputeOfTransfer[transferId]  -> the latest dispute, or 0
lockedBy[org], totalLocked     -> deposit running totals
```

A pallet has an **owner** (fixed) and a **custodian** (whoever has it now). A pallet with a custodian other than its owner has exactly one deposit locked, paid by that custodian. See [CONTRACT.md](CONTRACT.md) for the full interface.

## Frontend structure

```
views/ components/      presentation only
      │
composables/            Vue reactive state
  useSession            connection, polling every 2 s, current account
  useTx                 confirm dialog, sequential steps, activity log
  useActions            builds transaction plans (dispatch, accept, dispute, ...)
  useScans, useReset, useNav
      │
services/               plain TypeScript
  chain, deployment     clients, demo accounts, connection checks
  chainData             loads the whole contract state in one batch
  tx, errors            simulate → send → receipt, revert decoding
  selectors, board,     pure functions: ChainData → what a screen shows
  changes, disputes,
  scans, cheats, history
```

Screens: **Overview** (board with three columns), **Dashboard** (the acting account's own numbers), **Pallet Inventory** (all pallets, QR codes, history), **Transfers** (dispatch, incoming shipments, accept and cancel), **Exceptions** (scans, disputes, resolution), **Break the rules**. See [FRONTEND.md](FRONTEND.md).

## Build-time and run-time links

| Link | Produced by | Consumed by |
|---|---|---|
| `frontend/src/generated/abi.ts` | `npm run seed` / `npm run abi` | Typed contract calls in the frontend |
| `frontend/public/deployment.json` | `npm run seed` / `npm run reset` | Frontend connection (addresses, seed block, snapshot) |
| JSON-RPC `http://127.0.0.1:8545` | `npm run node` | Scripts and frontend |

## Technology

| Area | Choice |
|---|---|
| Contracts | Solidity 0.8.x, OpenZeppelin 5 (`AccessControl`, `ReentrancyGuard`, `SafeERC20`, `ERC20`) |
| Tooling | Hardhat 3 with viem, Node test runner, Solidity tests for fuzzing |
| Frontend | Vue 3, TypeScript, Vite, viem, `qrcode` / `qr-scanner` |
| Tests | Hardhat tests, Solidity fuzz, Vitest (unit and e2e) |
