/**
 * Proof of wallet ownership with an EIP-4361 (Sign-In with Ethereum) style
 * message. The server issues a nonce, the wallet signs the message with
 * personal_sign, and the server recovers the signer.
 */
import { getAddress, isAddress, verifyMessage } from 'ethers';
import { randomBytes } from 'crypto';

export const NONCE_TTL_MS = 10 * 60 * 1000;

export function newNonce(): string {
  return randomBytes(16).toString('hex');
}

export interface LinkMessageInput {
  domain: string;
  uri: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}

/**
 * EIP-4361 (Sign-In with Ethereum) style message. The server builds it for the
 * checksummed address the client names, and rebuilds the identical string
 * from the stored nonce when it verifies the signature.
 */
export function buildLinkMessage(input: LinkMessageInput, address: string): string {
  return [
    `${input.domain} wants you to sign in with your Ethereum account:`,
    address,
    '',
    'Link this wallet to your LearnLoop account to receive verifiable credentials. This does not cost gas or grant any permissions.',
    '',
    `URI: ${input.uri}`,
    'Version: 1',
    `Chain ID: ${input.chainId}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expiration Time: ${input.expiresAt}`,
  ].join('\n');
}


export function verifyLinkSignature(input: LinkMessageInput, address: string, signature: string): boolean {
  if (!isAddress(address) || !/^0x[0-9a-fA-F]+$/.test(signature)) return false;
  const checksummed = getAddress(address);
  try {
    const recovered = verifyMessage(buildLinkMessage(input, checksummed), signature);
    return getAddress(recovered) === checksummed;
  } catch {
    return false;
  }
}
