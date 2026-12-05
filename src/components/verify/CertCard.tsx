'use client';
import React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2 } from 'lucide-react';

export const CertCard = ({ 
  tokenId, 
  title, 
  skill, 
  score, 
  date 
}: { 
  tokenId: string; 
  title: string; 
  skill: string; 
  score: number; 
  date: string 
}) => {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="mx-auto w-full max-w-md rounded-lg border border-line bg-surface"
    >
      <div className="p-6">
        <div className="flex items-center gap-2 text-sm font-medium text-success">
          <CheckCircle2 className="size-4" strokeWidth={1.75} />
          Verified credential
        </div>
        <h3 className="mt-3 text-xl font-semibold tracking-tight text-fg">{title}</h3>
        <p className="mt-1 text-sm text-fg-2">{skill}</p>

        <dl className="mt-6 border-t border-line text-sm">
          <div className="flex items-center justify-between border-b border-line py-3">
            <dt className="text-fg-3">Score</dt>
            <dd className="font-medium tabular-nums text-fg">{score}%</dd>
          </div>
          <div className="flex items-center justify-between border-b border-line py-3">
            <dt className="text-fg-3">Date</dt>
            <dd className="tabular-nums text-fg">{new Date(date).toLocaleDateString()}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="shrink-0 text-fg-3">Token ID</dt>
            <dd className="min-w-0 truncate font-mono text-xs text-fg-2">{tokenId}</dd>
          </div>
        </dl>
      </div>
    </motion.div>
  );
};
