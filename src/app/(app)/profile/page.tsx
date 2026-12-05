'use client';
import React from 'react';
import { UserProfile } from '@clerk/nextjs';
import { motion } from 'framer-motion';

export default function ProfilePage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col p-6 lg:p-10">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="mb-8 w-full"
      >
        <h1 className="text-[22px] font-semibold tracking-tight text-fg">Profile settings</h1>
        <p className="mt-1 text-sm text-fg-2">Manage your personal information and security preferences.</p>
      </motion.div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.05 }}
        className="flex w-full"
      >
        <div className="clerk-dark-theme-wrapper w-full max-w-4xl">
          <UserProfile
            appearance={{
              elements: {
                rootBox: 'w-full',
                card: 'shadow-none w-full border border-line bg-surface rounded-lg',
                navbar: 'hidden md:flex border-r border-line',
                headerTitle: 'font-semibold text-lg tracking-tight',
                profileSectionTitleText: 'text-sm font-semibold',
              }
            }}
          />
        </div>
      </motion.div>
    </div>
  );
}
