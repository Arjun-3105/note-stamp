import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { requestMint, refreshMintStatus, MintError } from '@/lib/credentials/mint';

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorResponse(err: unknown) {
  if (err instanceof MintError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  console.error('[badges/mint]', err);
  return NextResponse.json({ error: 'Minting failed. Please retry.', code: 'INTERNAL' }, { status: 500 });
}

/**
 * POST /api/badges/:badgeId/mint
 * Submit the on-chain mint for a server-verified credential. Returns at once
 * with mintStatus 'submitted'; poll GET for confirmation.
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ badgeId: string }> }) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { badgeId } = await params;
  if (!UUID.test(badgeId)) return NextResponse.json({ error: 'Credential not found.' }, { status: 404 });
  try {
    return NextResponse.json(await requestMint(badgeId, userId), { status: 202 });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * GET /api/badges/:badgeId/mint
 * Current mint state. While 'submitted', checks the transaction receipt and
 * records the real token id once it is mined.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ badgeId: string }> }) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { badgeId } = await params;
  if (!UUID.test(badgeId)) return NextResponse.json({ error: 'Credential not found.' }, { status: 404 });
  try {
    return NextResponse.json(await refreshMintStatus(badgeId, userId), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return errorResponse(err);
  }
}
