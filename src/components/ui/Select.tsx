import React from 'react';
import {cn} from '@/src/lib/utils';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({className, hasError = false, children, ...props}, ref) => {
    return (
      <select
        ref={ref}
        aria-invalid={hasError || undefined}
        className={cn(
          'h-10 w-full rounded-lg border bg-white px-3 text-sm text-slate-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2942] dark:bg-slate-950 dark:text-slate-100 dark:focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60',
          hasError
            ? 'border-red-500 dark:border-red-400'
            : 'border-slate-300 dark:border-slate-700',
          className,
        )}
        {...props}
      >
        {children}
      </select>
    );
  },
);

Select.displayName = 'Select';
