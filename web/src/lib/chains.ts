import type { Chain } from 'viem';
import { arbitrum, base, baseSepolia, mainnet, polygon, sepolia } from 'viem/chains';

export interface NetworkConfig {
  id: number;
  key: string;
  label: string;
  testnet: boolean;
  chain: Chain;
  rpcUrl: string;
  explorerUrl: string;
}

export const SUPPORTED_NETWORKS: NetworkConfig[] = [
  {
    id: sepolia.id,
    key: 'sepolia',
    label: 'Ethereum Sepolia',
    testnet: true,
    chain: sepolia,
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorerUrl: 'https://sepolia.etherscan.io',
  },
  {
    id: baseSepolia.id,
    key: 'base-sepolia',
    label: 'Base Sepolia',
    testnet: true,
    chain: baseSepolia,
    rpcUrl: 'https://sepolia.base.org',
    explorerUrl: 'https://sepolia.basescan.org',
  },
  {
    id: base.id,
    key: 'base',
    label: 'Base Mainnet',
    testnet: false,
    chain: base,
    rpcUrl: 'https://mainnet.base.org',
    explorerUrl: 'https://basescan.org',
  },
  {
    id: arbitrum.id,
    key: 'arbitrum',
    label: 'Arbitrum One',
    testnet: false,
    chain: arbitrum,
    rpcUrl: 'https://arb1.arbitrum.io/rpc',
    explorerUrl: 'https://arbiscan.io',
  },
  {
    id: polygon.id,
    key: 'polygon',
    label: 'Polygon PoS',
    testnet: false,
    chain: polygon,
    rpcUrl: 'https://polygon-bor-rpc.publicnode.com',
    explorerUrl: 'https://polygonscan.com',
  },
  {
    id: mainnet.id,
    key: 'mainnet',
    label: 'Ethereum Mainnet',
    testnet: false,
    chain: mainnet,
    rpcUrl: 'https://ethereum-rpc.publicnode.com',
    explorerUrl: 'https://etherscan.io',
  },
];

export function getDefaultNetwork(): NetworkConfig {
  const envId = Number(import.meta.env.VITE_CHAIN_ID || 11155111);
  return SUPPORTED_NETWORKS.find((n) => n.id === envId) ?? SUPPORTED_NETWORKS[0];
}

export function getNetworkById(chainId: number): NetworkConfig | undefined {
  return SUPPORTED_NETWORKS.find((n) => n.id === chainId);
}

export function getRpcUrl(net: NetworkConfig): string {
  const envId = Number(import.meta.env.VITE_CHAIN_ID || 0);
  const envRpc = (import.meta.env.VITE_RPC_URL || '').trim();
  if (envRpc && (!envId || envId === net.id)) {
    return envRpc;
  }
  return net.rpcUrl;
}
