import { NextRequest, NextResponse } from 'next/server';
import { supabaseServer, TABLES } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/cron/keepalive
 * Daily Vercel Cron job (see vercel.json). Runs one tiny real query so a
 * free-tier Supabase project is never paused for inactivity.
 * Vercel sends `Authorization: Bearer $CRON_SECRET` when CRON_SECRET is set.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { error } = await supabaseServer.from(TABLES.USERS).select('id', { head: true, count: 'exact' }).limit(1);
  if (error) {
    console.error('[keepalive] query failed:', error.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true, at: new Date().toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
}
