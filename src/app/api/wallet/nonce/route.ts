import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getAddress, isAddress } from 'ethers';
import { issueNonce } from '@/lib/credentials/wallet-session';
import { buildLinkMessage } from '@/lib/credentials/wallet-auth';

/**
 * GET /api/wallet/nonce?address=0x...
 * Returns the exact message the wallet must sign to prove ownership.
 */
export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const address = req.nextUrl.searchParams.get('address') || '';
  if (!isAddress(address)) return NextResponse.json({ error: 'A valid wallet address is required.' }, { status: 400 });
  try {
    const ctx = await issueNonce(userId);
    return NextResponse.json(
      { message: buildLinkMessage(ctx, getAddress(address)), issuedAt: ctx.issuedAt, expiresAt: ctx.expiresAt, chainId: ctx.chainId },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[wallet/nonce]', err);
    return NextResponse.json({ error: 'Could not start wallet verification.' }, { status: 500 });
  }
}
