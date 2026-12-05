import { NextRequest, NextResponse } from 'next/server';
import { getPublicCredential } from '@/lib/credentials/public';

/**
 * GET /api/credentials/:id  (public)
 * Verification data for a credential. Never exposes the holder's account id
 * or email; the holder is identified by their (public) wallet only.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const credential = await getPublicCredential(id);
    if (!credential) return NextResponse.json({ error: 'Credential not found.' }, { status: 404 });
    return NextResponse.json(credential, {
      headers: { 'Cache-Control': 'public, max-age=120, s-maxage=300' },
    });
  } catch (e) {
    console.error('[credentials] lookup failed', e);
    return NextResponse.json({ error: 'Could not load this credential.' }, { status: 500 });
  }
}
