import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { getPublicCredential, type CredentialStatus } from '@/lib/credentials/public';
import { CheckCircle2, CircleAlert, CircleDashed, XCircle } from 'lucide-react';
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
    tone: 'text-success',
  },
  minted_unverified: {
    label: 'Minted (on-chain check unavailable)',
    detail: 'Notestamp recorded a confirmed mint, but the chain could not be checked just now. Use the explorer links to check it yourself.',
    tone: 'text-warn',
  },
  issued_off_chain: {
    label: 'Issued, not on-chain',
    detail: 'Notestamp issued this credential from a server-graded assessment. The holder has not minted it to a wallet.',
    tone: 'text-fg-2',
  },
  revoked: {
    label: 'Revoked',
    detail: 'This credential was revoked by the issuer and should no longer be relied on.',
    tone: 'text-danger',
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
  if (!cred) return { title: 'Credential not found · Notestamp' };
  const title = `${cred.title} · Notestamp credential`;
  const description = `${STATUS[cred.status].label}. Score ${cred.score ?? '—'}%, issued ${fmtDate(cred.issuedAt)}.`;
  return { title, description, openGraph: { title, description }, robots: { index: false } };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b border-line py-3 last:border-0 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="w-36 shrink-0 text-[13px] text-fg-3">{label}</dt>
      <dd className="min-w-0 break-all text-sm text-fg">{children}</dd>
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
      <main className="grid min-h-screen place-items-center bg-canvas px-6 text-fg">
        <div className="max-w-md space-y-3 text-center">
          <div className="mx-auto mb-4 grid size-10 place-items-center rounded-md border border-line bg-surface text-fg-3">
            <CircleAlert className="size-5" strokeWidth={1.75} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{failed ? 'Could not load this credential' : 'Credential not found'}</h1>
          <p className="text-sm text-fg-2">
            {failed
              ? 'Something went wrong while looking it up. Try again in a minute.'
              : 'Check that the link is complete. Verification links look like /verify/ followed by a long id.'}
          </p>
          <Link href="/" className="btn btn-secondary btn-sm mt-2">Go to Notestamp</Link>
        </div>
      </main>
    );
  }

  const status = STATUS[cred.status];
  const { quiz, repo } = cred.evidence;
  const chain = cred.chain;
  const metadataLink = ipfsGateway(chain.metadataUri);

  const StatusIcon =
    cred.status === 'verified_on_chain' ? CheckCircle2
    : cred.status === 'revoked' ? XCircle
    : cred.status === 'minted_unverified' ? CircleAlert
    : CircleDashed;
  const sectionTitle = 'mb-1 text-sm font-semibold text-fg';
  const link = 'text-accent-fg underline-offset-2 hover:underline';

  return (
    <main className="min-h-screen bg-canvas px-4 py-12 text-fg">
      <div className="mx-auto max-w-2xl">
        <div className="mb-10 flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold tracking-tight text-fg">Notestamp</Link>
          <span className="text-xs text-fg-3">Credential verification</span>
        </div>

        <header className="space-y-1">
          <h1 className="text-[22px] font-semibold tracking-tight">{cred.title.replace(/^Certified:\s*/, '')}</h1>
          {cred.skill && <p className="text-sm text-fg-2">{cred.skill}</p>}
        </header>

        <section className="mt-6 flex items-start gap-3 rounded-lg border border-line bg-surface p-4">
          <StatusIcon className={`mt-0.5 size-5 shrink-0 ${status.tone}`} strokeWidth={1.75} aria-hidden="true" />
          <div className="min-w-0">
            <p className={`text-sm font-semibold ${cred.status === 'verified_on_chain' ? 'text-fg' : status.tone}`}>{status.label}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-fg-2">{status.detail}</p>
            {cred.revokedAt && <p className="mt-1 text-[13px] text-danger">Revoked on {fmtDate(cred.revokedAt)}.</p>}
          </div>
        </section>

        <section className="mt-8">
          <h2 className={sectionTitle}>Credential</h2>
          <dl className="border-t border-line">
            <Row label="Score"><span className="tabular-nums">{cred.score != null ? `${cred.score}%` : '—'}</span></Row>
            <Row label="Issued"><span className="tabular-nums">{fmtDate(cred.issuedAt)}</span></Row>
            {cred.mintedAt && <Row label="Minted"><span className="tabular-nums">{fmtDate(cred.mintedAt)}</span></Row>}
            <Row label="Holder wallet">{cred.holderWallet ? <span className="inline-flex items-center gap-1.5"><span className="font-mono text-[13px]">{cred.holderWallet}</span><CopyButton value={cred.holderWallet} /></span> : <span className="text-fg-2">Not linked to a wallet</span>}</Row>
          </dl>
        </section>

        <section className="mt-8">
          <h2 className={sectionTitle}>Evidence</h2>
          <dl className="border-t border-line">
            {quiz ? (
              <Row label="Knowledge check">
                {quiz.score}% on {quiz.questionCount} questions, {fmtDate(quiz.takenAt)}
                {quiz.serverGraded ? ' · graded on the server' : ' · legacy attempt'}
              </Row>
            ) : (
              <Row label="Knowledge check"><span className="text-fg-2">No assessment record attached</span></Row>
            )}
            {repo && (
              <Row label="Practical project">
                <a href={repo.url} target="_blank" rel="noopener noreferrer nofollow" className={link}>{repo.url.replace(/^https:\/\/github\.com\//, '')}</a>
                {repo.commitSha && (
                  <>
                    {' at '}
                    <a href={`${repo.url}/tree/${repo.commitSha}`} target="_blank" rel="noopener noreferrer nofollow" className={`font-mono ${link}`}>{repo.commitSha.slice(0, 7)}</a>
                  </>
                )}
                {` · ${repo.score}% · ${fmtDate(repo.assessedAt)}`}
              </Row>
            )}
          </dl>
        </section>

        {chain.mintStatus !== 'none' && (
          <section className="mt-8">
            <h2 className={sectionTitle}>On-chain record</h2>
            <dl className="border-t border-line">
              <Row label="Network">{chain.chainName ?? '—'}</Row>
              <Row label="Contract">{chain.contractAddress ? <span className="inline-flex items-center gap-1.5"><span className="font-mono text-[13px]">{chain.contractAddress}</span><CopyButton value={chain.contractAddress} /></span> : '—'}</Row>
              <Row label="Token ID">
                {chain.tokenId ? (chain.tokenUrl ? <a href={chain.tokenUrl} target="_blank" rel="noopener noreferrer" className={`font-mono ${link}`}>#{chain.tokenId}</a> : <span className="font-mono">#{chain.tokenId}</span>) : <span className="text-fg-2">Pending</span>}
              </Row>
              <Row label="Transaction">
                {chain.txHash ? (
                  <span className="inline-flex items-center gap-1.5">
                    {chain.explorerUrl ? <a href={chain.explorerUrl} target="_blank" rel="noopener noreferrer" className={`font-mono text-[13px] ${link}`}>{chain.txHash.slice(0, 18)}…</a> : <span className="font-mono text-[13px]">{chain.txHash}</span>}
                    <CopyButton value={chain.txHash} />
                  </span>
                ) : '—'}
              </Row>
              {chain.metadataUri && (
                <Row label="Metadata">
                  {metadataLink ? <a href={metadataLink} target="_blank" rel="noopener noreferrer" className={link}>Open JSON</a> : <span className="text-fg-2">Embedded in the token</span>}
                </Row>
              )}
              {chain.credentialHash && (
                <Row label="Credential hash">
                  <span className="inline-flex items-start gap-1.5"><span className="font-mono text-xs leading-5 text-fg-2">{chain.credentialHash}</span><CopyButton value={chain.credentialHash} /></span>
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
              <p className="mt-3 text-xs leading-relaxed text-fg-3">
                The credential hash is the keccak-256 of the canonical credential JSON in the token metadata. Recompute it from the metadata to confirm the document was not altered.
              </p>
            )}
          </section>
        )}

        <div className="mt-10 flex flex-wrap items-center gap-2 border-t border-line pt-6">
          <CopyButton />
          <a href={`/api/credentials/${cred.id}`} className="btn btn-ghost btn-sm">Raw JSON</a>
        </div>
      </div>
    </main>
  );
}
