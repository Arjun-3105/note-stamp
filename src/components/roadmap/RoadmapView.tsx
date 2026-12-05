'use client';
import React from 'react';
import { motion } from 'framer-motion';

export const RoadmapNode = ({ 
  title, 
  status, 
  onClick 
}: { 
  title: string; 
  status: 'locked' | 'active' | 'done';
  onClick?: () => void;
}) => {
  const isActive = status === 'active';
  const isDone = status === 'done';
  const isLocked = status === 'locked';

  return (
    <motion.button
      onClick={isLocked ? undefined : onClick}
      className={`relative flex flex-col items-center gap-3 p-4 rounded-lg w-40 border transition-colors ${
        isDone ? 'bg-surface border-success/25 cursor-pointer hover:bg-hover' :
        isActive ? 'bg-accent-soft border-accent cursor-pointer hover:bg-hover' :
        'bg-surface border-line opacity-60 cursor-not-allowed'
      }`}
    >
      <div className={`h-10 w-10 rounded-full flex items-center justify-center border ${
        isDone ? 'bg-success-soft border-success/25 text-success' :
        isActive ? 'bg-raised border-line-strong text-fg' :
        'bg-raised border-line text-fg-3'
      }`}>
        {isDone ? (
          <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5">
            <path d="M20 6L9 17L4 12" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : isLocked ? (
          <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M7 11V7a5 5 0 0110 0v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5">
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.75" />
            <path d="M12 8v4l3 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      <p className={`text-sm font-medium text-center ${
        isDone ? 'text-fg-2' :
        isActive ? 'text-fg' :
        'text-fg-3'
      }`}>
        {title}
      </p>
    </motion.button>
  );
};

export const RoadmapView = ({ nodes }: { nodes: { title: string; status: 'locked' | 'active' | 'done' }[] }) => {
  return (
    <div className="relative py-12 flex flex-col items-center">
      <div className="absolute top-0 bottom-0 w-px bg-line-strong left-1/2 -translate-x-1/2 z-0" />
      <div className="flex flex-col gap-12 relative z-10">
        {nodes.map((node, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 }}
            className={`flex justify-${i % 2 === 0 ? 'start' : 'end'} w-[350px] relative`}
          >
            <div className={`absolute top-1/2 -translate-y-1/2 w-8 h-px bg-line-strong ${i % 2 === 0 ? 'right-0 translate-x-full' : 'left-0 -translate-x-full'}`} />
            <RoadmapNode title={node.title} status={node.status} />
          </motion.div>
        ))}
      </div>
    </div>
  );
};
