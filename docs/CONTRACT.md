# Contract reference

`blockchain/contracts/CircularPackEscrow.sol`: the interface at a glance. The NatSpec comments in the source have the details.

## Constants

| Name | Value |
|---|---|
| `DEPOSIT_AMOUNT` | `10 × 10^18` (10 CPT) |
| `PACKAGING_TYPE` | `"EPAL 1 Euro pallet (1200 x 800 mm)"` |
| `RESOLVER_ROLE` | `keccak256("RESOLVER_ROLE")` |
| `token` | the ERC-20 used for deposits, set in the constructor, immutable |

## Roles

| Role | Who | Can |
|---|---|---|
| `DEFAULT_ADMIN_ROLE` | deployer | `registerOrganisation`, `grantRole` / `revokeRole` |
| registered organisation | added by admin | `registerPallet`, `createTransfer`, `acceptTransfer(s)`, `cancelTransfer`, `openDispute`, and can be a receiver |
| `RESOLVER_ROLE` | granted by admin | `resolveDispute` |

## Write functions

| Function | Caller | Requires | Effect | Tokens |
|---|---|---|---|---|
| `registerOrganisation(org, name)` | admin | `org` non-zero, not yet registered | adds an organisation | – |
| `registerPallet(id)` | organisation | `id ≠ 0`, unused | caller becomes owner and custodian, status `AtOwner` | – |
| `createTransfer(id, to, shipmentId)` | custodian | pallet `AtOwner`/`Held`, `to` registered and not the caller, `shipmentId ≠ 0` | new `Pending` transfer, pallet `InTransfer` | – |
| `acceptTransfer(tid)` | receiver | transfer `Pending` | custody → caller, pallet `Held` (or `AtOwner` if the caller is the owner) | pulls 10 from the caller unless they are the owner; refunds the previous depositor |
| `acceptTransfers(tids[])` | receiver | non-empty, each as above | all or nothing | as above, per pallet |
| `cancelTransfer(tid)` | sender | transfer `Pending` | `Cancelled`, pallet back to `AtOwner`/`Held` | – |
| `openDispute(tid, reason, evidenceHash)` | receiver | transfer `Pending` | new `Open` dispute, transfer and pallet `Disputed` | – |
| `resolveDispute(did, outcome, amount)` | resolver | dispute `Open`; `amount = 0` unless `ForfeitToOwner`; `amount ≤ deposit` | see [FLOWS.md](FLOWS.md#dispute-and-resolution) | Forfeit only: `amount` to owner, the rest to depositor |

## Views

`getPallet(id)`, `getTransfer(id)`, `getDispute(id)` revert with `…NotFound` for unknown IDs. `getPalletIds()` and `getOrganisations()` list everything in registration order. Also: `isOrganisation(addr)`, `transferCount`, `disputeCount`, `activeTransferOf(palletId)`, `disputeOfTransfer(transferId)`, `lockedBy(org)`, `totalLocked`, `hasRole(role, addr)`.

## Enums

| Enum | Values |
|---|---|
| `PalletStatus` | `AtOwner`, `Held`, `InTransfer`, `Disputed`, `Retired` |
| `TransferStatus` | `Pending`, `Accepted`, `Cancelled`, `Disputed` |
| `DisputeReason` | `Missing`, `Damaged` |
| `DisputeStatus` | `Open`, `Resolved` |
| `Outcome` | `ReturnToSender`, `Reopen`, `ForfeitToOwner` |

## Events

| Event | Emitted by |
|---|---|
| `OrganisationRegistered(org, name)` | `registerOrganisation` |
| `PalletRegistered(palletId, owner)` | `registerPallet` |
| `TransferCreated(transferId, palletId, sender, receiver, shipmentId)` | `createTransfer` |
| `TransferAccepted(transferId, palletId, receiver, depositTaken, refundedTo, refundPaid)` | `acceptTransfer(s)` |
| `TransferCancelled(transferId, palletId, sender)` | `cancelTransfer` |
| `DisputeOpened(disputeId, transferId, palletId, reporter, reason, evidenceHash)` | `openDispute` |
| `DisputeResolved(disputeId, transferId, palletId, outcome, amountToOwner, amountRefunded)` | `resolveDispute` |

The frontend's pallet history (`services/history.ts`) is built from these events.

## Errors

| Group | Errors |
|---|---|
| Organisations | `ZeroAddress`, `OrganisationAlreadyRegistered`, `NotRegisteredOrganisation` |
| Pallets | `InvalidPalletId`, `PalletAlreadyRegistered`, `PalletNotFound`, `NotCustodian`, `PalletNotTransferable` |
| Transfers | `InvalidReceiver`, `InvalidShipmentId`, `TransferNotFound`, `NotReceiver`, `NotSender`, `TransferNotPending`, `EmptyBatch` |
| Disputes | `DisputeNotFound`, `DisputeNotOpen`, `UnexpectedAmount`, `AmountExceedsDeposit` |
| Inherited | `AccessControlUnauthorizedAccount` (wrong role), `ReentrancyGuardReentrantCall`, `SafeERC20FailedOperation`, ERC-20 balance and allowance errors from the token |

## Invariants

These must hold after every transaction. The fuzz test checks them after every random step:

- token balance of the escrow = `totalLocked` = Σ `lockedBy` = Σ pallet `depositAmount`
- tokens are never created or lost: wallets + locked = total supply
- a pallet's `owner` never changes
- custodian = owner ⇔ no deposit; custodian ≠ owner ⇒ deposit = 10 and depositor = custodian
- `InTransfer` / `Disputed` ⇔ `activeTransferOf` is set, and its sender is the custodian
- the resolver and outsiders never hold deposits or receive tokens

## MockToken

ERC-20 "CircularPack Test Token" (CPT), 18 decimals. `mint(to, amount)` is restricted to the deployer. Seeding mints A 100, B 200 and C 200.
