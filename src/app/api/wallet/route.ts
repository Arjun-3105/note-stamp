import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getUser } from '@/lib/db/users';
import { configuredChainId, chainName } from '@/lib/credentials/chain';

/** GET /api/wallet — the signed-in user's linked wallet. */
export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = await getUser(userId);
  const chainId = configuredChainId();
  return NextResponse.json(
    {
      wallet: user?.wallet ?? null,
      verified: Boolean(user?.wallet && user.walletVerifiedAt),
      verifiedAt: user?.walletVerifiedAt ?? null,
      chainId,
      chainName: chainName(chainId),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
