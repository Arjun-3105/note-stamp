'use client';

import { UserButton } from '@clerk/nextjs';
import Link from 'next/link';
import { useState } from 'react';
import { KeyRound, Menu, Plus, Search } from 'lucide-react';
import { WalletButton } from '@/components/wallet/WalletButton';
import { CreateWorkspaceModal } from '@/components/workspace/CreateWorkspaceModal';

interface TopBarProps {
  onToggleMobileMenu?: () => void;
}

export function TopBar({ onToggleMobileMenu }: TopBarProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);

  return (
    <>
      <header className="h-14 shrink-0 flex items-center justify-between gap-4 px-4 sm:px-6 border-b border-line bg-canvas">
        {/* Mobile menu & search */}
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <button
            onClick={onToggleMobileMenu}
            className="md:hidden btn btn-ghost btn-icon"
            aria-label="Toggle Navigation Menu"
          >
            <Menu strokeWidth={1.75} />
          </button>

          <label className="hidden sm:flex items-center gap-2 w-full max-w-sm h-8 px-2.5 rounded-sm bg-surface border border-line text-fg-3 focus-within:border-accent transition-colors">
            <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
            <input
              type="text"
              placeholder="Search topics, notes, or AI..."
              className="bg-transparent border-none outline-none focus-visible:outline-none text-[13px] text-fg placeholder:text-fg-3 w-full"
            />
          </label>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <button onClick={() => setIsModalOpen(true)} className="btn btn-primary">
            <Plus strokeWidth={2} />
            <span className="hidden sm:inline">New workspace</span>
          </button>

          <Link
            href="/settings/keys"
            title="AI & API Keys"
            className="btn btn-ghost"
            style={{ textDecoration: 'none' }}
          >
            <KeyRound strokeWidth={1.75} />
            <span className="hidden md:inline">AI keys</span>
          </Link>

          <WalletButton variant="compact" labelConnect="Connect" className="hidden lg:inline-flex" />

          <div className="flex items-center pl-3 ml-1 border-l border-line h-6">
            <UserButton appearance={{ elements: { avatarBox: 'w-7 h-7 rounded-full' } }} />
          </div>
        </div>
      </header>

      <CreateWorkspaceModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </>
  );
}
