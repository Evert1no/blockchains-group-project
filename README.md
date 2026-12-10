# CircularPack Escrow

## Requirements

- Node.js 22.10 or newer
- npm 10

## How to start

Install the dependencies:

```sh
cd blockchain
npm install

cd ../frontend
npm install
```

Contracts, from `blockchain/`:

```sh
npm run compile   # compile the contracts
npm test          # run the contract tests
npm run node      # start the local chain on http://127.0.0.1:8545 (chain ID 31337)
npm run seed      # deploys both contracts to the running node and creates the initial state: three organisations, the Resolver, the token balances and pallets 1–10. Writes the contract addresses for the frontend. 
npm run demo      # runs the five-step demonstration against the seeded node and prints the expected-balances table from live contract reads. Fails if any row differs.
npm run abi       # regenerates `frontend/src/generated/abi.ts`. Run it after changing a contract.
npx hardhat run scripts/preview.ts  # runs the same demonstration on a temporary in-process chain. Needs no node.
```

Frontend, from `frontend/`:

```sh
npm run dev       # start the development server
npm run build     # type-check and build for production
npm test          # runs the frontend unit tests
```
