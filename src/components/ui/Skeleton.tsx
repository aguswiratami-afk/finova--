import React from 'react';
import {cn} from '@/src/lib/utils';

export function Skeleton({className}: {className?: string}) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-md bg-slate-200/80 dark:bg-slate-800', className)}
    />
  );
}

export function TableSkeleton({rows = 5, columns = 4}: {rows?: number; columns?: number}) {
  return (
    <div className="space-y-2 p-4" role="status" aria-label="Loading table">
      {Array.from({length: rows}).map((_, rIdx) => (
        <div key={rIdx} className="grid gap-3" style={{gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`}}>
          {Array.from({length: columns}).map((__, cIdx) => (
            <Skeleton key={cIdx} className="h-8 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading workspace">
      <div className="space-y-2">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
