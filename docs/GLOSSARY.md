# Glossary

| Term | Meaning |
|---|---|
| **Organisation** | A company registered by the admin: Supplier A, Retailer B, Warehouse C. Only organisations hold pallets. |
| **Owner** | The organisation that registered a pallet. Never changes. |
| **Custodian** | The organisation that holds the pallet now. |
| **Deposit** | 10 CPT locked in the escrow by a custodian that is not the owner. One per pallet away from home. |
| **Depositor** | Whoever paid the current deposit on a pallet. Always the custodian. |
| **Locked** | The sum of an organisation's deposits held by the escrow (`lockedBy`). |
| **Transfer** | A proposed hand-over of one pallet from sender to receiver. Pending until accepted, cancelled or disputed. |
| **Shipment** | A group of transfers with the same `shipmentId` label (such as `S1`). It has no meaning for the rules. |
| **Accept** | The receiver confirms arrival. Custody and deposits change. |
| **Dispute** | The receiver reports a pending pallet as `Missing` or `Damaged` instead of accepting it. |
| **Resolver** | The account with `RESOLVER_ROLE` that settles disputes. |
| **Outcome** | The resolver's decision: `ReturnToSender`, `Reopen` or `ForfeitToOwner`. |
| **Forfeit** | Write a pallet off. Part or all of the deposit goes to the owner, and the pallet becomes `Retired`. |
| **Evidence hash** | keccak256 of an evidence file, stored with a dispute. The file stays off-chain. |
| **Scan** | An off-chain record that an organisation saw a pallet (QR `circularpack:pallet:<id>`). |
| **CPT** | CircularPack Test Token, the ERC-20 used for deposits (`MockToken`). |
| **Seed** | Deploy the contracts and create the initial state (organisations, resolver, tokens, pallets 1–10). |
| **Snapshot / reset** | Hardhat's `evm_snapshot` / `evm_revert`, used to return the chain to the seeded state. |
