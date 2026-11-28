import {useCallback, useEffect, useState} from 'react';
import {useAuth} from '@/src/features/auth/AuthContext';
import {apiRequest, ApiClientError} from '@/src/lib/api-client';
import type {AnalyticsOverviewPayload, DashboardPersona} from '@/src/types/analytics';

export function useAnalyticsOverview(initialPersona: DashboardPersona = 'EXECUTIVE') {
  const {workspaceEpoch} = useAuth();
  const [persona, setPersona] = useState<DashboardPersona>(initialPersona);
  const [fiscalPeriod, setFiscalPeriod] = useState<string>('ALL');
  const [departmentId, setDepartmentId] = useState<string>('ALL');
  const [overview, setOverview] = useState<AnalyticsOverviewPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        persona,
        fiscal_period: fiscalPeriod,
        department_id: departmentId,
      });
      const data = await apiRequest<AnalyticsOverviewPayload>(`/api/analytics/overview?${qs.toString()}`);
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Gagal memuat data analitik.');
      setOverview(null);
    } finally {
      setLoading(false);
    }
  }, [persona, fiscalPeriod, departmentId]);

  useEffect(() => {
    void refresh();
  }, [refresh, workspaceEpoch]);

  return {
    persona,
    setPersona,
    fiscalPeriod,
    setFiscalPeriod,
    departmentId,
    setDepartmentId,
    overview,
    loading,
    error,
    refresh,
  };
}
