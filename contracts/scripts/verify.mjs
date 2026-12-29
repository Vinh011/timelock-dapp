import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contractsDir = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(contractsDir, '.env') });

const apiKey = (process.env.ETHERSCAN_API_KEY || '').trim();
if (!apiKey) {
  console.error('Set ETHERSCAN_API_KEY in contracts/.env (Etherscan V2 key works across EVM chains).');
  process.exit(1);
}

const netKey = (process.env.NETWORK || 'sepolia').toLowerCase();
const deploymentsPath = path.join(contractsDir, 'deployments.json');
const artifactPath = path.join(contractsDir, 'artifacts', 'TimeLock.json');

if (!fs.existsSync(deploymentsPath) || !fs.existsSync(artifactPath)) {
  console.error('Missing deployments.json or compiled artifact. Run compile + deploy first.');
  process.exit(1);
}

const deployments = JSON.parse(fs.readFileSync(deploymentsPath, 'utf8'));
const deployment = deployments[netKey];
if (!deployment) {
  console.error(`No deployment found for NETWORK="${netKey}" in deployments.json.`);
  process.exit(1);
}

const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
const compilerVersion = `v${artifact.compilerVersion.replace(/\.Emscripten\.clang$/, '')}`;

const endpoint = `https://api.etherscan.io/v2/api?chainid=${deployment.chainId}`;
const form = new URLSearchParams({
  apikey: apiKey,
  module: 'contract',
  action: 'verifysourcecode',
  contractaddress: deployment.address,
  sourceCode: JSON.stringify(artifact.standardJsonInput),
  codeformat: 'solidity-standard-json-input',
  contractname: 'TimeLock_MultiUser.sol:TimeLock',
  compilerversion: compilerVersion,
});

console.log(`Submitting verification for ${deployment.address} on chainId ${deployment.chainId}...`);
const res = await fetch(endpoint, { method: 'POST', body: form });
const data = await res.json();

if (data.status !== '1') {
  console.error('Verification submit failed:', data);
  process.exit(1);
}

const guid = data.result;
console.log(`Submitted. GUID: ${guid}. Polling status...`);

for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const checkUrl = `${endpoint}&module=contract&action=checkverifystatus&guid=${encodeURIComponent(guid)}&apikey=${encodeURIComponent(apiKey)}`;
  const checkRes = await fetch(checkUrl);
  const checkData = await checkRes.json();
  console.log(`[${i + 1}/12] ${checkData.result}`);
  if (checkData.status === '1' || /already verified/i.test(String(checkData.result))) {
    console.log(`Verified: ${deployment.explorerUrl}#code`);
    process.exit(0);
  }
  if (/fail/i.test(String(checkData.result))) {
    process.exit(1);
  }
}

console.log('Still pending on explorer. Check:', `${deployment.explorerUrl}#code`);
