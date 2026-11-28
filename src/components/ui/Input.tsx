import React from 'react';
import {cn} from '@/src/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({className, hasError = false, ...props}, ref) => {
    return (
      <input
        ref={ref}
        aria-invalid={hasError || undefined}
        className={cn(
          'h-10 w-full rounded-lg border bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2942] dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60',
          hasError
            ? 'border-red-500 dark:border-red-400'
            : 'border-slate-300 dark:border-slate-700',
          className,
        )}
        {...props}
      />
    );
  },
);

Input.displayName = 'Input';
