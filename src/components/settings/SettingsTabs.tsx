'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CreditCard, KeyRound } from 'lucide-react';

export function SettingsTabs() {
  const pathname = usePathname();

  const tabs = [
    { href: '/settings/keys', label: 'AI & API Keys', icon: KeyRound },
    { href: '/settings/billing', label: 'Billing & Plans', icon: CreditCard },
  ];

  return (
    <nav className="mb-8 flex items-center gap-5 border-b border-line" aria-label="Settings sections">
      {tabs.map(tab => {
        const isActive = pathname === tab.href || (tab.href === '/settings/keys' && pathname === '/settings');
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={`-mb-px flex items-center gap-2 border-b py-2.5 text-[13px] font-medium no-underline transition-colors duration-150 ${
              isActive
                ? 'border-accent text-fg'
                : 'border-transparent text-fg-3 hover:text-fg-2'
            }`}
          >
            <Icon className="size-4" strokeWidth={1.75} />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
