import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { getPublicCredential, type CredentialStatus } from '@/lib/credentials/public';
import { CopyButton } from './CopyButton';

// The route segment is named [tokenId] for old links; the value is the credential (badge) id.
type Params = Promise<{ tokenId: string }>;

export const revalidate = 120;

// generateMetadata and the page share one lookup (and one RPC check) per request.
const loadCredential = cache(getPublicCredential);

const STATUS: Record<CredentialStatus, { label: string; detail: string; tone: string }> = {
  verified_on_chain: {
    label: 'Verified on-chain',
    detail: 'The token exists on-chain, is held by the wallet below, and points to this credential’s metadata.',
    tone: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  minted_unverified: {
    label: 'Minted (on-chain check unavailable)',
    detail: 'LearnLoop recorded a confirmed mint, but the chain could not be checked just now. Use the explorer links to check it yourself.',
    tone: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
  },
  issued_off_chain: {
    label: 'Issued, not on-chain',
    detail: 'LearnLoop issued this credential from a server-graded assessment. The holder has not minted it to a wallet.',
    tone: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
  },
  revoked: {
    label: 'Revoked',
    detail: 'This credential was revoked by the issuer and should no longer be relied on.',
    tone: 'border-red-500/30 bg-red-500/10 text-red-300',
  },
};

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function ipfsGateway(uri: string | null): string | null {
  if (!uri) return null;
  if (uri.startsWith('ipfs://')) return `https://ipfs.io/ipfs/${uri.slice(7)}`;
  if (uri.startsWith('https://')) return uri;
  return null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { tokenId } = await params;
  const cred = await loadCredential(tokenId).catch(() => null);
  if (!cred) return { title: 'Credential not found · LearnLoop' };
  const title = `${cred.title} · LearnLoop credential`;
  const description = `${STATUS[cred.status].label}. Score ${cred.score ?? '—'}%, issued ${fmtDate(cred.issuedAt)}.`;
  return { title, description, openGraph: { title, description }, robots: { index: false } };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4 py-2 border-b border-white/5 last:border-0">
      <dt className="w-40 shrink-0 text-xs text-[#8A90A0]">{label}</dt>
      <dd className="text-sm text-[#E8E8EA] break-all">{children}</dd>
    </div>
  );
}

export default async function VerifyPage({ params }: { params: Params }) {
  const { tokenId } = await params;
  let cred = null;
  let failed = false;
  try {
    cred = await loadCredential(tokenId);
  } catch (e) {
    console.error('[verify] lookup failed', e);
    failed = true;
  }

  if (!cred) {
    return (
      <main className="min-h-screen bg-[#0B0D11] text-white grid place-items-center px-6">
        <div className="max-w-md text-center space-y-3">
          <h1 className="text-xl font-bold">{failed ? 'Could not load this credential' : 'Credential not found'}</h1>
          <p className="text-sm text-[#A2A8B5]">
            {failed
              ? 'Something went wrong while looking it up. Try again in a minute.'
              : 'Check that the link is complete. Verification links look like /verify/ followed by a long id.'}
          </p>
          <Link href="/" className="inline-block text-sm text-[#7C5CFF] underline">Go to LearnLoop</Link>
        </div>
      </main>
    );
  }

  const status = STATUS[cred.status];
  const { quiz, repo } = cred.evidence;
  const chain = cred.chain;
  const metadataLink = ipfsGateway(chain.metadataUri);

  return (
    <main className="min-h-screen bg-[#0B0D11] text-white px-4 py-12">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="text-center space-y-1">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#7C5CFF]">LearnLoop credential verification</p>
          <h1 className="text-2xl font-extrabold">{cred.title.replace(/^Certified:\s*/, '')}</h1>
          {cred.skill && <p className="text-sm text-[#A2A8B5]">{cred.skill}</p>}
        </header>

        <section className={`rounded-2xl border p-4 ${status.tone}`}>
          <p className="text-sm font-bold">{cred.status === 'verified_on_chain' ? '✓ ' : cred.status === 'revoked' ? '✗ ' : ''}{status.label}</p>
          <p className="mt-1 text-xs opacity-90">{status.detail}</p>
          {cred.revokedAt && <p className="mt-1 text-xs">Revoked on {fmtDate(cred.revokedAt)}.</p>}
        </section>

        <section className="rounded-2xl border border-[#252B36] bg-[#151922] p-5">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-[#8A90A0]">Credential</h2>
          <dl>
            <Row label="Score">{cred.score != null ? `${cred.score}%` : '—'}</Row>
            <Row label="Issued">{fmtDate(cred.issuedAt)}</Row>
            {cred.mintedAt && <Row label="Minted">{fmtDate(cred.mintedAt)}</Row>}
            <Row label="Holder wallet">{cred.holderWallet ? <span className="font-mono">{cred.holderWallet}</span> : 'Not linked to a wallet'}</Row>
          </dl>
        </section>

        <section className="rounded-2xl border border-[#252B36] bg-[#151922] p-5">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-[#8A90A0]">Evidence</h2>
          <dl>
            {quiz ? (
              <Row label="Knowledge check">
                {quiz.score}% on {quiz.questionCount} questions, {fmtDate(quiz.takenAt)}
                {quiz.serverGraded ? ' · graded on the server' : ' · legacy attempt'}
              </Row>
            ) : (
              <Row label="Knowledge check">No assessment record attached</Row>
            )}
            {repo && (
              <Row label="Practical project">
                <a href={repo.url} target="_blank" rel="noopener noreferrer nofollow" className="text-[#9F8BFF] underline">{repo.url.replace(/^https:\/\/github\.com\//, '')}</a>
                {repo.commitSha && (
                  <>
                    {' at '}
                    <a href={`${repo.url}/tree/${repo.commitSha}`} target="_blank" rel="noopener noreferrer nofollow" className="font-mono text-[#9F8BFF] underline">{repo.commitSha.slice(0, 7)}</a>
                  </>
                )}
                {` · ${repo.score}% · ${fmtDate(repo.assessedAt)}`}
              </Row>
            )}
          </dl>
        </section>

        {chain.mintStatus !== 'none' && (
          <section className="rounded-2xl border border-[#252B36] bg-[#151922] p-5">
            <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-[#8A90A0]">On-chain record</h2>
            <dl>
              <Row label="Network">{chain.chainName ?? '—'}</Row>
              <Row label="Contract">{chain.contractAddress ? <span className="font-mono">{chain.contractAddress}</span> : '—'}</Row>
              <Row label="Token ID">
                {chain.tokenId ? (chain.tokenUrl ? <a href={chain.tokenUrl} target="_blank" rel="noopener noreferrer" className="text-[#9F8BFF] underline">#{chain.tokenId}</a> : `#${chain.tokenId}`) : 'Pending'}
              </Row>
              <Row label="Transaction">
                {chain.txHash ? (chain.explorerUrl ? <a href={chain.explorerUrl} target="_blank" rel="noopener noreferrer" className="font-mono text-[#9F8BFF] underline">{chain.txHash.slice(0, 18)}…</a> : <span className="font-mono">{chain.txHash}</span>) : '—'}
              </Row>
              {chain.metadataUri && (
                <Row label="Metadata">
                  {metadataLink ? <a href={metadataLink} target="_blank" rel="noopener noreferrer" className="text-[#9F8BFF] underline">Open JSON</a> : 'Embedded in the token'}
                </Row>
              )}
              {chain.credentialHash && (
                <Row label="Credential hash">
                  <span className="font-mono text-xs">{chain.credentialHash}</span>
                </Row>
              )}
              {chain.onChainCheck.checked && (
                <Row label="Live check">
                  {chain.onChainCheck.owned ? 'Token held by the wallet above' : 'Token not held by the wallet above'}
                  {' · '}
                  {chain.onChainCheck.uriMatches ? 'metadata matches' : 'metadata does not match'}
                </Row>
              )}
            </dl>
            {chain.credentialHash && (
              <p className="mt-3 text-[11px] text-[#8A90A0]">
                The credential hash is the keccak-256 of the canonical credential JSON in the token metadata. Recompute it from the metadata to confirm the document was not altered.
              </p>
            )}
          </section>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3">
          <CopyButton />
          <a href={`/api/credentials/${cred.id}`} className="text-xs text-[#A2A8B5] underline">Raw JSON</a>
        </div>
      </div>
    </main>
  );
}
