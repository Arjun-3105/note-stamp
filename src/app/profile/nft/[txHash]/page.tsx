import { redirect } from 'next/navigation';
import { getBadgeIdByTxHash } from '@/lib/db/badges';
import { isCredentialId } from '@/lib/credentials/public';

/**
 * Legacy route. Old links pointed here with a transaction hash and rendered
 * data from localStorage. Credentials now live at /verify/<credentialId>.
 */
export default async function LegacyNftPage({ params }: { params: Promise<{ txHash: string }> }) {
  const { txHash } = await params;
  if (isCredentialId(txHash)) redirect(`/verify/${txHash}`);
  const badgeId = await getBadgeIdByTxHash(txHash);
  redirect(badgeId ? `/verify/${badgeId}` : '/passport');
}
