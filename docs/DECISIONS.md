# Design decisions

The main choices in CircularPack Escrow. Each entry gives what was decided, why, and what it costs.

---

## D1. Separate owner and custodian

**Decision.** Each pallet records an `owner`, who registered it and never changes, and a `custodian`, who holds it now.

**Why.** The business question is "where is my pallet and who is responsible for it?" Keeping ownership fixed means the owner always keeps its claim. Custody can move freely along the supply chain.

**Trade-off.** A pallet cannot be sold or handed to a new owner. That was not needed for the scenario.

---

## D2. A deposit that travels with the pallet

**Decision.** Any non-owner who accepts a pallet locks a fixed 10 CPT in the contract. In the same transaction, the previous holder's deposit is refunded. The owner never pays a deposit for its own pallets.

**Why.**
- It gives a direct economic incentive: pass the pallet on or return it, and you get your money back.
- Each pallet away from home is backed by exactly one deposit, from whoever holds it now. If it is lost, the contract already holds compensation for the owner.
- The refund happens in the same transaction as the hand-over, so it never depends on anyone remembering to pay.

**Trade-off.** Receivers must hold tokens and `approve` the escrow first, which adds one step (see [FLOWS.md](FLOWS.md#accepting-a-shipment)). The amount is a constant, not tied to the real pallet value.

---

## D3. Two-step transfer: the sender proposes, the receiver accepts

**Decision.** `createTransfer` only marks the pallet as `InTransfer`. Custody and deposits change only on `acceptTransfer` by the named receiver. The sender may `cancelTransfer` while it is pending.

**Why.** Custody should follow physical arrival. A one-step "send" would let a sender push a pallet, and the obligation to pay its deposit, onto a company that never received it. Requiring the receiver's signature makes each custody change a mutual confirmation.

**Trade-off.** Two transactions per hand-over, and a pallet can sit in `InTransfer` if the receiver never acts. The sender can always cancel.

---

## D4. Atomic batch acceptance, but separate transfers per pallet

**Decision.** Each pallet has its own transfer record. A receiver can accept many in one call with `acceptTransfers`, which succeeds for all or reverts for all.

**Why.** Per-pallet transfers let a receiver accept most of a shipment and dispute the one damaged pallet (scenario step 3). Making the batch atomic means a shipment is never half-accepted by accident.

**Trade-off.** Dispatching N pallets takes N `createTransfer` transactions. The frontend groups them under one confirmation, but they are not atomic.

---

## D5. Disputes freeze the transfer and go to a trusted resolver

**Decision.** Only the receiver of a pending transfer can open a dispute (`Missing` or `Damaged`). The pallet is frozen until an account with `RESOLVER_ROLE` picks `ReturnToSender`, `Reopen` or `ForfeitToOwner(amount ≤ deposit)`.

**Why.**
- Freezing stops both parties from acting one-sidedly while there is a disagreement. The sender cannot cancel, and the receiver cannot accept.
- Damage and loss happen in the physical world, and a contract cannot verify them. A named, accountable third party is the realistic model.
- The three outcomes cover the real cases: wrongly reported, found after all, and lost or destroyed. Forfeit caps compensation at the locked deposit, so the resolver cannot take more than the depositor put up.

**Trade-off.** The resolver must be trusted. See [LIMITATIONS.md](LIMITATIONS.md).

---

## D6. Evidence as a hash, not a file

**Decision.** `openDispute` stores a `bytes32` `evidenceHash` (keccak256 of the file), or zero if there is none.

**Why.** Photos and documents are too large and too sensitive for a public ledger. The hash commits the reporter to a specific file: anyone holding the file can later prove it is the one submitted. The frontend hashes the file in the browser and can check a file against the recorded hash.

**Trade-off.** Someone has to store the file off-chain. The demo does not do that.

---

## D7. Only registered organisations take part

**Decision.** The admin registers organisations. Only they can register pallets or receive transfers.

**Why.** It is a closed business network: sending a pallet to an arbitrary address makes no sense and would let deposits end up with unknown parties.

**Trade-off.** Onboarding is centralised in the admin.

---

## D8. Security patterns in the contract

**Decision.**
- Checks-effects-interactions in every function that moves tokens.
- `nonReentrant` on `acceptTransfer(s)` and `resolveDispute`, the only functions that call the token.
- `SafeERC20` for token calls.
- Custom errors with arguments, for example `NotReceiver(transferId, caller)`.
- No upgradeability, and no admin function that can move deposits.

**Why.** Deposits are other people's money. The admin should not be able to take them, and no token callback should be able to re-enter halfway through a state change. Custom errors are cheaper than strings, and the frontend can decode them into exact messages.

**Trade-off.** A bug fix requires redeploying, which is acceptable for a course project.

---

## D9. Everything readable without an indexer

**Decision.** IDs are enumerable (`getPalletIds()`, `transferCount`, `disputeCount`, starting at 1, with 0 meaning "none"), and there are view functions for every record. Every state change also emits an event.

**Why.** The frontend can rebuild the full state from plain view calls, so there is no extra infrastructure to run. Events are still there for per-pallet history.

**Trade-off.** Reading everything does not scale to thousands of records.

---

## D10. No wallet extension: the frontend signs with the Hardhat test accounts

**Decision.** The frontend derives the five accounts from the public Hardhat test mnemonic and signs directly. It refuses to start unless the RPC URL is localhost, and refuses to sign until the chain ID is 31337.

**Why.** The app is a demonstration on a projector, with one person playing five companies. Switching accounts instantly, without wallet pop-ups, makes the scenario watchable. The guards ensure these well-known keys cannot be used outside a local chain.

**Trade-off.** It is not usable on a real network as is. A wallet connector would replace `walletFor()`.

---

## D11. Poll the full state instead of subscribing to events

**Decision.** Every 2 seconds the app reloads the whole state in one batched JSON-RPC request, all at the same block number.

**Why.** The data set is small, and a consistent snapshot is easier to reason about than state patched together from events. It also recovers by itself from node restarts and resets.

**Trade-off.** Up to 2 seconds of lag, and the approach does not scale (see D9).

---

## D12. Simulate every transaction before sending it

**Decision.** `services/tx.ts` runs `simulateContract` before `writeContract`.

**Why.** A rule violation is shown with the contract's own decoded error, and nothing is mined. The same mechanism powers **Break the rules**, which calls the contract directly, bypassing the UI's checks, to show that the contract enforces the rules.

---

## D13. Logic in pure functions over a state snapshot

**Decision.** What every screen shows is computed by plain functions in `services/` from one `ChainData` object. Vue components only render the result.

**Why.** It can be unit-tested with fixture data and no chain. It is also deterministic: the same snapshot always gives the same screen. The "what changed" banner is just `describeChanges(before, after)`.

---

## D14. Scans are off-chain observations

**Decision.** QR scans (`circularpack:pallet:<id>`) are classified against contract state and kept in `localStorage`. They never send a transaction.

**Why.** A scan is evidence of what someone saw, not a legal hand-over. Accepting or disputing is the deliberate on-chain act. A wrong-destination scan (step 1) is flagged in the UI, and the contract rejects an accept by the wrong company anyway.

---

## D15. Seed file with block hash, and reset by snapshot

**Decision.** The seed script writes `deployment.json` with addresses, the seed block number and hash, and an `evm_snapshot` ID. The frontend checks that block hash on connect. **Reset demo** calls `evm_revert` and then immediately takes a new snapshot.

**Why.** A restarted Hardhat node reuses the same contract addresses, so a stale file would otherwise look valid. The block hash detects that. Reverting a snapshot takes about a second, much faster than redeploying, which matters when repeating a demo. If the snapshot chain is lost, `npm run reset` redeploys and the page reconnects by itself.
