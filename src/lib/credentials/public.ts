/** Public, holder-safe view of a credential, shared by the API and the verify page. */
import { getBadge, parseBadgeEvidenceIds } from '@/lib/db/badges';
import { getQuizAttempt, getBestRepoAssessment } from '@/lib/db/quizzes';
import { verifyOnChain } from '@/lib/credentials/mint';
import { chainName, explorerTxUrl, explorerTokenUrl, shortAddress } from '@/lib/credentials/chain';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CredentialStatus = 'revoked' | 'verified_on_chain' | 'minted_unverified' | 'issued_off_chain';

export interface PublicCredential {
  id: string;
  status: CredentialStatus;
  title: string;
  skill: string | null;
  type: string;
  score: number | null;
  issuedAt: string;
  mintedAt: string | null;
  revokedAt: string | null;
  holder: string | null;
  holderWallet: string | null;
  evidence: {
    quiz?: { score: number; questionCount: number; takenAt: string; serverGraded: boolean };
    repo?: { url: string; commitSha: string | null; score: number; assessedAt: string } | null;
  };
  chain: {
    mintStatus: string;
    chainId: number | null;
    chainName: string | null;
    contractAddress: string | null;
    tokenId: string | null;
    txHash: string | null;
    metadataUri: string | null;
    credentialHash: string | null;
    explorerUrl: string | null;
    tokenUrl: string | null;
    onChainCheck: { checked: boolean; owned: boolean; uriMatches: boolean };
  };
}

export function isCredentialId(id: string): boolean {
  return UUID.test(id);
}

/**
 * Loads a credential for public display. It never exposes the holder's account
 * id, name or email: the holder is identified only by their public wallet.
 */
export async function getPublicCredential(id: string): Promise<PublicCredential | null> {
  if (!isCredentialId(id)) return null;
  const badge = await getBadge(id);
  if (!badge) return null;

  let evidence: PublicCredential['evidence'] = {};
  for (const attemptId of parseBadgeEvidenceIds(badge)) {
    const attempt = await getQuizAttempt(attemptId);
    if (!attempt || attempt.userId !== badge.userId) continue;
    const quizId = (attempt as unknown as { quizId?: string | null }).quizId ?? null;
    let questionCount = 0;
    try {
      questionCount = (JSON.parse(attempt.questions) as unknown[]).length;
    } catch {}
    const repo = quizId ? await getBestRepoAssessment(quizId, badge.userId) : null;
    evidence = {
      quiz: { score: attempt.score, questionCount, takenAt: attempt.takenAt, serverGraded: Boolean(quizId) },
      repo: repo?.passed
        ? { url: repo.repoUrl, commitSha: repo.commitSha ?? null, score: repo.score, assessedAt: repo.createdAt }
        : null,
    };
    break;
  }

  const mintStatus = badge.mintStatus ?? (badge.tokenId ? 'minted' : 'none');
  const onChain =
    mintStatus === 'minted' && !badge.revokedAt
      ? await verifyOnChain(badge)
      : { checked: false, owned: false, uriMatches: false };

  const status: CredentialStatus = badge.revokedAt
    ? 'revoked'
    : onChain.checked && onChain.owned && onChain.uriMatches
      ? 'verified_on_chain'
      : mintStatus === 'minted'
        ? 'minted_unverified'
        : 'issued_off_chain';

  return {
    id: badge.$id,
    status,
    title: badge.title,
    skill: badge.skill ?? null,
    type: badge.type,
    score: badge.score ?? null,
    issuedAt: badge.createdAt,
    mintedAt: badge.mintedAt ?? null,
    revokedAt: badge.revokedAt ?? null,
    holder: badge.walletAddress ? shortAddress(badge.walletAddress) : null,
    holderWallet: badge.walletAddress ?? null,
    evidence,
    chain: {
      mintStatus,
      chainId: badge.chainId ?? null,
      chainName: badge.chainId ? chainName(badge.chainId) : null,
      contractAddress: badge.contractAddress ?? null,
      tokenId: badge.tokenId ?? null,
      txHash: badge.txHash ?? null,
      metadataUri: badge.metadataUri ?? null,
      credentialHash: badge.credentialHash ?? null,
      explorerUrl: explorerTxUrl(badge.txHash, badge.chainId),
      tokenUrl: explorerTokenUrl(badge.contractAddress, badge.tokenId, badge.chainId),
      onChainCheck: onChain,
    },
  };
}
