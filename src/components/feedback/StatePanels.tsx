import React from 'react';
import {AlertCircle, Inbox, Loader2} from 'lucide-react';
import {Button} from '@/src/components/ui/Button';
import {cn} from '@/src/lib/utils';

export function LoadingState({label, className}: {label: string; className?: string}) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900',
        className,
      )}
    >
      <Loader2 className="h-6 w-6 animate-spin text-[#0F2942] dark:text-sky-400" aria-hidden="true" />
      <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">{label}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  className,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-900/50',
        className,
      )}
    >
      <Inbox className="h-7 w-7 text-slate-400 dark:text-slate-500" aria-hidden="true" />
      <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
        {description}
      </p>
      {actionLabel && onAction ? (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function ErrorState({
  title,
  message,
  retryLabel,
  onRetry,
  className,
}: {
  title: string;
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50/40 px-6 py-10 text-center dark:border-red-900/60 dark:bg-red-950/20',
        className,
      )}
    >
      <AlertCircle className="h-6 w-6 text-red-600 dark:text-red-400" aria-hidden="true" />
      <h3 className="mt-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-slate-700 dark:text-slate-300">{message}</p>
      {retryLabel && onRetry ? (
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
