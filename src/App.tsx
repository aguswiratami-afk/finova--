import React, {Suspense, lazy, useCallback, useEffect, useState} from 'react';
import {ErrorBoundary} from '@/src/components/feedback/ErrorBoundary';
import {ToastProvider} from '@/src/components/feedback/ToastContext';
import {AppShell} from '@/src/components/layout/AppShell';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {isValidRouteKey} from '@/src/config/navigation';
import {AuthProvider, useAuth} from '@/src/features/auth/AuthContext';
import {AuthPage} from '@/src/features/auth/AuthPage';
import {ThemeProvider} from '@/src/features/theme/ThemeContext';
import {I18nProvider} from '@/src/i18n/I18nContext';
import type {RouteKey} from '@/src/types/domain';

const ExecutiveAnalyticsDashboard = lazy(() =>
  import('@/src/features/analytics/ExecutiveAnalyticsDashboard').then((m) => ({
    default: m.ExecutiveAnalyticsDashboard,
  })),
);
const ForecastScenarioPage = lazy(() =>
  import('@/src/features/analytics/ForecastScenarioPage').then((m) => ({
    default: m.ForecastScenarioPage,
  })),
);
const IndustryAndIntelligencePage = lazy(() =>
  import('@/src/features/analytics/IndustryAndIntelligencePage').then((m) => ({
    default: m.IndustryAndIntelligencePage,
  })),
);
const ReportsVariancePage = lazy(() =>
  import('@/src/features/analytics/ReportsVariancePage').then((m) => ({
    default: m.ReportsVariancePage,
  })),
);
const ActualsPage = lazy(() =>
  import('@/src/features/operations/ActualsPage').then((m) => ({default: m.ActualsPage})),
);
const AuditPage = lazy(() =>
  import('@/src/features/operations/AuditPage').then((m) => ({default: m.AuditPage})),
);
const BudgetsPage = lazy(() =>
  import('@/src/features/operations/BudgetsPage').then((m) => ({default: m.BudgetsPage})),
);
const CommitmentsPage = lazy(() =>
  import('@/src/features/operations/CommitmentsPage').then((m) => ({default: m.CommitmentsPage})),
);
const CompaniesPage = lazy(() =>
  import('@/src/features/operations/CompaniesPage').then((m) => ({default: m.CompaniesPage})),
);
const FinancialMasterPage = lazy(() =>
  import('@/src/features/operations/FinancialMasterPage').then((m) => ({
    default: m.FinancialMasterPage,
  })),
);
const OrganizationPage = lazy(() =>
  import('@/src/features/operations/OrganizationPage').then((m) => ({default: m.OrganizationPage})),
);
const SettingsPage = lazy(() =>
  import('@/src/features/operations/SettingsPage').then((m) => ({default: m.SettingsPage})),
);
const ProfilePage = lazy(() =>
  import('@/src/features/profile/ProfilePage').then((m) => ({default: m.ProfilePage})),
);

function resolveRouteFromPath(pathname: string): RouteKey {
  const segment = pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || 'dashboard';
  if (isValidRouteKey(segment)) {
    return segment;
  }
  return 'dashboard';
}

function FinovaRouter() {
  const {loading, authenticated, activeCompany} = useAuth();
  const [activeRoute, setActiveRoute] = useState<RouteKey>(() =>
    resolveRouteFromPath(window.location.pathname),
  );

  useEffect(() => {
    const onPopState = () => {
      setActiveRoute(resolveRouteFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((route: RouteKey) => {
    setActiveRoute(route);
    const targetPath = `/${route}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <PageSkeleton />
      </div>
    );
  }

  // Enforce protected routes strictly before mounting application shell
  if (!authenticated) {
    return <AuthPage />;
  }

  return (
    <AppShell activeRoute={activeRoute} onNavigate={navigate}>
      <ErrorBoundary resetKey={`${activeRoute}:${activeCompany?.company_id || 'none'}`}>
        <Suspense fallback={<PageSkeleton />}>
          {activeRoute === 'dashboard' ? (
            <ExecutiveAnalyticsDashboard />
          ) : activeRoute === 'companies' ? (
            <CompaniesPage />
          ) : activeRoute === 'organization' ? (
            <OrganizationPage />
          ) : activeRoute === 'financial-master' ? (
            <FinancialMasterPage />
          ) : activeRoute === 'budgets' ? (
            <BudgetsPage />
          ) : activeRoute === 'actuals' ? (
            <ActualsPage />
          ) : activeRoute === 'commitments' ? (
            <CommitmentsPage />
          ) : activeRoute === 'reports' ? (
            <ReportsVariancePage />
          ) : activeRoute === 'forecasts' ? (
            <ForecastScenarioPage mode="forecasts" />
          ) : activeRoute === 'scenarios' ? (
            <ForecastScenarioPage mode="scenarios" />
          ) : activeRoute === 'industry' ? (
            <IndustryAndIntelligencePage mode="industry" />
          ) : activeRoute === 'intelligence' ? (
            <IndustryAndIntelligencePage mode="intelligence" />
          ) : activeRoute === 'audit' ? (
            <AuditPage />
          ) : activeRoute === 'settings' ? (
            <SettingsPage />
          ) : (
            <ProfilePage />
          )}
        </Suspense>
      </ErrorBoundary>
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale="id">
        <ToastProvider>
          <ErrorBoundary>
            <AuthProvider>
              <FinovaRouter />
            </AuthProvider>
          </ErrorBoundary>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
