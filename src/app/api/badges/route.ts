import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { listBadgesByUser, type BadgeType } from '@/lib/db/badges';
import { explorerTxUrl } from '@/lib/credentials/chain';

const TYPES = new Set(['micro', 'skill', 'master']);

/**
 * GET /api/badges
 * List the signed-in user's badges. Badges are only ever created by the
 * server after a graded assessment; there is deliberately no POST.
 */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const typeParam = req.nextUrl.searchParams.get('type');
    const type = typeParam && TYPES.has(typeParam) ? (typeParam as BadgeType) : undefined;
    const badges = (await listBadgesByUser(userId, type)).map(({ mintRawTx: _raw, ...b }) => ({
      ...b,
      mintStatus: b.mintStatus ?? (b.tokenId ? 'minted' : 'none'),
      explorerUrl: explorerTxUrl(b.txHash, b.chainId),
    }));

    return NextResponse.json({ badges, count: badges.length });
  } catch (error) {
    console.error('[badges] List error:', error);
    return NextResponse.json({ error: 'Failed to list badges' }, { status: 500 });
  }
}
