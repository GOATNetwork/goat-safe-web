# GOAT Safe (`goat-safe-web`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)

**GOAT Safe** is a 100% static, zero-backend multisig wallet web interface tailored exclusively for **GOAT Network Mainnet (`chainId: 2345`)**, supporting **Safe `v1.5.0`** (default) and **Safe `v1.4.1`** proxy deployments as well as existing `v1.5.0` / `v1.4.1` / `v1.3.0` accounts.

---

## Open-Source License & GPL-3.0 Modification Notice

This software is licensed under the **GNU General Public License v3.0** — see [LICENSE](./LICENSE) for the full text.

Pursuant to **Section 5 of GNU GPL v3.0**, notice is hereby given that [`GOATNetwork/goat-safe-web`](https://github.com/GOATNetwork/goat-safe-web) is a modified derivative work (modified December 2026) based on:

1. [`protofire/protofire-multisig-headless`](https://github.com/protofire/protofire-multisig-headless) (GPL-3.0)
2. [`eternalsafe/wallet`](https://github.com/eternalsafe/wallet) (GPL-3.0)
3. [`safe-global/safe-wallet-monorepo` (`v1.26.2`)](https://github.com/safe-global/safe-wallet-monorepo) (GPL-3.0)

*Trademark Notice*: `Safe{Wallet}` is a trademark of Safe Ecosystem Foundation / Safe Global. GOAT Safe is an independent deployment maintained for the GOAT Network ecosystem and is not operated or endorsed by Safe Global.

### Summary of Modifications in `goat-safe-web`
- **GOAT Network Mainnet (`2345`) Exclusive Mode**: Preconfigured GOAT Mainnet (`shortName: goat`, `l2: true`, 18-decimal native `BTC`, [GOAT Explorer](https://explorer.goat.network)) with automatic default RPC initialization and EIP-3770 `goat:` prefix resolution.
- **Safe `v1.5.0` & `v1.4.1` Dual-Version Support**: Upgraded `@safe-global/safe-deployments` to `1.37.68`, added `GoatEthersAdapter` for `v1.5.0` canonical contracts, and added a version selector (`v1.5.0` default / `v1.4.1` compatible) in the Create Safe flow.
- **Smart Links Hardening**: Added `bigint`-safe transaction serialization and EIP-1271 dynamic contract signature packing (`v = 0` offset encoding) when merging signatures across `?safe=goat:0x...&tx=...` Smart Links.

---

## GOAT Mainnet tokens

**Assets** checks the [built-in list](./src/config/goatTokens.ts) on chain 2345 through the configured RPC. It shows nonzero balances for WGBTC, GOATED, USDC.g and USDT.g. **Add Token** saves other ERC-20 contracts locally, including tokens with a zero balance. No token-list server is required.

**Add Token** reads decimals (0–255) from the contract. For a saved token with inconsistent precision, Assets shows the balance in base units. Add the same address again to refresh the local entry, then check the amount before submitting. Transfers, spending limits and new decimal Batch transfers verify custom token precision before building and again before submitting. Manual base units and imported Builder calls preserve their original bytes.

The [GOAT contract registry](https://docs.goat.network/docs/build/contracts) lists WGBTC and GOATED. Both stablecoins use 6 decimals. Check the exact token contract on GOAT Explorer before sending funds.

| Token | GOAT Mainnet contract |
| --- | --- |
| USDC.g (goatUSDC) | [`0x13EDB5281D64182ab5551B1eae127E4737Aa4DBA`](https://explorer.goat.network/token/0x13EDB5281D64182ab5551B1eae127E4737Aa4DBA) |
| USDT.g (goatUSDT) | [`0x88f811007a7D7440A8ca28b214e7774cf4a7F79f`](https://explorer.goat.network/token/0x88f811007a7D7440A8ca28b214e7774cf4a7F79f) |

## Batches and sharing signatures

GOAT Safe added native batches and signed JSON handoffs on 2026-12-26. The feature uses the static site, browser storage, a GOAT RPC and a wallet. It requires no transaction service.

1. Open **Queue → Batch transactions** or **New transaction → Batch transactions**. Add BTC transfers, ERC-20 transfers or contract calls, or choose **Import Builder JSON**. Review the preview before replacing or appending to your current draft. **Export Builder JSON** saves unsigned calls as `.batch.json`.
2. Review the order, values, destination addresses, calldata and Safe transaction hash. One call goes directly to its recipient. Multiple calls use the Safe version’s `MultiSendCallOnly` in a single Safe transaction. The editor accepts up to 100 calls by default, up to 200 with confirmation, 128 KiB of calldata and 1 MiB per input file.
3. After signing, download or share the `.signed.json` file. Multiple owners can sign the same starting file independently. Each opens **Queue → Import signed files**, reviews and merges the file, signs, and returns the updated file. A coordinator can import all replies together. Verify the Safe, nonce, hash and calls before signing or executing.
4. Anyone who receives enough signatures may submit the transaction. Use a trusted channel. Deleting an exported file cannot revoke the signatures. Drafts and signatures are local to this browser and do not sync across devices.

In **ERC-20 transfer**, select a token and check the contract address, decimals and raw amount. For example, 1.23 USDC.g encodes as 1230000 base units. Changing the token clears the amount. If saved precision cannot be confirmed, check the contract and use **Enter contract manually** for integer base units. **Edit** restores standard transfers from the call bytes, including calls imported from Builder JSON.

Signature progress shows local address book labels alongside owner addresses. Labels stay in the current browser. Expand **Full owner addresses** to verify signers.

The optional integration test below requires Anvil on `PATH`. It reads contract code from GOAT, verifies deployed code hashes and executes only on a fresh loopback Anvil instance. For offline use, replace `rpc` with a local JSON file mapping deployment addresses to runtime bytecode.

```bash
GOAT_BATCH_TEST_CODE=rpc yarn jest --runInBand --watch=false --runTestsByPath src/services/tx/batch/evm.test.ts
```

## Canonical Safe Contracts on GOAT Network Mainnet (`2345`)

| Contract | Safe `v1.5.0` (Default) | Safe `v1.4.1` (Compatible) |
| :--- | :--- | :--- |
| **`SafeL2`** | `0xEdd160fEBBD92E350D4D398fb636302fccd67C7e` | `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762` |
| **`Safe` (L1)** | `0xFf51A5898e281Db6DfC7855790607438dF2ca44b` | `0x41675C099F32341bf84BFc5382aF534df5C7461a` |
| **`SafeProxyFactory`** | `0x14F2982D601c9458F93bd70B218933A6f8165e7b` | `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67` |
| **`MultiSend`** | `0x218543288004CD07832472D464648173c77D7eB7` | `0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526` |
| **`MultiSendCallOnly`** | `0xA83c336B20401Af773B6219BA5027174338D1836` | `0x9641d764fc13c8B624c04430C7356C1C7C8102e2` |

---

## Local Development & Static Build

### Requirements
- **Node.js** `>= 22.0.0`
- **Yarn Classic** (`1.22.x`)

### Environment Variables
Copy `.env.example` to `.env` (or edit `.env.production` before building for production):

| Variable | Description | Default |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_IS_PRODUCTION` | Enable production build optimizations | `true` |
| `NEXT_PUBLIC_SAFE_VERSION` | Default Safe version for new deployments (`1.5.0` or `1.4.1`) | `1.5.0` |
| `NEXT_PUBLIC_GOAT_MAINNET_RPC` | Dedicated GOAT Mainnet JSON-RPC endpoint | `https://rpc.goat.network` |
| `NEXT_PUBLIC_WC_PROJECT_ID` | WalletConnect v2 Project ID (can also be set in UI Settings) | `""` |

### Commands

```bash
# Install dependencies & generate TypeChain contract factories
yarn install

# Run local development server (http://localhost:3000)
yarn dev

# Type-check, lint, and run unit tests
yarn lint
yarn test --watchAll=false

# Export static production bundle to ./out
yarn build

# Preview static ./out bundle locally on http://localhost:8080
yarn serve
```

### QA checks

Run `yarn test --ci --watch=false` for the offline suite. Run `yarn test:gateway` separately to probe the two public token lists. A timeout, HTTP 429 or an empty list fails the live probe.

After `yarn build`, use `yarn test:static` to test the exported site with Chromium. The runner requires Playwright Core and a matching headless Chromium. To keep QA tools outside the app dependency tree, install them in a separate directory and set `QA_PLAYWRIGHT_PATH` to the absolute path of its `node_modules/playwright-core`. Set `QA_CHROMIUM` to the browser executable if it is outside the Playwright cache. The browser uses a fresh context with requests intercepted locally.

For the optional three-browser handoff test, build the default GOAT configuration, install Anvil and set the same Chromium variables. Run `GOAT_QA_EXPORT=1 GOAT_BATCH_TEST_CODE=rpc TZ=CET yarn jest --runInBand --runTestsByPath src/services/tx/batch/evm.test.ts`. The fixture verifies deployed bytecode from the public RPC. Browser calls are restricted to reads on the isolated local Anvil instance. The three profiles use test signatures created by the fixture.
