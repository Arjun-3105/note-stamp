/**
 * Server-side credential minting.
 *
 *   POST  → checks eligibility, claims the badge atomically, builds and pins
 *           the credential document, SIGNS the transaction locally, records
 *           its hash as 'submitted', and only then broadcasts it.
 *   GET   → refreshMintStatus() reads the receipt and moves the badge to
 *           'minted' (with the real tokenId) or 'failed'. A transaction the
 *           node no longer knows is rebroadcast from the stored raw bytes.
 *
 * Double-mint safety: the hash is persisted before the broadcast, so an
 * ambiguous failure (timeout, dropped connection) never sends a second
 * transaction. A badge is marked 'failed' only when the transaction provably
 * cannot be mined: rejected by the node, reverted, or its nonce consumed by
 * another transaction.
 *
 * Nothing here trusts the browser: topic, score and evidence come from the
 * database, and the recipient is the user's signature-verified wallet.
 */
import { Contract, Interface, JsonRpcProvider, Transaction, Wallet, getAddress } from 'ethers';
import {
  getBadge,
  claimBadgeForMint,
  releaseBadgeClaim,
  updateBadgeFields,
  countMintedBadges,
  parseBadgeEvidenceIds,
  isStalePending,
  type Badge,
} from '@/lib/db/badges';
import { getQuizAttempt, getBestRepoAssessment } from '@/lib/db/quizzes';
import { getUser, getVerifiedWallet } from '@/lib/db/users';
import { getPlanLimits } from '@/lib/limits';
import { buildCredentialDocument } from '@/lib/credentials/document';
import { SKILL_NFT_ABI, contractAddress, explorerTxUrl, explorerTokenUrl } from '@/lib/credentials/chain';
import { CERT_THRESHOLD } from '@/lib/credentials/quiz';

export class MintError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = 'MintError';
  }
}

const RPC_TIMEOUT_MS = 15_000;

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://notestamp.com').replace(/\/+$/, '');
}

function chainConfig() {
  const rpcUrl = process.env.RPC_URL || process.env.POLYGON_RPC_URL;
  const rawKey = process.env.PRIVATE_KEY;
  const contract = contractAddress();
  if (!rpcUrl || !rawKey || !contract) {
    throw new MintError('Credential minting is not configured on this server.', 503, 'MINT_NOT_CONFIGURED');
  }
  const provider = new JsonRpcProvider(rpcUrl, undefined, { staticNetwork: true });
  provider._getConnection().timeout = RPC_TIMEOUT_MS;
  return { provider, privateKey: rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`, contract };
}

export function publicMintState(badge: Badge) {
  return {
    badgeId: badge.$id,
    mintStatus: badge.mintStatus ?? (badge.tokenId ? 'minted' : 'none'),
    mintError: badge.mintError ?? null,
    txHash: badge.txHash ?? null,
    tokenId: badge.tokenId ?? null,
    chainId: badge.chainId ?? null,
    contractAddress: badge.contractAddress ?? null,
    walletAddress: badge.walletAddress ?? null,
    metadataUri: badge.metadataUri ?? null,
    credentialHash: badge.credentialHash ?? null,
    mintedAt: badge.mintedAt ?? null,
    explorerUrl: explorerTxUrl(badge.txHash, badge.chainId),
    tokenUrl: explorerTokenUrl(badge.contractAddress, badge.tokenId, badge.chainId),
    verifyUrl: `${appUrl()}/verify/${badge.$id}`,
  };
}

async function pinJson(content: unknown, name: string): Promise<{ uri: string; ipfsHash: string | null }> {
  const jwt = process.env.PINATA_JWT;
  const key = process.env.PINATA_API_KEY;
  const secret = process.env.PINATA_SECRET_KEY;
  if (jwt || (key && secret)) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (jwt) headers.Authorization = `Bearer ${jwt}`;
    else {
      headers.pinata_api_key = key!;
      headers.pinata_secret_api_key = secret!;
    }
    try {
      const res = await fetch('https://api.pinata.cloud/pinning/pinJSONToIPFS', {
        method: 'POST',
        headers,
        body: JSON.stringify({ pinataContent: content, pinataMetadata: { name } }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { IpfsHash: string };
        return { uri: `ipfs://${data.IpfsHash}`, ipfsHash: data.IpfsHash };
      }
      console.warn('[mint] Pinata pin failed:', res.status);
    } catch (err) {
      console.warn('[mint] Pinata unreachable:', err instanceof Error ? err.message : err);
    }
  }
  return { uri: `data:application/json;base64,${Buffer.from(JSON.stringify(content)).toString('base64')}`, ipfsHash: null };
}

function sanitizeChainError(err: unknown): string {
  const e = err as { code?: string; shortMessage?: string; message?: string };
  if (e?.code === 'INSUFFICIENT_FUNDS') return 'The issuing wallet is out of gas funds. Please try again later.';
  if (e?.code === 'NETWORK_ERROR' || e?.code === 'TIMEOUT') return 'The blockchain network did not respond. Please retry.';
  if (e?.code === 'CALL_EXCEPTION') return 'The credential contract rejected the mint.';
  if (e?.code === 'NONCE_EXPIRED' || e?.code === 'REPLACEMENT_UNDERPRICED') return 'Another mint was in progress. Please retry in a minute.';
  return 'Minting failed. Please retry.';
}

/** Evidence check: the badge must rest on a real, passing, server-graded attempt. */
async function loadEvidence(badge: Badge, userId: string) {
  const attemptIds = parseBadgeEvidenceIds(badge);
  for (const id of attemptIds) {
    const attempt = await getQuizAttempt(id);
    if (!attempt || attempt.userId !== userId) continue;
    if (attempt.score < CERT_THRESHOLD || !attempt.passed) continue;
    const quizId = (attempt as unknown as { quizId?: string | null }).quizId ?? undefined;
    if (!quizId) continue; // pre-integrity attempts (client-graded) do not qualify
    const repo = await getBestRepoAssessment(quizId, userId);
    let questionCount: number | undefined;
    try {
      questionCount = (JSON.parse(attempt.questions) as unknown[]).length;
    } catch {}
    return { attempt, quizId, repo: repo?.passed ? repo : null, questionCount };
  }
  return null;
}

export async function requestMint(badgeId: string, userId: string) {
  const badge = await getBadge(badgeId);
  if (!badge || badge.userId !== userId) throw new MintError('Credential not found.', 404, 'NOT_FOUND');
  if (badge.revokedAt) throw new MintError('This credential was revoked.', 410, 'REVOKED');
  if (badge.type === 'micro') throw new MintError('Only skill and master credentials can be minted.', 400, 'NOT_MINTABLE');
  if (badge.mintStatus === 'minted' || badge.tokenId) throw new MintError('Already minted.', 409, 'ALREADY_MINTED');
  if (badge.mintStatus === 'submitted' || (badge.mintStatus === 'pending' && !isStalePending(badge))) {
    throw new MintError('A mint is already in progress.', 409, 'IN_PROGRESS');
  }

  const wallet = await getVerifiedWallet(userId);
  if (!wallet) throw new MintError('Link and verify a wallet before minting.', 400, 'WALLET_NOT_VERIFIED');

  const evidence = await loadEvidence(badge, userId);
  if (!evidence) {
    throw new MintError('This credential is not backed by a passing server-graded quiz. Retake the certification quiz.', 400, 'NO_EVIDENCE');
  }

  const user = await getUser(userId);
  const cap = getPlanLimits(user?.plan === 'pro' ? 'pro' : 'free').badgeMints;
  const capError = () =>
    new MintError(`Your plan allows ${cap} on-chain credential${cap === 1 ? '' : 's'}. Upgrade to mint more.`, 402, 'MINT_LIMIT');
  if ((await countMintedBadges(userId)) >= cap) throw capError();

  const { provider, privateKey, contract } = chainConfig();

  const restoreStatus: 'none' | 'failed' = badge.mintStatus === 'failed' ? 'failed' : 'none';
  const claimed = await claimBadgeForMint(badgeId, userId);
  if (!claimed) throw new MintError('A mint is already in progress.', 409, 'IN_PROGRESS');

  // Re-check now that this claim holds a slot: two concurrent claims for
  // different badges can both pass the first check. Both back off here, which
  // fails safe; the user can retry.
  if ((await countMintedBadges(userId)) > cap) {
    await releaseBadgeClaim(badgeId, restoreStatus);
    throw capError();
  }

  // Phase 1: everything before the broadcast. A failure here means nothing
  // was sent, so the badge can safely be marked failed.
  let raw: string;
  let txHash: string;
  try {
    const network = await provider.getNetwork();
    const chainId = Number(network.chainId);
    const recipient = getAddress(wallet);
    const doc = buildCredentialDocument({
      badgeId,
      title: badge.title,
      skill: badge.skill,
      type: badge.type,
      score: evidence.attempt.score,
      issuedOn: new Date(evidence.attempt.takenAt || badge.createdAt).toISOString(),
      recipientWallet: recipient,
      appUrl: appUrl(),
      issuerName: process.env.CREDENTIAL_ISSUER_NAME || 'LearnLoop',
      evidence: {
        quizAttemptId: evidence.attempt.$id,
        quizId: evidence.quizId,
        questionCount: evidence.questionCount,
        repoUrl: evidence.repo?.repoUrl,
        commitSha: evidence.repo?.commitSha ?? undefined,
        repoScore: evidence.repo?.score,
      },
    });
    const pinned = await pinJson(doc.metadata, `learnloop-credential-${badgeId}`);

    const signer = new Wallet(privateKey, provider);
    const nft = new Contract(contract, SKILL_NFT_ABI, signer);
    // populateTransaction fills nonce, gas limit (estimateGas runs here, so a
    // reverting call fails before anything is sent), fees and chainId.
    const request = await nft.mintSkillNFT.populateTransaction(recipient, pinned.uri);
    const populated = await signer.populateTransaction(request);
    raw = await signer.signTransaction(populated);
    txHash = Transaction.from(raw).hash!;

    await updateBadgeFields(badgeId, {
      mintStatus: 'submitted',
      txHash,
      mintRawTx: raw,
      chainId,
      contractAddress: contract,
      walletAddress: recipient,
      metadataUri: pinned.uri,
      ipfsHash: pinned.ipfsHash ?? undefined,
      credentialHash: doc.hash,
      score: evidence.attempt.score,
    });
  } catch (err) {
    console.error('[mint] prepare failed:', err instanceof Error ? err.message : err);
    const message = sanitizeChainError(err);
    await markFailed(badgeId, message);
    throw new MintError(message, 502, 'MINT_FAILED');
  }

  // Phase 2: broadcast. The hash is already recorded, so whatever happens
  // next, refreshMintStatus() settles the outcome from the chain.
  try {
    await provider.broadcastTransaction(raw);
  } catch (err) {
    console.error('[mint] broadcast error:', err instanceof Error ? err.message : err);
    if (isDefinitiveRejection(err)) {
      // The node refused the transaction outright: it is not in any mempool.
      const message = sanitizeChainError(err);
      await markFailed(badgeId, message);
      throw new MintError(message, 502, 'MINT_FAILED');
    }
    // Ambiguous (timeout, connection reset, "already known"): it may have
    // gone out. Stay 'submitted'; polling confirms or rebroadcasts.
  }

  const current = await getBadge(badgeId);
  return publicMintState(current ?? claimed);
}

/** Errors that prove the node did not accept the transaction. */
function isDefinitiveRejection(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'INSUFFICIENT_FUNDS' || code === 'NONCE_EXPIRED' || code === 'REPLACEMENT_UNDERPRICED';
}

async function markFailed(badgeId: string, message: string): Promise<Badge | null> {
  try {
    return await updateBadgeFields(badgeId, { mintStatus: 'failed', mintError: message, mintRawTx: null });
  } catch (err) {
    // The row stays 'pending' with no txHash; claimBadgeForMint reclaims it after STALE_PENDING_MS.
    console.error('[mint] could not record failure for', badgeId, err instanceof Error ? err.message : err);
    return null;
  }
}

/** How long to wait before treating an unknown transaction as dropped and resending it. */
const REBROADCAST_AFTER_MS = 2 * 60_000;

const transferIface = new Interface(SKILL_NFT_ABI);

/** Extract the minted tokenId from a receipt's logs. */
export function tokenIdFromLogs(logs: ReadonlyArray<{ address: string; topics: ReadonlyArray<string>; data: string }>, contract: string): string | null {
  for (const log of logs) {
    if (getAddress(log.address) !== getAddress(contract)) continue;
    try {
      const parsed = transferIface.parseLog({ topics: [...log.topics], data: log.data });
      if (parsed?.name === 'CredentialIssued') return parsed.args.tokenId.toString();
      if (parsed?.name === 'Transfer' && /^0x0+$/.test(parsed.args.from)) return parsed.args.tokenId.toString();
    } catch {
      // not one of ours
    }
  }
  return null;
}

export async function refreshMintStatus(badgeId: string, userId: string) {
  const badge = await getBadge(badgeId);
  if (!badge || badge.userId !== userId) throw new MintError('Credential not found.', 404, 'NOT_FOUND');
  if (badge.mintStatus === 'pending' && isStalePending(badge)) {
    // The request that claimed it died before sending anything.
    const failed = await markFailed(badgeId, 'Minting was interrupted. Please retry.');
    return publicMintState(failed ?? badge);
  }
  if (badge.mintStatus !== 'submitted' || !badge.txHash) return publicMintState(badge);

  const { provider, contract } = chainConfig();
  const settle = async () => {
    const receipt = await provider.getTransactionReceipt(badge.txHash!);
    if (!receipt) return null;
    if (receipt.status !== 1) {
      return updateBadgeFields(badgeId, { mintStatus: 'failed', mintError: 'The mint transaction reverted on-chain.', mintRawTx: null });
    }
    const tokenId = tokenIdFromLogs(receipt.logs, badge.contractAddress || receipt.to || contract);
    return updateBadgeFields(badgeId, {
      mintStatus: 'minted',
      tokenId: tokenId ?? undefined,
      mintedAt: new Date().toISOString(),
      mintError: null,
      mintRawTx: null,
    });
  };

  try {
    const settled = await settle();
    if (settled) return publicMintState(settled);

    // No receipt yet. If the node still knows the transaction, it is just pending.
    if (await provider.getTransaction(badge.txHash)) return publicMintState(badge);

    const age = Date.now() - new Date(badge.mintRequestedAt || badge.createdAt).getTime();
    if (!badge.mintRawTx || age < REBROADCAST_AFTER_MS) return publicMintState(badge);

    // Dropped or never delivered: resend the identical signed bytes. Same
    // nonce, same hash, so this can never produce a second token.
    try {
      await provider.broadcastTransaction(badge.mintRawTx);
      return publicMintState(badge);
    } catch (err) {
      if (!isDefinitiveRejection(err)) return publicMintState(badge);
      // NONCE_EXPIRED: the nonce was used. Either our tx was mined just now or
      // a different tx took the nonce, which means ours can never be mined.
      const late = await settle();
      if (late) return publicMintState(late);
      const failed = await markFailed(badgeId, 'The mint transaction was dropped by the network. Please retry.');
      return publicMintState(failed ?? badge);
    }
  } catch (err) {
    console.warn('[mint] status check failed:', err instanceof Error ? err.message : err);
    return publicMintState(badge); // RPC hiccup: report current state, the client polls again
  }
}

/** Read-only on-chain check used by the public verify endpoint. */
export async function verifyOnChain(badge: Badge): Promise<{ checked: boolean; owned: boolean; uriMatches: boolean; error?: string }> {
  if (!badge.tokenId || !badge.contractAddress || !badge.walletAddress) return { checked: false, owned: false, uriMatches: false };
  const rpcUrl = process.env.RPC_URL || process.env.POLYGON_RPC_URL;
  if (!rpcUrl) return { checked: false, owned: false, uriMatches: false, error: 'RPC not configured' };
  try {
    const provider = new JsonRpcProvider(rpcUrl, undefined, { staticNetwork: true });
    provider._getConnection().timeout = 8_000;
    const nft = new Contract(badge.contractAddress, SKILL_NFT_ABI, provider);
    const [owner, uri] = await Promise.all([nft.ownerOf(badge.tokenId), nft.tokenURI(badge.tokenId)]);
    return {
      checked: true,
      owned: getAddress(owner) === getAddress(badge.walletAddress),
      uriMatches: !badge.metadataUri || uri === badge.metadataUri,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // ownerOf reverts for burned (revoked) or unknown tokens.
    if (/revert|nonexistent|ERC721NonexistentToken/i.test(message)) return { checked: true, owned: false, uriMatches: false };
    return { checked: false, owned: false, uriMatches: false, error: 'Chain unreachable' };
  }
}
