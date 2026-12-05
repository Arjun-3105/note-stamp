"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

type InjectedProvider = {
  isMetaMask?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

type EthereumLike = InjectedProvider & { providers?: InjectedProvider[] };

export function walletProviderName(provider: InjectedProvider): string {
  if (provider.isRabby) return "Rabby";
  if (provider.isCoinbaseWallet) return "Coinbase Wallet";
  if (provider.isMetaMask) return "MetaMask";
  return "Injected Wallet";
}

export const TARGET_CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID) || 11155111;

/* ── Shared store: every component using the hook sees the same wallet ── */

interface WalletState {
  walletAddress: string;
  connecting: boolean;
  walletOptions: InjectedProvider[];
  selectedWallet: string;
  error: string;
  /** Wallet saved on the account after a signature proof (server truth). */
  linkedWallet: string | null;
  walletVerified: boolean;
  linking: boolean;
  detected: boolean;
}

let state: WalletState = {
  walletAddress: "",
  connecting: false,
  walletOptions: [],
  selectedWallet: "0",
  error: "",
  linkedWallet: null,
  walletVerified: false,
  linking: false,
  detected: false,
};
const listeners = new Set<() => void>();
const setState = (patch: Partial<WalletState>) => {
  state = { ...state, ...patch };
  listeners.forEach(l => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const SERVER_STATE = state;

let initialized = false;
let linkedFetched = false;

function initDetection() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  const savedWalletIndex = window.localStorage.getItem("learnloop_wallet_index") || "0";
  setState({ selectedWallet: savedWalletIndex });

  const eagerConnect = async (providers: InjectedProvider[]) => {
    const provider = providers[Number(savedWalletIndex)] || providers[0];
    if (!provider) return;
    try {
      // eth_accounts never prompts; it only returns already-authorised accounts.
      const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
      setState({ walletAddress: Array.isArray(accounts) && accounts[0] ? accounts[0] : "" });
    } catch {}
  };

  const detect = () => {
    const ethereum = (window as Window & { ethereum?: EthereumLike }).ethereum;
    if (!ethereum) return false;
    const providers = ethereum.providers && ethereum.providers.length > 0 ? ethereum.providers : [ethereum];
    setState({ walletOptions: providers, detected: true });
    void eagerConnect(providers);
    return true;
  };

  if (!detect()) {
    // Extensions inject shortly after load. Stop looking after ~10 seconds.
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (detect() || tries >= 20) {
        window.clearInterval(timer);
        setState({ detected: true });
      }
    }, 500);
  }
}

async function fetchLinked() {
  try {
    const res = await fetch("/api/wallet", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setState({ linkedWallet: data.wallet ?? null, walletVerified: Boolean(data.verified) });
  } catch {}
}

export function useWallet() {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);

  useEffect(() => {
    initDetection();
    if (!linkedFetched) {
      linkedFetched = true;
      void fetchLinked();
    }
  }, []);

  const activeProvider = useMemo(() => {
    const idx = Number(snapshot.selectedWallet);
    const opts = snapshot.walletOptions;
    if (Number.isNaN(idx) || idx < 0 || idx >= opts.length) return opts[0];
    return opts[idx];
  }, [snapshot.selectedWallet, snapshot.walletOptions]);

  useEffect(() => {
    if (!activeProvider?.on || !activeProvider?.removeListener) return;
    const onAccountsChanged = (accountsValue: unknown) => {
      const accounts = Array.isArray(accountsValue) ? (accountsValue as string[]) : [];
      setState({ walletAddress: accounts[0] || "" });
    };
    activeProvider.on("accountsChanged", onAccountsChanged);
    return () => activeProvider.removeListener?.("accountsChanged", onAccountsChanged);
  }, [activeProvider]);

  const setSelectedWallet = useCallback((value: string) => setState({ selectedWallet: value }), []);

  const connectWallet = useCallback(async (providerIndex?: number) => {
    try {
      setState({ connecting: true, error: "" });
      const idx = providerIndex !== undefined ? providerIndex : Number(state.selectedWallet);
      const provider = state.walletOptions[idx] ?? state.walletOptions[0];
      if (!provider) {
        setState({ error: "No wallet extension found. Install MetaMask, Rabby, or Coinbase Wallet." });
        return;
      }
      const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
      if (Array.isArray(accounts) && accounts[0]) {
        setState({ walletAddress: accounts[0], selectedWallet: String(idx) });
        window.localStorage.setItem("learnloop_wallet_index", String(idx));
      }
    } catch (err) {
      const code = (err as { code?: number })?.code;
      setState({ error: code === 4001 ? "Connection request was rejected in the wallet." : "Wallet connection failed." });
    } finally {
      setState({ connecting: false });
    }
  }, []);

  const disconnectWallet = useCallback(() => {
    // Injected wallets cannot be disconnected programmatically; forget locally.
    setState({ walletAddress: "", error: "" });
  }, []);

  /** Ask the wallet to switch to the credential chain if it is elsewhere. */
  const ensureChain = useCallback(async (): Promise<boolean> => {
    const provider = activeProvider;
    if (!provider) return false;
    try {
      const current = Number(await provider.request({ method: "eth_chainId" }));
      if (current === TARGET_CHAIN_ID) return true;
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${TARGET_CHAIN_ID.toString(16)}` }] });
      return true;
    } catch {
      setState({ error: `Switch your wallet to chain ${TARGET_CHAIN_ID} to continue.` });
      return false;
    }
  }, [activeProvider]);

  /**
   * Prove ownership of the connected wallet by signing a one-time message,
   * then save it on the account. Credentials are only minted to this wallet.
   */
  const linkWallet = useCallback(async (): Promise<boolean> => {
    const provider = activeProvider;
    const address = state.walletAddress;
    if (!provider || !/^0x[a-fA-F0-9]{40}$/.test(address)) {
      setState({ error: "Connect a wallet first." });
      return false;
    }
    setState({ linking: true, error: "" });
    try {
      const nonceRes = await fetch(`/api/wallet/nonce?address=${encodeURIComponent(address)}`, { cache: "no-store" });
      const nonce = await nonceRes.json();
      if (!nonceRes.ok) throw new Error(nonce.error || "Could not start verification.");

      const signature = (await provider.request({ method: "personal_sign", params: [nonce.message, address] })) as string;

      const linkRes = await fetch("/api/wallet/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, signature, issuedAt: nonce.issuedAt, expiresAt: nonce.expiresAt }),
      });
      const linked = await linkRes.json();
      if (!linkRes.ok) throw new Error(linked.error || "Verification failed.");
      setState({ linkedWallet: linked.wallet, walletVerified: true });
      return true;
    } catch (err) {
      const code = (err as { code?: number })?.code;
      setState({ error: code === 4001 ? "Signature request was rejected in the wallet." : err instanceof Error ? err.message : "Verification failed." });
      return false;
    } finally {
      setState({ linking: false });
    }
  }, [activeProvider]);

  const unlinkWallet = useCallback(async () => {
    const res = await fetch("/api/wallet/link", { method: "DELETE" });
    if (res.ok) setState({ linkedWallet: null, walletVerified: false });
  }, []);

  const isLinkedToConnected = Boolean(
    snapshot.linkedWallet && snapshot.walletAddress && snapshot.linkedWallet.toLowerCase() === snapshot.walletAddress.toLowerCase()
  );

  return {
    walletAddress: snapshot.walletAddress,
    connecting: snapshot.connecting,
    walletOptions: snapshot.walletOptions,
    selectedWallet: snapshot.selectedWallet,
    setSelectedWallet,
    connectWallet,
    disconnectWallet,
    error: snapshot.error,
    linkedWallet: snapshot.linkedWallet,
    walletVerified: snapshot.walletVerified,
    isLinkedToConnected,
    linking: snapshot.linking,
    linkWallet,
    unlinkWallet,
    ensureChain,
    refreshLinked: fetchLinked,
    detected: snapshot.detected,
  };
}
