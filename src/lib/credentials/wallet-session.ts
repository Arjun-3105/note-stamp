/** Nonce storage and message context for wallet linking. */
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import { configuredChainId } from '@/lib/credentials/chain';
import { NONCE_TTL_MS, newNonce, type LinkMessageInput } from '@/lib/credentials/wallet-auth';

function appOrigin(): URL {
  try {
    return new URL(process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'http://localhost:3000');
  } catch {
    return new URL('http://localhost:3000');
  }
}

export async function issueNonce(userId: string): Promise<LinkMessageInput> {
  const now = new Date();
  const expires = new Date(now.getTime() + NONCE_TTL_MS);
  const nonce = newNonce();
  const { error } = await supabaseServer
    .from(TABLES.WALLET_NONCES)
    .upsert({ userId, nonce, expiresAt: expires.toISOString() }, { onConflict: 'userId' });
  if (error) throw new Error(`Failed to issue nonce: ${error.message}`);
  const origin = appOrigin();
  return {
    domain: origin.host,
    uri: origin.origin,
    chainId: configuredChainId(),
    nonce,
    issuedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  };
}

/** Read and delete the user's nonce (single use). Null if missing or expired. */
export async function consumeNonce(userId: string): Promise<{ nonce: string; expiresAt: string } | null> {
  const { data } = await supabaseServer
    .from(TABLES.WALLET_NONCES)
    .delete()
    .eq('userId', userId)
    .select('nonce, expiresAt')
    .maybeSingle();
  if (!data || new Date(data.expiresAt).getTime() < Date.now()) return null;
  return data;
}

export function messageContext(nonce: string, issuedAt: string, expiresAt: string): LinkMessageInput {
  const origin = appOrigin();
  return { domain: origin.host, uri: origin.origin, chainId: configuredChainId(), nonce, issuedAt, expiresAt };
}
