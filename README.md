# CircularPack Escrow

Documentation (architecture, design decisions, flows, contract reference, testing): [docs/](docs/README.md).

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
npm test          # run the contract tests, including the randomised and reentrancy tests
npm run coverage  # run the tests and report how much of the contracts they execute
npm run gas       # measure the gas used by each operation and print a table
npm run node      # start the local chain on http://127.0.0.1:8545 (chain ID 31337)
npm run seed      # deploys both contracts to the running node and creates the initial state: three organisations, the Resolver, the token balances and pallets 1–10. Writes the contract addresses for the frontend.
npm run reset     # returns a seeded node to the initial state by deploying and seeding fresh contracts. Can be run any number of times.
npm run demo      # runs the five-step demonstration against the seeded node and prints the expected-balances table from live contract reads. Fails if any row differs. Needs the initial state: run `npm run reset` first to repeat it.
npm run abi       # regenerates `frontend/src/generated/abi.ts`. Run it after changing a contract.
npx hardhat run scripts/preview.ts  # runs the same demonstration on a temporary in-process chain. Needs no node.
```

Frontend, from `frontend/`:

```sh
npm run dev       # start the development server on http://localhost:5173
npm run build     # type-check and build for production
npm test          # runs the frontend unit tests. Needs no chain.
npm run e2e       # runs the whole demonstration through the frontend's own code against the local chain. Needs the initial state.
```

## Run the application

Use three terminals:

```sh
# Terminal 1, in blockchain/: start the local chain and keep it running
npm run node

# Terminal 2, in blockchain/: deploy the contracts and create the initial state
npm run seed

# Terminal 3, in frontend/: start the web application
npm run dev
```

Open `http://localhost:5173`. If the chain is not running or not seeded, the page says what is missing and connects by itself once it is fixed.

## Presenting the demonstration

The page is built to be shown on a projector.

- **Overview** is the opening screen. It shows Supplier A, Retailer B and Warehouse C side by side, each with its wallet, its locked deposit and its pallets as tiles. A pallet stays in its sender's column until the receiver confirms receipt. Pallets that have just moved are highlighted for a few seconds.
- **After every transaction**, a banner states what changed: which pallets changed hands and who gained or lost tokens, for example "Retailer B: wallet +50 CPT, locked −50 CPT".
- **Break the rules** lets the acting account attempt what it is not allowed to do, such as accepting a pallet addressed to another company or minting tokens. Each attempt goes to the contract directly, skipping the page's own checks, and shows the contract's refusal. Use it to show that the rules are enforced by the contract and not by the page.
- **Pallet Inventory** has a History button per pallet, which rebuilds that pallet's custody trail from the contract's events.
- **Reset demo**, at the bottom of the page, returns the chain to the initial state in about a second. If the page reports that it can no longer reset, run `npm run reset` in `blockchain/`; the page switches to the fresh contracts by itself.

A link can open the page as a given account and on a given screen, for example `http://localhost:5173/?account=3#transfers` for Warehouse C on Transfers. Accounts are numbered 0 to 4 (Admin, Supplier A, Retailer B, Warehouse C, Dispute Resolver). Screens are `#overview`, `#dashboard`, `#inventory`, `#transfers`, `#exceptions` and `#rules`.

Before presenting: press "Reset demo", set the browser zoom to 125–150%, and try "Scan with camera" once on the machine you will use. Typing a pallet number works without a camera.

## Recorded run

`presentation/` holds a recording of the whole demonstration, made by driving the real page in a browser:

- `presentation/screenshots/`: fifteen numbered screenshots, one per stage, for slides and the paper.
- `presentation/demo-run.webm`: a video of the full run, as a fallback if a live demonstration is not possible. It plays in any current browser.
