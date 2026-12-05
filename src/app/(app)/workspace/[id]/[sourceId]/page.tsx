import { redirect } from 'next/navigation';

/**
 * Legacy study page. The learning workspace lives at /learn/[id]/[sourceId];
 * keep old links working by redirecting there.
 */
export default async function LegacySourcePage({
  params,
}: {
  params: Promise<{ id: string; sourceId: string }>;
}) {
  const { id, sourceId } = await params;
  redirect(`/learn/${id}/${sourceId}`);
}
