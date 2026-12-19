# TCOIN Public Testnet — v1.0 prototype

An educational independent proof-of-work blockchain prototype using Node.js built-in modules only. It has a JSON-RPC-style HTTP API, signed P-256 transfers, a capped issuance schedule, a simple peer chain-sync mechanism, JSON-file persistence, and a browser wallet.

**TESTNET ONLY.** Do not use for real money, payments, investments, or valuable assets. This is not production-grade consensus or security software and has not been audited. It uses a simple longest-valid-chain rule, low PoW difficulty, unauthenticated HTTP API endpoints, and basic peer syncing. Anyone can attempt to mine or submit traffic. Do not expose a node holding valuable assets (there should be none).

## Token rules
- Name: TCOIN; ticker: TCO
- Maximum issuance: 1,000,000 TCO
- Block reward: 10 TCO, with the final reward reduced if needed to hit the cap exactly
- Fees: 0 TCO
- Consensus: SHA-256 proof of work, 3 leading hexadecimal zeroes
- Wallet signatures: ECDSA P-256
- Amounts: whole TCO units only in this prototype

## Run locally
Requires Node.js 22 or newer.

```sh
npm start
```

Open `http://localhost:3000` in a browser. Create a wallet, export its backup, mine a block to it, and try sending coins to another wallet. The node writes `tcoin-chain.json` beside the source code.

## Run multiple local nodes
Open separate terminals and run:

```sh
PORT=3001 DATA_FILE=chain-3001.json PEERS=http://localhost:3002 npm start
PORT=3002 DATA_FILE=chain-3002.json PEERS=http://localhost:3001 npm start
```

On Windows, set the environment variables in the shell before running Node. Start the first node with no PEERS if desired, then connect each node using the wallet's Add a peer form. Use separate data files for each node.

## Public testnet deployment
Each node must be its own long-running Node.js web service. Set:
- Build command: `npm install` (there are no third-party dependencies)
- Start command: `npm start`
- `PEERS`: comma-separated HTTPS base URLs of the other nodes
- `DATA_FILE`: path on a persistent disk, if the host provides one

After deploying nodes, open each node's `/health` and `/status` endpoints, then add the other node URLs in the wallet UI or set `PEERS` and redeploy. Make at least two nodes and verify that a block mined on one is synced to the other.

**Free-hosting warning:** Free web services may sleep, restart, or lose local files. A node that loses its chain file can restart from genesis; this is not suitable for reliable public consensus. Use free hosting only for temporary test experiments. For a continuously available public testnet, use persistent storage and independent node operators. Cloud accounts may require an adult account holder and payment verification; do not bypass age or identity checks.

## API
- `GET /health`
- `GET /status`
- `GET /chain`
- `GET /mempool`
- `GET /balance?address=TCO...`
- `GET /peers`
- `POST /tx` — signed transfer JSON
- `POST /mine` — `{ "miner": "TCO..." }`
- `POST /peer` — `{ "url": "https://other-node.example" }`

## Important limitations before any wider release
This prototype is a learning milestone, not a secure public cryptocurrency. Before even considering a public-value network, the protocol needs independent review, adversarial testing, peer authentication/abuse controls, robust fork choice and finality strategy, persistent database migrations/backups, rate limits, mempool policy, denial-of-service protections, chain snapshot/recovery, versioned protocol upgrades, and a threat model. Do not describe TCO as having market value.
