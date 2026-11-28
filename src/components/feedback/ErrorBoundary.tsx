import React from 'react';
import {AlertTriangle} from 'lucide-react';
import {Button} from '@/src/components/ui/Button';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  {
    children: React.ReactNode;
    title?: string;
    description?: string;
    reloadLabel?: string;
  },
  ErrorBoundaryState
> {
  constructor(props: {
    children: React.ReactNode;
    title?: string;
    description?: string;
    reloadLabel?: string;
  }) {
    super(props);
    this.state = {hasError: false, errorMessage: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {hasError: true, errorMessage: error.message || 'Unknown error'};
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="mx-auto my-12 max-w-lg rounded-xl border border-red-200 bg-white p-6 text-center dark:border-red-900/60 dark:bg-slate-900"
        >
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {this.props.title || 'Terjadi Kesalahan Tampilan'}
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {this.props.description || 'Komponen mengalami gangguan tak terduga.'}
          </p>
          <div className="mt-5 flex justify-center">
            <Button
              variant="outline"
              onClick={() => this.setState({hasError: false, errorMessage: ''})}
            >
              {this.props.reloadLabel || 'Muat Ulang Tampilan'}
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
