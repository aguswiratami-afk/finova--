import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {EmptyState, ErrorState, LoadingState} from '@/src/components/feedback/StatePanels';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';

export interface FinancialChartPoint {
  period: string;
  budget: number;
  actual: number;
  commitment?: number;
}

export interface FinancialChartCardProps {
  title: string;
  currency: string;
  periodLabel: string;
  data: FinancialChartPoint[];
  loading?: boolean;
  error?: string | null;
  emptyTitle: string;
  emptyDescription: string;
  onRetry?: () => void;
}

export function FinancialChartCard({
  title,
  currency,
  periodLabel,
  data,
  loading = false,
  error = null,
  emptyTitle,
  emptyDescription,
  onRetry,
}: FinancialChartCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{periodLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{currency}</span>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <LoadingState label="Memuat visualisasi..." />
        ) : error ? (
          <ErrorState
            title="Gagal Memuat Grafik"
            message={error}
            retryLabel={onRetry ? 'Muat Ulang' : undefined}
            onRetry={onRetry}
          />
        ) : data.length === 0 ? (
          <EmptyState title={emptyTitle} description={emptyDescription} />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{top: 8, right: 12, left: 4, bottom: 0}}>
                <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.4} />
                <XAxis dataKey="period" tick={{fontSize: 12}} />
                <YAxis tick={{fontSize: 12}} />
                <Tooltip />
                <Legend />
                <Bar dataKey="budget" name="Budget" fill="#0F2942" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual" name="Actual" fill="#0284C7" radius={[4, 4, 0, 0]} />
                <Bar dataKey="commitment" name="Commitment" fill="#D97706" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
