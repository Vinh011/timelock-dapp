# TimeLock Multi-User dApp

Smart contract (`TimeLock_MultiUser.sol`, Solidity `0.8.20`) + React/Vite/viem frontend ready for Vercel deployment.

## 1. Deploy Smart Contract

### Option A — Deploy directly in browser (no private key in `.env`)
1. Deploy the frontend to Vercel (step 2 below) or run `npm run dev`.
2. Open the app → select network (**Sepolia** for testing, **Base / Arbitrum / Polygon** for mainnet) → connect MetaMask → click **Deploy bằng ví**.
3. Copy the deployed `0x...` address and set `VITE_CONTRACT_ADDRESS` + `VITE_CHAIN_ID` in Vercel Project Settings → Environment Variables → Redeploy.

### Option B — Deploy + Verify via CLI
```powershell
cd contracts
Copy-Item .env.example .env
# Fill NETWORK, DEPLOYER_PRIVATE_KEY, optional RPC_URL and ETHERSCAN_API_KEY
npm run compile
npm run deploy
npm run verify
```

## 2. Connect & Deploy to Vercel

### Option A — Vercel CLI (fastest)
```powershell
cd timelock-dapp
npx vercel login
npx vercel --prod
```
Then add environment variables in Vercel:
- `VITE_CHAIN_ID` (e.g. `11155111` for Sepolia, `8453` for Base)
- `VITE_CONTRACT_ADDRESS` (deployed `0x...` address)
- `VITE_RPC_URL` (optional dedicated Alchemy/Infura RPC)

### Option B — GitHub + Vercel Dashboard
1. Push `timelock-dapp/` to a GitHub repo.
2. Open https://vercel.com/new → Import repo.
3. `vercel.json` is already configured (`npm --prefix web install`, `npm --prefix web run build`, output `web/dist`).
4. Add env vars above → **Deploy**.
