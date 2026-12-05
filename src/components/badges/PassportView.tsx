'use client';

import { ArrowUpRight, CheckCircle2 } from 'lucide-react';

export interface Badge {
  $id: string;
  userId: string;
  type: 'micro' | 'skill' | 'master';
  title: string;
  description: string;
  icon: string;
  evidence: any;
  tokenId?: string;
  txHash?: string;
  ipfsHash?: string;
  createdAt: string;
  mintedAt?: string;
  score?: number;
  mintStatus?: 'none' | 'pending' | 'submitted' | 'minted' | 'failed';
  mintError?: string | null;
  chainId?: number | null;
  contractAddress?: string | null;
  walletAddress?: string | null;
  credentialHash?: string | null;
  revokedAt?: string | null;
  explorerUrl?: string | null;
}

/** Mint state, treating legacy rows that only carry a tokenId as minted. */
export function badgeMintStatus(b: Badge): NonNullable<Badge['mintStatus']> {
  if (b.mintStatus && b.mintStatus !== 'none') return b.mintStatus;
  return b.tokenId ? 'minted' : 'none';
}

export interface PassportViewProps {
  badges: Badge[];
  userId: string;
  onMintClick?: (badge: Badge) => void;
  loading?: boolean;
}

export function PassportView({ badges, userId, onMintClick, loading }: PassportViewProps) {
  const microBadges = badges.filter(b => b.type === 'micro');
  const skillBadges = badges.filter(b => b.type === 'skill');
  const masterBadges = badges.filter(b => b.type === 'master');

  return (
    <div className="space-y-10">
      {/* Micro Badges */}
      <div>
        <h2 className="mb-4 text-base font-semibold tracking-tight text-fg">Micro Badges</h2>
        {microBadges.length === 0 ? (
          <div className="empty-state text-sm text-fg-2">
            <p>No micro badges earned yet</p>
            <p className="mt-1 text-xs text-fg-3">Earn these by completing individual sources</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {microBadges.map(badge => (
              <BadgeCard
                key={badge.$id}
                badge={badge}
                onMintClick={() => onMintClick?.(badge)}
                isMinted={badgeMintStatus(badge) === 'minted'}
              />
            ))}
          </div>
        )}
      </div>

      {/* Skill Badges */}
      <div>
        <h2 className="mb-4 text-base font-semibold tracking-tight text-fg">Skill Badges</h2>
        {skillBadges.length === 0 ? (
          <div className="empty-state text-sm text-fg-2">
            <p>No skill badges earned yet</p>
            <p className="mt-1 text-xs text-fg-3">Earn these by mastering a complete workspace</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {skillBadges.map(badge => (
              <BadgeCard
                key={badge.$id}
                badge={badge}
                onMintClick={() => onMintClick?.(badge)}
                isMinted={badgeMintStatus(badge) === 'minted'}
                size="lg"
              />
            ))}
          </div>
        )}
      </div>

      {/* Master Certificates */}
      <div>
        <h2 className="mb-4 text-base font-semibold tracking-tight text-fg">Master Certificates</h2>
        {masterBadges.length === 0 ? (
          <div className="empty-state text-sm text-fg-2">
            <p>No master certificates earned yet</p>
            <p className="mt-1 text-xs text-fg-3">Earn by completing your entire learning journey</p>
          </div>
        ) : (
          <div className="space-y-3">
            {masterBadges.map(badge => (
              <BadgeCard
                key={badge.$id}
                badge={badge}
                onMintClick={() => onMintClick?.(badge)}
                isMinted={badgeMintStatus(badge) === 'minted'}
                size="xl"
              />
            ))}
          </div>
        )}
      </div>

      {/* Stats */}
      <div className="rounded-lg border border-line bg-surface p-5">
        <h3 className="mb-4 text-sm font-semibold text-fg">Your progress</h3>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="stat-value">{microBadges.length}</p>
            <p className="mt-1 text-xs text-fg-3">Micro Badges</p>
          </div>
          <div>
            <p className="stat-value">{skillBadges.length}</p>
            <p className="mt-1 text-xs text-fg-3">Skill Badges</p>
          </div>
          <div>
            <p className="stat-value">{masterBadges.length}</p>
            <p className="mt-1 text-xs text-fg-3">Master Certificates</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface BadgeCardProps {
  badge: Badge;
  onMintClick?: () => void;
  isMinted?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function BadgeCard({
  badge,
  onMintClick,
  isMinted,
  size = 'md',
}: BadgeCardProps) {
  const sizeClasses = {
    sm: 'p-3',
    md: 'p-4',
    lg: 'p-5',
    xl: 'p-6',
  };

  const iconSizes = {
    sm: 'text-xl',
    md: 'text-2xl',
    lg: 'text-2xl',
    xl: 'text-3xl',
  };

  return (
    <div className={`relative flex flex-col rounded-lg border border-line bg-surface ${sizeClasses[size]}`}>
      <div className="flex items-start justify-between gap-3">
        <div className={`${iconSizes[size]} leading-none`}>{badge.icon}</div>
        {isMinted && (
          <span className="chip chip-success">
            <CheckCircle2 className="size-3" strokeWidth={2} />
            Verified
          </span>
        )}
      </div>

      <h3 className="mt-3 text-sm font-medium text-fg">{badge.title}</h3>
      {badge.createdAt && (
        <p className="mt-1 text-xs tabular-nums text-fg-3">
          Issued {new Date(badge.mintedAt || badge.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
        </p>
      )}
      <p className="mt-2 text-xs text-fg-2">{badge.description}</p>

      {size !== 'sm' && !isMinted && badge.type !== 'micro' && !badge.revokedAt && (
        <button
          onClick={onMintClick}
          className="btn btn-primary btn-sm mt-4 w-full"
        >
          Mint as NFT
        </button>
      )}

      {isMinted && size !== 'sm' && (
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 text-xs">
          <p className="font-mono text-fg-3">Token ID: {badge.tokenId?.slice(0, 8)}...</p>
          <div className="flex items-center gap-1">
            {badge.ipfsHash && (
              <a
                href={`https://ipfs.io/ipfs/${badge.ipfsHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm"
              >
                View on IPFS
              </a>
            )}
            <a href={`/verify/${badge.$id}`} className="btn btn-ghost btn-sm">
              Verify <ArrowUpRight strokeWidth={1.75} />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
