import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createPublicClient, createWalletClient, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arbitrum, base, baseSepolia, mainnet, polygon, sepolia } from 'viem/chains';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contractsDir = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(contractsDir, '.env') });

const NETWORKS = {
  sepolia: {
    chain: sepolia,
    defaultRpc: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.etherscan.io',
  },
  'base-sepolia': {
    chain: baseSepolia,
    defaultRpc: 'https://sepolia.base.org',
    explorer: 'https://sepolia.basescan.org',
  },
  base: {
    chain: base,
    defaultRpc: 'https://mainnet.base.org',
    explorer: 'https://basescan.org',
  },
  arbitrum: {
    chain: arbitrum,
    defaultRpc: 'https://arb1.arbitrum.io/rpc',
    explorer: 'https://arbiscan.io',
  },
  polygon: {
    chain: polygon,
    defaultRpc: 'https://polygon-bor-rpc.publicnode.com',
    explorer: 'https://polygonscan.com',
  },
  mainnet: {
    chain: mainnet,
    defaultRpc: 'https://ethereum-rpc.publicnode.com',
    explorer: 'https://etherscan.io',
  },
};

const netKey = (process.env.NETWORK || 'sepolia').toLowerCase();
const target = NETWORKS[netKey];
if (!target) {
  console.error(`Unsupported NETWORK="${netKey}". Valid: ${Object.keys(NETWORKS).join(', ')}`);
  process.exit(1);
}

const rawKey = (process.env.DEPLOYER_PRIVATE_KEY || '').trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(rawKey) || /^0x0+$/.test(rawKey)) {
  console.error('Set a valid DEPLOYER_PRIVATE_KEY (0x + 64 hex chars) in contracts/.env');
  process.exit(1);
}

const artifactPath = path.join(contractsDir, 'artifacts', 'TimeLock.json');
if (!fs.existsSync(artifactPath)) {
  console.error('Artifact missing. Run `npm run compile` first.');
  process.exit(1);
}

const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
const rpcUrl = (process.env.RPC_URL || '').trim() || target.defaultRpc;
const account = privateKeyToAccount(rawKey);

const publicClient = createPublicClient({
  chain: target.chain,
  transport: http(rpcUrl),
});

const walletClient = createWalletClient({
  account,
  chain: target.chain,
  transport: http(rpcUrl),
});

const balance = await publicClient.getBalance({ address: account.address });
console.log(`Network:  ${netKey} (chainId ${target.chain.id})`);
console.log(`Deployer: ${account.address}`);
console.log(`Balance:  ${formatEther(balance)} ${target.chain.nativeCurrency.symbol}`);

if (balance === 0n) {
  console.error('Deployer balance is 0. Fund this address with gas tokens first.');
  process.exit(1);
}

console.log('Sending deploy transaction...');
const txHash = await walletClient.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode,
  args: [],
});

console.log(`Tx hash:  ${txHash}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });

if (receipt.status !== 'success' || !receipt.contractAddress) {
  console.error('Deployment failed:', receipt);
  process.exit(1);
}

const record = {
  network: netKey,
  chainId: target.chain.id,
  address: receipt.contractAddress,
  txHash,
  deployer: account.address,
  blockNumber: Number(receipt.blockNumber),
  deployedAt: new Date().toISOString(),
  explorerUrl: `${target.explorer}/address/${receipt.contractAddress}`,
};

const deploymentsPath = path.join(contractsDir, 'deployments.json');
const existing = fs.existsSync(deploymentsPath)
  ? JSON.parse(fs.readFileSync(deploymentsPath, 'utf8'))
  : {};
existing[netKey] = record;
fs.writeFileSync(deploymentsPath, JSON.stringify(existing, null, 2));

const webEnvLocal = path.resolve(contractsDir, '..', 'web', '.env.local');
const envLines = [
  `VITE_CHAIN_ID=${target.chain.id}`,
  `VITE_CONTRACT_ADDRESS=${receipt.contractAddress}`,
  `VITE_RPC_URL=${rpcUrl}`,
].join('\n');
fs.writeFileSync(webEnvLocal, `${envLines}\n`);

console.log('\nDeployed TimeLock successfully!');
console.log(`Address:  ${receipt.contractAddress}`);
console.log(`Explorer: ${record.explorerUrl}`);
console.log(`Updated:  ${deploymentsPath}`);
console.log(`Updated:  ${webEnvLocal}`);
console.log('\nNext:');
console.log('  1. Verify source: npm --prefix contracts run verify');
console.log('  2. Set Vercel env vars (VITE_CHAIN_ID, VITE_CONTRACT_ADDRESS, VITE_RPC_URL)');
