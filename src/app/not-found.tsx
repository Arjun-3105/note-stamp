import Link from "next/link";
import { ArrowLeft, FileQuestion } from "lucide-react";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
      <div className="mb-6 grid size-10 place-items-center rounded-md border border-line bg-surface text-fg-3">
        <FileQuestion className="size-5" strokeWidth={1.75} />
      </div>

      <p className="mb-2 font-mono text-xs tabular-nums text-fg-3">404</p>
      <h1 className="mb-2 text-[22px] font-semibold tracking-tight text-fg">Page not found</h1>
      <p className="mb-8 max-w-sm text-sm leading-relaxed text-fg-2">
        The page you&apos;re looking for doesn&apos;t exist or was moved.
      </p>

      <div className="flex flex-col items-center gap-2 sm:flex-row">
        <Link href="/dashboard" className="btn btn-primary">
          Start Learning
        </Link>
        <Link href="/" className="btn btn-ghost">
          <ArrowLeft strokeWidth={1.75} />
          Back to Home
        </Link>
      </div>
    </div>
  );
}
