# Limitations and future work

What the project deliberately leaves out, and what a production version would change.

| Limitation | Why it is acceptable here | Next step |
|---|---|---|
| **Local chain only.** Demo keys from the public test mnemonic, no wallet, no network configuration. | The project is a projector demonstration with one presenter playing five roles. The keys are guarded to localhost. | Wallet connector (MetaMask or WalletConnect) in place of `walletFor()`, testnet configuration, deployment with Hardhat Ignition. |
| **Test token.** `MockToken` is minted freely by the admin. | Deposits only need a working ERC-20. | Use a stablecoin, or a token issued by the pallet pool operator. |
| **Single trusted resolver.** | Physical damage cannot be verified on-chain, so a third party is unavoidable. | Multi-sig resolver, a panel vote, an appeal window, or an external arbitration protocol. |
| **Fixed deposit and packaging type.** | The scenario uses one pallet type. | A per-type deposit table set by the admin, and registration with a type. |
| **No time limits.** A pending transfer or open dispute can wait forever. | The sender can always cancel a pending transfer. | Deadlines (`createdAt` is already stored): auto-cancel, or escalate to the resolver. |
| **No deposit for the owner.** | The owner has nothing to secure for its own pallet. | – |
| **Evidence files are not stored.** Only the hash is on-chain. | It proves the integrity of a file kept elsewhere. | IPFS or company storage, with the URI recorded next to the hash. |
| **N transactions to dispatch N pallets.** | Simple, and each pallet stays individually disputable. | An `createTransfers(ids[], to, shipmentId)` batch, like `acceptTransfers`. |
| **Full-state reads every 2 s.** | Tens of pallets, one local node. | An indexer (such as The Graph) or event-driven updates, with paging. |
| **Organisations cannot be removed.** | Fixed demo participants. | Suspension that blocks new transfers but lets existing ones finish. |
| **Not upgradeable.** | It avoids admin power over deposits. | Keep it that way, or use a timelocked upgrade with migration. |
