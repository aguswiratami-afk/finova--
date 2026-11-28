import React, {useState} from 'react';
import {Building2, Check, ChevronDown, Globe, LogOut, Menu, Moon, Sun, User} from 'lucide-react';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useTheme} from '@/src/features/theme/ThemeContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {ApiClientError} from '@/src/lib/api-client';
import type {RouteKey} from '@/src/types/domain';

export function Topbar({
  activeRoute,
  onNavigate,
  onOpenMobileMenu,
}: {
  activeRoute: RouteKey;
  onNavigate: (route: RouteKey) => void;
  onOpenMobileMenu: () => void;
}) {
  const {user, activeCompany, memberships, switchCompany, updateProfile, logout} = useAuth();
  const {locale, t} = useI18n();
  const {theme} = useTheme();
  const {pushToast} = useToast();

  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const handleSelectCompany = async (companyId: string) => {
    setCompanyMenuOpen(false);
    if (companyId === activeCompany?.company_id) {
      return;
    }
    setSwitchingId(companyId);
    try {
      await switchCompany(companyId);
      pushToast({title: t.topbar.companySwitched, variant: 'success'});
    } catch (err) {
      pushToast({
        title: t.common.errorTitle,
        description: err instanceof ApiClientError ? err.message : t.errors.forbidden,
        variant: 'error',
      });
    } finally {
      setSwitchingId(null);
    }
  };

  const handleToggleLocale = async () => {
    const nextLocale = locale === 'id' ? 'en' : 'id';
    try {
      await updateProfile({preferred_locale: nextLocale});
    } catch (err) {
      pushToast({
        title: t.common.errorTitle,
        description: err instanceof ApiClientError ? err.message : t.errors.unauthorized,
        variant: 'error',
      });
    }
  };

  const handleToggleTheme = async () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    try {
      await updateProfile({preferred_theme: nextTheme});
    } catch (err) {
      pushToast({
        title: t.common.errorTitle,
        description: err instanceof ApiClientError ? err.message : t.errors.unauthorized,
        variant: 'error',
      });
    }
  };

  const handleLogout = async () => {
    setUserMenuOpen(false);
    await logout();
  };

  const initials = (user?.full_name || 'U')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 lg:px-6 dark:border-slate-800 dark:bg-slate-900">
      {/* Left: mobile menu + breadcrumb */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="hidden font-medium text-slate-700 sm:inline dark:text-slate-300">
            {activeCompany?.company_code || 'FINOVA'}
          </span>
          <span className="hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
            {t.nav[activeRoute]}
          </span>
        </div>
      </div>

      {/* Right: Company Switcher + Locale + Theme + Profile */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Company Switcher */}
        <div className="relative">
          <Button
            variant="outline"
            size="sm"
            loading={Boolean(switchingId)}
            onClick={() => {
              setCompanyMenuOpen((o) => !o);
              setUserMenuOpen(false);
            }}
            aria-expanded={companyMenuOpen}
            aria-label={t.topbar.companySwitcherLabel}
          >
            <Building2 className="h-3.5 w-3.5 text-[#0F2942] dark:text-sky-400" />
            <span className="max-w-[160px] truncate">
              {activeCompany ? activeCompany.company_name : t.topbar.noCompanySelected}
            </span>
            <span className="hidden font-mono text-[11px] text-slate-500 sm:inline dark:text-slate-400">
              {activeCompany?.base_currency}
            </span>
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </Button>

          {companyMenuOpen ? (
            <div
              role="menu"
              aria-label={t.topbar.switchCompanyTitle}
              className="absolute right-0 z-40 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              <p className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t.topbar.switchCompanyTitle}
              </p>
              {memberships.map((m) => {
                const selected = m.company_id === activeCompany?.company_id;
                return (
                  <button
                    key={m.company_id}
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelectCompany(m.company_id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {m.company_name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{m.company_code}</span> · {m.base_currency} ·{' '}
                        {m.roles.map((r) => r.role_name).join(', ')}
                      </p>
                    </div>
                    {selected ? (
                      <Check className="h-4 w-4 shrink-0 text-[#0F2942] dark:text-sky-400" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={handleToggleLocale}
          aria-label={t.common.language}
        >
          <Globe className="h-3.5 w-3.5" />
          <span className="font-mono">{locale.toUpperCase()}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={handleToggleTheme}
          aria-label={theme === 'dark' ? t.common.lightMode : t.common.darkMode}
        >
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </Button>

        {/* User Profile Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen((o) => !o);
              setCompanyMenuOpen(false);
            }}
            aria-expanded={userMenuOpen}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#0F2942] text-[11px] font-semibold text-white dark:bg-sky-500 dark:text-slate-950">
              {initials}
            </span>
            <span className="hidden max-w-[130px] truncate md:inline">{user?.full_name}</span>
          </button>

          {userMenuOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-40 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="border-b border-slate-200 px-2.5 py-2 dark:border-slate-800">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {user?.full_name}
                </p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {user?.email}
                </p>
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setUserMenuOpen(false);
                  onNavigate('profile');
                }}
                className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <User className="h-3.5 w-3.5" />
                <span>{t.topbar.profileMenu}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t.auth.logout}</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
