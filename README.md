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
```

Frontend, from `frontend/`:

```sh
npm run dev       # start the development server
npm run build     # type-check and build for production
```
