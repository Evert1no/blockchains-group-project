# Flows

How the main operations work, step by step. A = Supplier A (owner of pallets 1–10), B = Retailer B, C = Warehouse C. Deposit = 10 CPT per pallet.

## Pallet lifecycle

```mermaid
stateDiagram-v2
    [*] --> AtOwner: registerPallet
    AtOwner --> InTransfer: createTransfer
    Held --> InTransfer: createTransfer
    InTransfer --> Held: accept by non-owner
    InTransfer --> AtOwner: accept by owner
    InTransfer --> Back: cancelTransfer
    InTransfer --> Disputed: openDispute
    Disputed --> Back: ReturnToSender
    Disputed --> InTransfer: Reopen
    Disputed --> Retired: ForfeitToOwner
    state "AtOwner or Held (back to sender)" as Back
```

Transfer statuses: `Pending → Accepted | Cancelled | Disputed`. A `Disputed` transfer becomes `Pending` (Reopen) or `Cancelled` (ReturnToSender, ForfeitToOwner).

## Dispatching a shipment

```mermaid
sequenceDiagram
    actor B as Retailer B (custodian)
    participant E as Escrow
    loop each pallet in the shipment
        B->>E: createTransfer(pallet, C, "S2")
        E->>E: check B is custodian, pallet AtOwner/Held,<br/>C registered and not B
        E-->>B: TransferCreated(transferId)
        Note over E: pallet → InTransfer<br/>activeTransferOf[pallet] = transferId
    end
```

No tokens move. One transaction per pallet. The frontend runs them one after another under a single confirmation.

## Accepting a shipment

```mermaid
sequenceDiagram
    actor C as Warehouse C (receiver)
    participant T as MockToken
    participant E as Escrow
    actor B as Retailer B (previous holder)
    opt allowance too low
        C->>T: approve(escrow, 10 × n)
    end
    C->>E: acceptTransfers([t1..tn])
    loop each transfer (all or nothing)
        E->>E: check C is receiver, transfer Pending
        E->>E: effects: release B's deposit record,<br/>record C's deposit, custodian = C,<br/>pallet Held, transfer Accepted
        E->>T: transferFrom(C → escrow, 10)
        E->>T: transfer(escrow → B, 10)
    end
    E-->>C: TransferAccepted × n
```

Variations:
- **Receiver is the owner** (step 5, C → A): no deposit is taken, the pallet becomes `AtOwner`, and only the refund to C is paid.
- **Previous holder is the owner** (step 1, A → B): there is nothing to refund, and only B's deposit is taken.
- **A wrong receiver tries to accept**: the call reverts with `NotReceiver`.

## Cancelling

The sender calls `cancelTransfer(id)` while the transfer is `Pending`. The transfer becomes `Cancelled`, and the pallet goes back to `AtOwner` or `Held` with the same custodian and deposit. No tokens move. Once a transfer is disputed, it can no longer be cancelled.

## Dispute and resolution

```mermaid
sequenceDiagram
    actor C as Warehouse C (receiver)
    participant E as Escrow
    actor R as Dispute Resolver
    actor A as Supplier A (owner)
    actor B as Retailer B (depositor)
    C->>E: openDispute(t7, Damaged, keccak256(photo))
    Note over E: transfer Disputed, pallet Disputed<br/>cancel / accept now revert
    R->>E: resolveDispute(d1, outcome, amount)
    alt ReturnToSender
        Note over E: transfer Cancelled, pallet back with B
    else Reopen
        Note over E: transfer Pending again, C may accept or dispute
    else ForfeitToOwner(amount ≤ 10)
        Note over E: pallet Retired, custodian = A, deposit released
        E->>A: transfer(amount)
        E->>B: transfer(10 − amount)
    end
```

The deposit at risk belongs to the **sender** (B): B still has custody, because C never accepted. In the demo, `ForfeitToOwner(10)` pays all of B's deposit to A.

## Demo scenario

The script `npm run demo` and the e2e test run these steps and compare every balance and holding with a fixed table.

| After | A wallet | B wallet / locked | C wallet / locked | In contract | A holds | B holds | C holds |
|---|---|---|---|---|---|---|---|
| Initial | 100 | 200 / 0 | 200 / 0 | 0 | 1–10 | – | – |
| 1. A → B (1–10) | 100 | 100 / 100 | 200 / 0 | 100 | – | 1–10 | – |
| 2. B → C (1–5) | 100 | 150 / 50 | 150 / 50 | 100 | – | 6–10 | 1–5 |
| 3. B → C (6–8): accept 6, dispute 7 and 8 | 100 | 160 / 40 | 140 / 60 | 100 | – | 7–10 | 1–6 |
| 4. Forfeit 7, reopen and accept 8 | 110 | 170 / 20 | 130 / 70 | 90 | 7 (retired) | 9–10 | 1–6, 8 |
| 5. C → A (1–6, 8) | 110 | 170 / 20 | 200 / 0 | 20 | 1–8 | 9–10 | – |

Step 1 also has C try to accept pallet 1, which is rejected. Step 3 has B try to cancel, C try to accept a disputed transfer, and B try to resolve its own dispute, all rejected.

## Frontend: one user action

```mermaid
sequenceDiagram
    actor U as User
    participant V as View
    participant A as useActions
    participant X as useTx
    participant S as services/tx
    participant N as Hardhat node
    U->>V: click "Confirm receipt"
    V->>A: confirmReceipt(transferIds)
    A->>X: request(plan: details + steps)
    X-->>U: confirm dialog (who signs, deposit, refunds)
    U->>X: confirm
    X->>X: refresh(): snapshot "before"
    loop each step (approve?, accept)
        X->>S: send()
        S->>N: simulateContract
        alt reverts
            S-->>X: decoded custom error, stop
        else ok
            S->>N: writeContract, wait for receipt
        end
    end
    X->>X: refresh(): snapshot "after"
    X-->>V: banner = describeChanges(before, after)
```

## Frontend: connecting

```
start ─▶ chain reachable? ─no─▶ "no node"           ┐
          │yes                                       │
          ▼                                          │
       chain ID 31337? ─no─▶ "wrong chain"           │ retried
          │yes                                       │ on every
          ▼                                          │ poll (2 s)
       deployment.json valid? ─no─▶ "not seeded"     │
          │yes                                       │
          ▼                                          │
       block hash at seededAtBlock matches           │
       and escrow has code? ─no─▶ "stale"            ┘
          │yes
          ▼
        ready: load ChainData every 2 s
```

## Reset

```
Page "Reset demo"                             npm run reset
─────────────────                             ─────────────
pick newest snapshot id                       check chain ID 31337
  (deployment.json or localStorage)           deploy new MockToken + Escrow
evm_revert(id)                                seed: orgs, resolver, tokens, pallets
  └─ fails? ─▶ "run npm run reset"            take evm_snapshot
evm_snapshot → store new id                   write deployment.json + abi.ts
  (a snapshot can only be used once)          check the initial state
                                              page detects new file, reconnects
```

## Scanning a pallet

1. The camera or the text field gives `circularpack:pallet:7`, or just `7`.
2. `parsePalletQr` validates it as a positive uint256.
3. `classifyScan` compares it with contract state for the scanning account, and returns `expected`, `wrong-destination`, `disputed`, `outgoing`, `own`, `not-in-transit`, `retired`, `unknown-pallet` or `invalid-code`.
4. The result is stored in `localStorage` and shown. No transaction is sent. The user then accepts or opens a dispute as a separate action.
