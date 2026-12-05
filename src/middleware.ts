import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/verify(.*)',
  '/api/credentials/(.*)', // public credential verification JSON
  '/api/webhooks/(.*)',    // Clerk + Stripe webhooks
  '/api/cron/(.*)',        // Vercel Cron (checks CRON_SECRET itself)
]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
  return NextResponse.next();
});

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico
     * - public files with extensions (e.g., .png, .jpg)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
