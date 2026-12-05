"use client";

import { motion } from "framer-motion";
import { CheckCircle2 } from "lucide-react";

export default function NFTCard({
  topic,
  txHash,
  metadataURI,
}: {
  topic: string;
  txHash: string;
  metadataURI: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="rounded-lg border border-line bg-surface p-5"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-fg">Proof minted: {topic}</h3>
        <span className="chip chip-success shrink-0">
          <CheckCircle2 className="size-3" strokeWidth={2} />
          On-chain
        </span>
      </div>
      <p className="mb-1 break-all font-mono text-xs text-fg-2"><span className="font-sans text-fg-3">Tx </span>{txHash}</p>
      <p className="break-all font-mono text-xs text-fg-2"><span className="font-sans text-fg-3">Metadata </span>{metadataURI}</p>
    </motion.div>
  );
}

