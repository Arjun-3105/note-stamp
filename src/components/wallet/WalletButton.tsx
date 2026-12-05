"use client";

import { useState } from "react";
import { Check, Copy, LogOut, Wallet } from "lucide-react";
import { useWallet, TARGET_CHAIN_ID } from "@/hooks/useWallet";

const CHAIN_LABELS: Record<number, string> = { 1: "Ethereum", 11155111: "Sepolia", 137: "Polygon", 80002: "Amoy", 8453: "Base", 84532: "Base Sepolia" };
const CHAIN_LABEL = CHAIN_LABELS[TARGET_CHAIN_ID] ?? `Chain ${TARGET_CHAIN_ID}`;
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";

function truncateAddr(addr: string) {
  if (!addr) return "";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

type Variant = "header" | "hero" | "compact" | "card";

/** Connected-state container sizing per variant. */
const variantStyles: Record<Variant, string> = {
  header: "h-8 px-2.5 rounded-sm text-[13px] font-medium",
  hero: "h-10 px-3 rounded-sm text-sm font-medium",
  compact: "h-7 px-2 rounded-sm text-xs font-medium max-w-full",
  card: "h-9 px-3 rounded-sm text-[13px] font-medium w-full",
};

/** Connect-button classes per variant (uses the global .btn system). */
const connectStyles: Record<Variant, string> = {
  header: "btn btn-secondary btn-sm",
  hero: "btn btn-primary btn-lg",
  compact: "btn btn-secondary btn-sm",
  card: "btn btn-secondary w-full",
};

export function WalletButton({
  variant = "header",
  labelConnected = "",
  labelConnect = "Connect Wallet",
  className = "",
  showAddress = true,
}: {
  variant?: Variant;
  labelConnected?: string;
  labelConnect?: string;
  className?: string;
  showAddress?: boolean;
}) {
  const {
    walletAddress,
    connecting,
    walletOptions,
    selectedWallet,
    setSelectedWallet,
    connectWallet,
    disconnectWallet,
    error,
    isLinkedToConnected,
    linking,
    linkWallet,
  } = useWallet();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const isConnected = !!walletAddress && /^0x[a-fA-F0-9]{40}$/.test(walletAddress);

  const copy = async () => {
    if (!walletAddress) return;
    try {
      await navigator.clipboard.writeText(walletAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {}
  };

  if (isConnected && showAddress) {
    return (
      <>
        <div
          className={`inline-flex min-w-0 items-center gap-1.5 border border-line bg-raised text-fg ${variantStyles[variant]} ${className}`}
        >
          <span className="size-1.5 shrink-0 rounded-full bg-success" />
          <span className="min-w-0 truncate font-mono" title={walletAddress}>
            {labelConnected || truncateAddr(walletAddress)}
          </span>
          {isLinkedToConnected ? (
            <span className="chip chip-success shrink-0" title="Ownership verified by signature">Verified</span>
          ) : (
            <button
              onClick={() => { void linkWallet(); }}
              disabled={linking}
              className="btn btn-primary h-5 shrink-0 rounded-sm px-1.5 text-[11px]"
              title="Sign a message (no gas) to prove you own this wallet"
            >
              {linking ? "Signing…" : "Verify"}
            </button>
          )}
          <button
            onClick={copy}
            className="ml-auto grid size-5 shrink-0 place-items-center rounded-sm text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg"
            aria-label="Copy address"
            title={copied ? "Copied" : "Copy"}
          >
            {copied ? <Check className="size-3 text-success" strokeWidth={2} /> : <Copy className="size-3" strokeWidth={1.75} />}
          </button>
          <button
            onClick={disconnectWallet}
            className="grid size-5 shrink-0 place-items-center rounded-sm text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg"
            aria-label="Disconnect"
            title="Disconnect"
          >
            <LogOut className="size-3" strokeWidth={1.75} />
          </button>
        </div>
        {error && <p className="mt-1 text-xs text-warn">{error}</p>}
      </>
    );
  }

  if (isConnected && !showAddress) {
    return (
      <div className={`inline-flex items-center gap-1.5 border border-line bg-raised font-mono text-fg-2 ${variantStyles[variant]} ${className}`}>
        <span className="size-1.5 rounded-full bg-success" />
        {truncateAddr(walletAddress)}
      </div>
    );
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={connecting}
        className={`${connectStyles[variant]} ${className}`}
      >
        {connecting ? (
          <>
            <span className="spinner size-3.5!" />
            Connecting…
          </>
        ) : (
          <>
            <Wallet strokeWidth={1.75} />
            {labelConnect}
          </>
        )}
      </button>
      <WalletConnectModal
        open={open}
        onClose={() => setOpen(false)}
        walletOptions={walletOptions}
        selectedWallet={selectedWallet}
        setSelectedWallet={setSelectedWallet}
        connectWallet={connectWallet}
        connecting={connecting}
        error={error}
      />
    </>
  );
}

export function WalletBadge({ className = "" }: { className?: string }) {
  const { walletAddress } = useWallet();
  const isConnected = !!walletAddress && /^0x[a-fA-F0-9]{40}$/.test(walletAddress);
  if (!isConnected) return null;
  return (
    <span className={`chip gap-1.5 ${className}`}>
      <span className="size-1.5 rounded-full bg-success" />
      {truncateAddr(walletAddress)} • {CHAIN_LABEL}
    </span>
  );
}

export function WalletInlineStatus() {
  const { walletAddress, connecting, isLinkedToConnected } = useWallet();
  if (connecting) return <span className="text-xs text-fg-3">Connecting wallet…</span>;
  if (walletAddress && /^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-2">
        <span className="h-1.5 w-1.5 rounded-full bg-success" />
        {truncateAddr(walletAddress)} {isLinkedToConnected ? "verified" : "connected"}
      </span>
    );
  }
  return <span className="text-xs text-fg-3">No wallet linked</span>;
}
