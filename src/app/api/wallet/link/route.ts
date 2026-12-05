import { NextRequest, NextResponse } from 'next/server';
import { auth, currentUser } from '@clerk/nextjs/server';
import { getAddress } from 'ethers';
import { z } from 'zod';
import { consumeNonce, messageContext } from '@/lib/credentials/wallet-session';
import { verifyLinkSignature } from '@/lib/credentials/wallet-auth';
import { createUser, getUser, setVerifiedWallet } from '@/lib/db/users';

const BodySchema = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  signature: z.string().regex(/^0x[0-9a-fA-F]{130,}$/),
  issuedAt: z.string().min(10),
  expiresAt: z.string().min(10),
});

async function ensureUserRow(userId: string) {
  if (await getUser(userId)) return;
  const clerk = await currentUser();
  const email = clerk?.primaryEmailAddress?.emailAddress || clerk?.emailAddresses?.[0]?.emailAddress || `${userId}@users.invalid`;
  await createUser({ userId, email }).catch(() => {});
}

/** POST /api/wallet/link — verify the signed message and save the wallet. */
export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid signature payload.' }, { status: 400 });
  const { address, signature, issuedAt, expiresAt } = parsed.data;

  const stored = await consumeNonce(userId);
  // The nonce comes from the server; the timestamps must be the ones the
  // server issued alongside it (checked by value, since Postgres reformats them).
  if (!stored || new Date(stored.expiresAt).getTime() !== new Date(expiresAt).getTime()) {
    return NextResponse.json({ error: 'The verification request expired. Please try again.' }, { status: 400 });
  }
  const ctx = messageContext(stored.nonce, issuedAt, expiresAt);
  if (!verifyLinkSignature(ctx, address, signature)) {
    return NextResponse.json({ error: 'Signature does not match this wallet.' }, { status: 400 });
  }

  try {
    await ensureUserRow(userId);
    const wallet = getAddress(address);
    await setVerifiedWallet(userId, wallet);
    return NextResponse.json({ wallet, verified: true });
  } catch (err) {
    console.error('[wallet/link]', err);
    return NextResponse.json({ error: 'Could not save the wallet.' }, { status: 500 });
  }
}

/** DELETE /api/wallet/link — unlink the wallet. Existing credentials stay valid. */
export async function DELETE() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await setVerifiedWallet(userId, null);
    return NextResponse.json({ wallet: null, verified: false });
  } catch {
    return NextResponse.json({ error: 'Could not unlink the wallet.' }, { status: 500 });
  }
}
