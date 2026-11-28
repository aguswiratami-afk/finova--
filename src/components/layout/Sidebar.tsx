import React from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Building2,
  ClipboardCheck,
  DollarSign,
  Factory,
  FileSpreadsheet,
  GitBranch,
  Layers,
  LayoutDashboard,
  Network,
  Settings,
  Shield,
  Sliders,
  UserCog,
  X,
} from 'lucide-react';
import {NAVIGATION_ITEMS, type NavGroupKey} from '@/src/config/navigation';
import {useI18n} from '@/src/i18n/I18nContext';
import {cn} from '@/src/lib/utils';
import type {RouteKey} from '@/src/types/domain';

const ICON_MAP: Record<RouteKey, React.ComponentType<{className?: string}>> = {
  dashboard: LayoutDashboard,
  companies: Building2,
  organization: Network,
  'financial-master': BookOpen,
  budgets: FileSpreadsheet,
  actuals: DollarSign,
  commitments: ClipboardCheck,
  forecasts: Activity,
  scenarios: GitBranch,
  reports: BarChart3,
  industry: Factory,
  intelligence: Layers,
  audit: Shield,
  settings: Sliders,
  profile: UserCog,
};

const GROUP_ORDER: NavGroupKey[] = ['core', 'planning', 'intelligence', 'governance'];

export function Sidebar({
  activeRoute,
  onNavigate,
  mobileOpen,
  onCloseMobile,
}: {
  activeRoute: RouteKey;
  onNavigate: (route: RouteKey) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const {t} = useI18n();

  const renderNavContent = () => (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900">
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F2942] text-white dark:bg-sky-500 dark:text-slate-950">
            <Settings className="h-4 w-4" />
          </div>
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap dark:text-white">
            {t.brand.name}
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label={t.common.close}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="FINOVA Navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {GROUP_ORDER.map((group) => {
          const items = NAVIGATION_ITEMS.filter((item) => item.group === group);
          return (
            <div key={group} className="space-y-1">
              <p className="px-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t.navGroups[group]}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = ICON_MAP[item.key];
                  const isActive = activeRoute === item.key;
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => {
                          onNavigate(item.key);
                          onCloseMobile();
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer',
                          isActive
                            ? 'bg-[#0F2942] text-white dark:bg-sky-500/15 dark:text-sky-300'
                            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{t.nav[item.key]}</span>
                        </span>
                        {!item.implementedInPhase81 ? (
                          <span
                            className={cn(
                              'shrink-0 font-mono text-[10px]',
                              isActive
                                ? 'text-slate-200 dark:text-sky-300'
                                : 'text-slate-400 dark:text-slate-500',
                            )}
                          >
                            {item.phase}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar (256px) */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 lg:block dark:border-slate-800">
        {renderNavContent()}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[85vw] border-r border-slate-200 dark:border-slate-800">
            {renderNavContent()}
          </aside>
        </div>
      ) : null}
    </>
  );
}
