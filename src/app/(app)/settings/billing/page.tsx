"use client";
import React, { useState } from "react";
import { usePlan } from "@/hooks/usePlan";
import { motion } from "framer-motion";
import Link from "next/link";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { Check, CheckCircle2 } from "lucide-react";

const FREE_FEATURES = [
  "1 workspace",
  "20 AI generations / mo",
  "50 assistant messages / mo",
  "2 PDF uploads / mo",
  "1 badge mint",
  "3 sources per workspace",
];
const PRO_FEATURES = [
  "Unlimited workspaces",
  "1,000 AI generations / mo",
  "2,500 assistant messages / mo",
  "100 PDF uploads / mo",
  "50 badge mints",
  "20 sources per workspace",
  "Advanced AI models (Claude Sonnet)",
  "Priority support",
];

export default function BillingPage() {
  const { plan, isLoading: loading } = usePlan();
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);

  const handleUpgrade = async () => {
    setCheckoutLoading(true);
    try {
      const res = await fetch("/api/stripe/checkout", { method: "POST" });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
    } catch {
      // handle error
    } finally {
      setCheckoutLoading(false);
    }
  };

  const handleManage = async () => {
    setPortalLoading(true);
    try {
      const res = await fetch("/api/stripe/portal", { method: "POST" });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
    } catch {
    } finally {
      setPortalLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="page-container flex min-h-[300px] items-center justify-center">
        <div className="spinner" />
      </div>
    );
  }

  return (
    <div className="page-container max-w-3xl!">
      <SettingsTabs />
      <motion.div className="mb-8" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <h1 className="text-[22px] font-semibold tracking-tight text-fg">Billing &amp; Plans</h1>
        <p className="mt-1 text-sm text-fg-2">Your current plan and available upgrades.</p>
      </motion.div>

      {/* Current plan row */}
      <motion.section
        className="flex flex-wrap items-center justify-between gap-4 border-y border-line py-5"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.05 }}
      >
        <div>
          <p className="text-sm font-medium text-fg">Active plan</p>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-sm capitalize text-fg-2">{plan || "free"}</span>
            <span className={`chip ${plan === "pro" ? "chip-success" : ""}`}>
              {plan === "pro" ? <><CheckCircle2 className="size-3" strokeWidth={2} />Active</> : "Free tier"}
            </span>
          </div>
        </div>
        <div>
          {plan === "pro" ? (
            <button onClick={handleManage} disabled={portalLoading} className="btn btn-secondary">
              {portalLoading ? "Loading..." : "Manage Subscription"}
            </button>
          ) : (
            <button onClick={handleUpgrade} disabled={checkoutLoading} className="btn btn-primary">
              {checkoutLoading ? "Redirecting..." : "Upgrade to Pro — ₹499/mo"}
            </button>
          )}
        </div>
      </motion.section>

      {/* Plans comparison */}
      <motion.div
        className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.1 }}
      >
        {/* Free */}
        <div className={`flex flex-col rounded-lg border border-line bg-surface p-5 ${plan === "pro" ? "opacity-70" : ""}`}>
          <p className="text-sm font-semibold text-fg">Free</p>
          <p className="mt-2 mb-5 text-2xl font-semibold tabular-nums tracking-tight text-fg">
            ₹0<span className="ml-0.5 text-sm font-normal text-fg-3">/mo</span>
          </p>
          <ul className="flex flex-col gap-2.5">
            {FREE_FEATURES.map(f => <FeatureItem key={f} text={f} />)}
          </ul>
          {plan !== "pro" && <div className="mt-6"><span className="chip">Your plan</span></div>}
        </div>

        {/* Pro */}
        <div className="flex flex-col rounded-lg border border-accent/50 bg-surface p-5">
          <p className="text-sm font-semibold text-fg">Pro</p>
          <p className="mt-2 mb-5 text-2xl font-semibold tabular-nums tracking-tight text-fg">
            ₹499<span className="ml-0.5 text-sm font-normal text-fg-3">/mo</span>
          </p>
          <ul className="flex flex-col gap-2.5">
            {PRO_FEATURES.map(f => <FeatureItem key={f} text={f} highlight />)}
          </ul>
          {plan === "pro" ? (
            <div className="mt-6"><span className="chip chip-success"><CheckCircle2 className="size-3" strokeWidth={2} />Current plan</span></div>
          ) : (
            <button onClick={handleUpgrade} disabled={checkoutLoading} className="btn btn-secondary mt-6 w-full">
              {checkoutLoading ? "..." : "Upgrade Now"}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}

function FeatureItem({ text, highlight = false }: { text: string; highlight?: boolean }) {
  return (
    <li className="flex items-center gap-2 text-[13px]">
      <Check className={`size-3.5 shrink-0 ${highlight ? "text-accent-fg" : "text-fg-3"}`} strokeWidth={2} />
      <span className="text-fg-2">{text}</span>
    </li>
  );
}
