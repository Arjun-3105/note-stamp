'use client';
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Minus } from 'lucide-react';

const features = [
  { name: 'Workspaces', free: '1', pro: 'Unlimited' },
  { name: 'AI Generations / mo', free: '20', pro: '1,000' },
  { name: 'Assistant Messages / mo', free: '50', pro: '2,500' },
  { name: 'Problem Uploads / mo', free: '5', pro: '200' },
  { name: 'NFT Badge Mints', free: '1', pro: '50' },
  { name: 'Advanced AI Models', free: false, pro: true },
  { name: 'Priority Support', free: false, pro: true },
];

export const PricingTable = ({ onUpgrade }: { onUpgrade: () => void }) => {
  const [isLoading, setIsLoading] = useState(false);

  const handleUpgrade = async () => {
    setIsLoading(true);
    await onUpgrade();
    setIsLoading(false);
  };

  return (
    <div className="mx-auto max-w-4xl py-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Free Plan */}
        <div className="flex flex-col rounded-lg border border-line bg-surface p-6">
          <h3 className="text-sm font-semibold text-fg">Free</h3>
          <div className="mt-3 flex items-baseline text-3xl font-semibold tabular-nums tracking-tight text-fg">
            ₹0
            <span className="ml-1 text-sm font-medium text-fg-3">/mo</span>
          </div>
          <p className="mt-3 text-sm text-fg-2">Perfect for exploring the platform and creating your first workspace.</p>
          <ul className="mt-6 mb-8 space-y-3 border-t border-line pt-6 text-[13px] text-fg-2">
            {features.map((f, i) => (
              <li key={i} className="flex items-center gap-3">
                <CheckIcon active={f.free !== false} />
                <span>
                  {typeof f.free === 'boolean' ? f.name : <strong className="font-medium text-fg">{f.free}</strong>} {typeof f.free === 'boolean' ? '' : f.name.toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
          <button
            disabled
            className="btn btn-secondary mt-auto w-full"
          >
            Current Plan
          </button>
        </div>

        {/* Pro Plan */}
        <div className="relative flex flex-col rounded-lg border border-accent/50 bg-surface p-6">
          <span className="chip chip-accent absolute top-6 right-6">
            Recommended
          </span>
          <h3 className="text-sm font-semibold text-fg">Pro</h3>
          <div className="mt-3 flex items-baseline text-3xl font-semibold tabular-nums tracking-tight text-fg">
            ₹499
            <span className="ml-1 text-sm font-medium text-fg-3">/mo</span>
          </div>
          <p className="mt-3 text-sm text-fg-2">Unlock unlimited workspaces and advanced AI capabilities for serious learners.</p>
          <ul className="mt-6 mb-8 space-y-3 border-t border-line pt-6 text-[13px] text-fg-2">
            {features.map((f, i) => (
              <li key={i} className="flex items-center gap-3">
                <CheckIcon active={f.pro !== false} />
                <span>
                  {typeof f.pro === 'boolean' ? f.name : <strong className="font-medium text-fg">{f.pro}</strong>} {typeof f.pro === 'boolean' ? '' : f.name.toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
          <motion.button
            onClick={handleUpgrade}
            disabled={isLoading}
            className="btn btn-primary btn-lg mt-auto w-full"
          >
            {isLoading ? 'Processing...' : 'Upgrade to Pro'}
          </motion.button>
        </div>
      </div>
    </div>
  );
};

const CheckIcon = ({ active }: { active: boolean }) =>
  active ? (
    <Check className="size-4 shrink-0 text-accent-fg" strokeWidth={2} />
  ) : (
    <Minus className="size-4 shrink-0 text-fg-3" strokeWidth={2} />
  );
