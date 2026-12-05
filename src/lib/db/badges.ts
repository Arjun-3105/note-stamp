import { supabaseServer, TABLES, mapDoc } from '@/lib/supabase-server';

export type BadgeType = 'micro' | 'skill' | 'master';
export type MintStatus = 'none' | 'pending' | 'submitted' | 'minted' | 'failed';

export interface Badge {
  $id: string;
  userId: string;
  type: BadgeType;
  title: string;
  skill: string;
  sourceId?: string;
  workspaceId?: string;
  evidenceIds: string;       // JSON stringified string[]
  componentBadgeIds?: string; // JSON stringified string[]
  score: number;
  tokenId?: string;
  txHash?: string;
  ipfsHash?: string;
  metadataUri?: string;
  mintedAt?: string;
  createdAt: string;
  idempotencyKey: string;
  mintStatus?: MintStatus;
  mintError?: string | null;
  walletAddress?: string | null;
  chainId?: number | null;
  contractAddress?: string | null;
  credentialHash?: string | null;
  mintRequestedAt?: string | null;
  revokedAt?: string | null;
  /** Signed raw transaction, kept so a dropped broadcast can be resent unchanged. Never sent to clients. */
  mintRawTx?: string | null;
}

/** A 'pending' claim older than this with no txHash was abandoned (crashed or timed-out request). */
export const STALE_PENDING_MS = 5 * 60_000;

export function isStalePending(badge: Pick<Badge, 'mintStatus' | 'txHash' | 'mintRequestedAt'>, now = Date.now()): boolean {
  if (badge.mintStatus !== 'pending' || badge.txHash) return false;
  if (!badge.mintRequestedAt) return true;
  return now - new Date(badge.mintRequestedAt).getTime() > STALE_PENDING_MS;
}

export interface CreateBadgeInput {
  userId: string;
  type: BadgeType;
  title: string;
  skill: string;
  sourceId?: string;
  workspaceId?: string;
  evidenceIds: string[];
  componentBadgeIds?: string[];
  score: number;
  idempotencyKey: string;
}

export async function createBadge(data: CreateBadgeInput): Promise<Badge> {
  const { data: doc, error } = await supabaseServer
    .from(TABLES.BADGES)
    .insert({
      userId: data.userId,
      type: data.type,
      title: data.title,
      skill: data.skill,
      sourceId: data.sourceId || null,
      workspaceId: data.workspaceId || null,
      evidenceIds: JSON.stringify(data.evidenceIds),
      componentBadgeIds: data.componentBadgeIds ? JSON.stringify(data.componentBadgeIds) : null,
      score: data.score,
      tokenId: null,
      txHash: null,
      ipfsHash: null,
      metadataUri: null,
      mintedAt: null,
      createdAt: new Date().toISOString(),
      idempotencyKey: data.idempotencyKey,
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create badge: ${error.message}`);
  return mapDoc<Badge>(doc);
}

/** Finds the badge minted by a transaction (used to resolve old /profile/nft/<txHash> links). */
export async function getBadgeIdByTxHash(txHash: string): Promise<string | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null;
  try {
    const { data } = await supabaseServer
      .from(TABLES.BADGES)
      .select('id')
      .eq('txHash', txHash.toLowerCase())
      .maybeSingle();
    return (data as { id?: string } | null)?.id ?? null;
  } catch {
    return null;
  }
}

export async function getBadge(badgeId: string): Promise<Badge | null> {
  try {
    const { data, error } = await supabaseServer
      .from(TABLES.BADGES)
      .select('*')
      .eq('id', badgeId)
      .maybeSingle();

    if (error || !data) return null;
    return mapDoc<Badge>(data);
  } catch {
    return null;
  }
}

export async function listBadgesByUser(userId: string, type?: BadgeType): Promise<Badge[]> {
  let query = supabaseServer
    .from(TABLES.BADGES)
    .select('*')
    .eq('userId', userId);

  if (type) {
    query = query.eq('type', type);
  }

  const { data, error } = await query.order('createdAt', { ascending: false });

  if (error || !data) return [];
  return mapDoc<Badge[]>(data);
}

export async function getBadgeByIdempotencyKey(idempotencyKey: string): Promise<Badge | null> {
  try {
    const { data, error } = await supabaseServer
      .from(TABLES.BADGES)
      .select('*')
      .eq('idempotencyKey', idempotencyKey)
      .maybeSingle();

    if (error || !data) return null;
    return mapDoc<Badge>(data);
  } catch {
    return null;
  }
}

/**
 * Atomically claim a badge for minting. Only one request can move a badge to
 * 'pending'; every other concurrent request gets null. A 'pending' claim that
 * never reached the broadcast step (no txHash) and is older than
 * STALE_PENDING_MS can be reclaimed, so a crashed request cannot lock a badge
 * forever. A row with a txHash is never reclaimed: that transaction may still be mined.
 */
export async function claimBadgeForMint(badgeId: string, userId: string): Promise<Badge | null> {
  const staleBefore = new Date(Date.now() - STALE_PENDING_MS).toISOString();
  const { data, error } = await supabaseServer
    .from(TABLES.BADGES)
    // A 'failed' row may carry the hash of a reverted or never-mined transaction; it is cleared here.
    .update({ mintStatus: 'pending', mintRequestedAt: new Date().toISOString(), mintError: null, mintRawTx: null, txHash: null })
    .eq('id', badgeId)
    .eq('userId', userId)
    .is('tokenId', null)
    .is('revokedAt', null)
    .or(`mintStatus.in.(none,failed),and(mintStatus.eq.pending,txHash.is.null,or(mintRequestedAt.is.null,mintRequestedAt.lt."${staleBefore}"))`)
    .select()
    .maybeSingle();
  if (error) {
    console.error('[badges] claim failed:', error.message);
    return null;
  }
  return data ? mapDoc<Badge>(data) : null;
}

/** Undo a claim that must not proceed (e.g. the plan cap was hit by a concurrent claim). */
export async function releaseBadgeClaim(badgeId: string, restoreStatus: 'none' | 'failed', mintError: string | null = null): Promise<void> {
  const { error } = await supabaseServer
    .from(TABLES.BADGES)
    .update({ mintStatus: restoreStatus, mintError })
    .eq('id', badgeId)
    .eq('mintStatus', 'pending')
    .is('txHash', null);
  if (error) console.error('[badges] release claim failed:', error.message);
}

export async function updateBadgeFields(badgeId: string, fields: Partial<Omit<Badge, '$id'>>): Promise<Badge> {
  const { data, error } = await supabaseServer
    .from(TABLES.BADGES)
    .update(fields)
    .eq('id', badgeId)
    .select()
    .single();
  if (error) throw new Error(`Failed to update badge: ${error.message}`);
  return mapDoc<Badge>(data);
}

/**
 * Badges that hold or used up a mint slot: claimed (pending), sent
 * (submitted) or minted. Counting 'pending' closes the race where two
 * concurrent requests both pass the cap check before either is submitted.
 */
export async function countMintedBadges(userId: string): Promise<number> {
  const { count, error } = await supabaseServer
    .from(TABLES.BADGES)
    .select('id', { count: 'exact', head: true })
    .eq('userId', userId)
    .in('mintStatus', ['pending', 'submitted', 'minted']);
  if (error) throw new Error(`Failed to count mints: ${error.message}`);
  return count ?? 0;
}

export function parseBadgeEvidenceIds(badge: Badge): string[] {
  try { return JSON.parse(badge.evidenceIds); } catch { return []; }
}

export function parseBadgeComponentIds(badge: Badge): string[] {
  try { return badge.componentBadgeIds ? JSON.parse(badge.componentBadgeIds) : []; }
  catch { return []; }
}
