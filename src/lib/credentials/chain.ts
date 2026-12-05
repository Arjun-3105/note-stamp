/** Chain configuration and explorer links for credential mints. */
import { getAddress, isAddress } from 'ethers';

const EXPLORERS: Record<number, { name: string; url: string }> = {
  1: { name: 'Ethereum', url: 'https://etherscan.io' },
  11155111: { name: 'Sepolia', url: 'https://sepolia.etherscan.io' },
  137: { name: 'Polygon', url: 'https://polygonscan.com' },
  80002: { name: 'Polygon Amoy', url: 'https://amoy.polygonscan.com' },
  8453: { name: 'Base', url: 'https://basescan.org' },
  84532: { name: 'Base Sepolia', url: 'https://sepolia.basescan.org' },
};

export const DEFAULT_CHAIN_ID = 11155111;

export function configuredChainId(): number {
  const n = Number(process.env.NEXT_PUBLIC_CHAIN_ID || process.env.CHAIN_ID);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_CHAIN_ID;
}

export function chainName(chainId?: number | null): string {
  return (chainId && EXPLORERS[chainId]?.name) || `Chain ${chainId ?? '?'}`;
}

/** Explorer base URL; NEXT_PUBLIC_EXPLORER_URL overrides for the configured chain. */
export function explorerBase(chainId?: number | null, override = process.env.NEXT_PUBLIC_EXPLORER_URL): string | null {
  const id = chainId ?? configuredChainId();
  if (override && id === configuredChainId()) return override.replace(/\/+$/, '');
  return EXPLORERS[id]?.url ?? null;
}

export function explorerTxUrl(txHash?: string | null, chainId?: number | null, override?: string): string | null {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null;
  const base = explorerBase(chainId, override);
  return base ? `${base}/tx/${txHash}` : null;
}

export function explorerTokenUrl(contract?: string | null, tokenId?: string | null, chainId?: number | null, override?: string): string | null {
  if (!contract || !tokenId || !isAddress(contract) || !/^\d+$/.test(tokenId)) return null;
  const base = explorerBase(chainId, override);
  return base ? `${base}/nft/${getAddress(contract)}/${tokenId}` : null;
}

export function contractAddress(): string | null {
  const raw = process.env.CONTRACT_ADDRESS || process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || '';
  return isAddress(raw) ? getAddress(raw) : null;
}

export function shortAddress(address?: string | null): string {
  if (!address) return '';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export const SKILL_NFT_ABI = [
  'function mintSkillNFT(address learner, string metadataURI) returns (uint256)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
  'event CredentialIssued(uint256 indexed tokenId, address indexed learner, string metadataURI)',
];
