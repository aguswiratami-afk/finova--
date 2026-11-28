import React, {useCallback, useEffect, useState} from 'react';
import {Download, ShieldAlert} from 'lucide-react';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {ErrorState} from '@/src/components/feedback/StatePanels';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';

interface AuditLogRow {
  id: string;
  timestamp: string;
  request_id: string;
  correlation_id: string;
  actor_user_id: string | null;
  company_id: string | null;
  action: string;
  outcome: 'SUCCESS' | 'DENIED';
  detail: string;
}

export function AuditPage() {
  const {activeCompany, workspaceEpoch, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [outcomeFilter, setOutcomeFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = outcomeFilter !== 'ALL' ? `?outcome=${outcomeFilter}` : '';
      const payload = await apiRequest<{logs: AuditLogRow[]}>(`/api/ops/audit${qs}`);
      setLogs(payload.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [outcomeFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const exportAuditPdf = async () => {
    try {
      const res = await fetch('/api/analytics/export/pdf?report_type=AUDIT_LOG', {
        credentials: 'include',
      });
      if (!res.ok) throw new Error('PDF export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `finova-${(activeCompany?.company_code || 'audit').toLowerCase()}-audit-log.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Export error', variant: 'error'});
    }
  };

  if (loading) return <PageSkeleton />;
  if (error) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Audit Trail' : 'Failed to Load Audit Trail'}
        message={error}
        onRetry={() => void loadData()}
      />
    );
  }

  const columns: Array<DataTableColumn<AuditLogRow>> = [
    {
      key: 'ts',
      header: 'Timestamp (UTC)',
      sortable: true,
      sortValue: (r) => r.timestamp,
      render: (r) => <span className="font-mono text-xs">{r.timestamp.slice(0, 19).replace('T', ' ')}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      searchValue: (r) => `${r.action} ${r.detail}`,
      render: (r) => <span className="font-mono text-xs font-semibold">{r.action}</span>,
    },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (r) => (
        <span
          className={`font-mono text-xs font-semibold ${
            r.outcome === 'SUCCESS'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-rose-700 dark:text-rose-400'
          }`}
        >
          {r.outcome}
        </span>
      ),
    },
    {
      key: 'detail',
      header: 'Detail (Redacted)',
      render: (r) => <span className="text-xs text-slate-700 dark:text-slate-300">{r.detail}</span>,
    },
    {
      key: 'corr',
      header: 'Request / Correlation',
      render: (r) => <span className="font-mono text-[11px] text-slate-500">{r.correlation_id.slice(0, 12)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Jejak Audit & Kepatuhan (Append-Only)' : 'Audit & Compliance Trail (Append-Only)'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? 'Log aktivitas keuangan dan keamanan terisolasi per perusahaan dengan redaksi otomatis field sensitif.'
              : 'Company-isolated append-only audit stream with automatic sensitive-field redaction.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={outcomeFilter} onChange={(e) => setOutcomeFilter(e.target.value)}>
            <option value="ALL">All Outcomes</option>
            <option value="SUCCESS">SUCCESS</option>
            <option value="DENIED">DENIED</option>
          </Select>
          <Button variant="outline" onClick={() => void exportAuditPdf()}>
            <Download className="h-4 w-4" />
            Export PDF
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold">
              {locale === 'id'
                ? `Log Audit Perusahaan ${activeCompany?.company_code || ''}`
                : `Audit Events — ${activeCompany?.company_code || ''}`}
            </h2>
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            data={logs}
            columns={columns}
            getRowKey={(r) => r.id}
            density={user?.table_density || 'compact'}
            pageSize={15}
          />
        </CardContent>
      </Card>
    </div>
  );
}
