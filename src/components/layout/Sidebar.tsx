'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Award,
  BarChart3,
  FileText,
  Folder,
  House,
  KeyRound,
  Layers,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { WalletButton } from '@/components/wallet/WalletButton';
import { CreateWorkspaceModal } from '@/components/workspace/CreateWorkspaceModal';

const NAV_TOP: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/dashboard', label: 'Home', icon: House },
  { href: '/workspace', label: 'My Learning', icon: Folder },
  { href: '/notes', label: 'Notes', icon: FileText },
  { href: '/flashcards', label: 'Flashcards', icon: Layers },
  { href: '/roadmap', label: 'Mind Maps', icon: Network },
  { href: '/ai-modes', label: 'AI Modes', icon: Sparkles },
  { href: '/progress', label: 'Progress', icon: BarChart3 },
  { href: '/passport', label: 'Achievements', icon: Award },
  { href: '/settings/keys', label: 'AI & Keys', icon: KeyRound },
];

interface SidebarProps {
  isMobileOpen?: boolean;
  onMobileClose?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ isMobileOpen, onMobileClose }) => {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);

  return (
    <>
      {/* Mobile backdrop */}
      {isMobileOpen && (
        <div onClick={onMobileClose} className="backdrop fixed inset-0 z-40 md:hidden" />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 z-50 flex flex-col shrink-0 bg-canvas border-r border-line transition-[width,transform] duration-200 ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
        style={{ width: collapsed ? 60 : 232, height: '100vh' }}
      >
        {/* Header / Logo */}
        <div className={`flex items-center h-14 shrink-0 ${collapsed ? 'justify-center px-2' : 'justify-between px-4'}`}>
          {!collapsed && (
            <Link href="/dashboard" className="flex items-center gap-2 overflow-hidden rounded-sm" style={{ textDecoration: 'none' }}>
              <span className="size-6 rounded-sm bg-accent flex items-center justify-center shrink-0">
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="white" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
                </svg>
              </span>
              <span className="text-[15px] font-semibold text-fg tracking-tight whitespace-nowrap">Notestamp</span>
            </Link>
          )}

          {/* Desktop collapse toggle */}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="hidden md:flex btn btn-ghost btn-icon btn-sm"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen strokeWidth={1.75} /> : <PanelLeftClose strokeWidth={1.75} />}
          </button>
        </div>

        {/* Primary action */}
        <div className="px-3 pb-2">
          <button
            onClick={() => setIsModalOpen(true)}
            className={`btn btn-secondary w-full ${collapsed ? 'btn-icon' : 'justify-start'}`}
            title="Create New Workspace"
          >
            <Plus strokeWidth={1.75} />
            {!collapsed && <span>New workspace</span>}
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5">
          {NAV_TOP.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || (href !== '/dashboard' && pathname.startsWith(href));
            return (
              <Link
                key={href}
                href={href}
                onClick={onMobileClose}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2.5 h-8 px-2.5 rounded-sm text-[13px] font-medium transition-colors ${
                  active ? 'bg-hover text-fg' : 'text-fg-2 hover:bg-raised hover:text-fg'
                } ${collapsed ? 'justify-center px-0' : ''}`}
                title={collapsed ? label : undefined}
                style={{ textDecoration: 'none' }}
              >
                <Icon className={`size-4 shrink-0 ${active ? 'text-fg' : 'text-fg-3'}`} strokeWidth={1.75} />
                {!collapsed && <span className="whitespace-nowrap">{label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Wallet */}
        {!collapsed && (
          <div className="px-3 py-3 shrink-0 border-t border-line">
            <div className="flex items-center justify-between px-1 mb-2">
              <span className="text-xs font-medium text-fg-3">Wallet</span>
              <span className="chip">Sepolia</span>
            </div>
            <WalletButton variant="compact" labelConnect="Connect MetaMask" className="w-full justify-center" />
          </div>
        )}
      </aside>

      {/* Global Workspace Modal */}
      <CreateWorkspaceModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </>
  );
};
