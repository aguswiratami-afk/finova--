import React, {useState} from 'react';
import {ErrorBoundary} from '@/src/components/feedback/ErrorBoundary';
import {Sidebar} from '@/src/components/layout/Sidebar';
import {Topbar} from '@/src/components/layout/Topbar';
import {useI18n} from '@/src/i18n/I18nContext';
import type {RouteKey} from '@/src/types/domain';

export function AppShell({
  activeRoute,
  onNavigate,
  children,
}: {
  activeRoute: RouteKey;
  onNavigate: (route: RouteKey) => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const {t} = useI18n();

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={onNavigate}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          activeRoute={activeRoute}
          onNavigate={onNavigate}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />

        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 lg:p-6">
          <ErrorBoundary
            resetKey={activeRoute}
            title={t.errors.boundaryTitle}
            description={t.errors.boundaryDesc}
            reloadLabel={t.errors.boundaryReload}
          >
            {children}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
