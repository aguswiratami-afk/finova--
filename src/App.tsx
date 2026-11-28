import React, {useCallback, useEffect, useState} from 'react';
import {AppShell} from '@/src/components/layout/AppShell';
import {ToastProvider} from '@/src/components/feedback/ToastContext';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {isValidRouteKey} from '@/src/config/navigation';
import {ExecutiveAnalyticsDashboard} from '@/src/features/analytics/ExecutiveAnalyticsDashboard';
import {ForecastScenarioPage} from '@/src/features/analytics/ForecastScenarioPage';
import {IndustryAndIntelligencePage} from '@/src/features/analytics/IndustryAndIntelligencePage';
import {ReportsVariancePage} from '@/src/features/analytics/ReportsVariancePage';
import {AuthProvider, useAuth} from '@/src/features/auth/AuthContext';
import {AuthPage} from '@/src/features/auth/AuthPage';
import {ModuleGatePage} from '@/src/features/modules/ModuleGatePage';
import {ProfilePage} from '@/src/features/profile/ProfilePage';
import {ThemeProvider} from '@/src/features/theme/ThemeContext';
import {I18nProvider} from '@/src/i18n/I18nContext';
import type {RouteKey} from '@/src/types/domain';

function resolveRouteFromPath(pathname: string): RouteKey {
  const segment = pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || 'dashboard';
  if (isValidRouteKey(segment)) {
    return segment;
  }
  return 'dashboard';
}

function FinovaRouter() {
  const {loading, authenticated} = useAuth();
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
      {activeRoute === 'dashboard' ? (
        <ExecutiveAnalyticsDashboard />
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
      ) : activeRoute === 'profile' ? (
        <ProfilePage />
      ) : (
        <ModuleGatePage routeKey={activeRoute} onNavigate={navigate} />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale="id">
        <ToastProvider>
          <AuthProvider>
            <FinovaRouter />
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
