'use client';
import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { PricingTable } from './PricingTable';

export const UpgradeModal = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleUpgrade = async () => {
    try {
      const res = await fetch('/api/stripe/checkout', { method: 'POST' });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      console.error('Failed to checkout:', err);
    }
  };

  if (!mounted) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="backdrop fixed inset-0 z-50"
            onClick={onClose}
          />
          <div className="fixed inset-0 z-50 overflow-y-auto pointer-events-none flex items-center justify-center p-4 sm:p-6">
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className="overlay pointer-events-auto flex max-h-full w-full max-w-4xl flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-line px-6 py-4">
                <h2 className="text-base font-semibold tracking-tight text-fg">Upgrade your plan</h2>
                <button
                  onClick={onClose}
                  aria-label="Close"
                  className="btn btn-ghost btn-icon btn-sm"
                >
                  <X strokeWidth={1.75} />
                </button>
              </div>
              <div className="overflow-y-auto px-6 max-h-[80vh]">
                <PricingTable onUpgrade={handleUpgrade} />
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
};
