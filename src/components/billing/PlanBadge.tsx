import React from 'react';
import { Plan } from '@/types';
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';

export const PlanBadge = ({ plan }: { plan: Plan }) => {
  const isPro = plan === 'pro';

  return (
    <motion.div
      className={`chip capitalize ${isPro ? 'chip-accent' : ''}`}
    >
      {isPro && <Sparkles className="size-3" strokeWidth={2} />}
      {plan} plan
    </motion.div>
  );
};
