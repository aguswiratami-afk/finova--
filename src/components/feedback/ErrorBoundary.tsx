import React from 'react';
import {AlertTriangle, RefreshCw} from 'lucide-react';
import {Button} from '@/src/components/ui/Button';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  description?: string;
  reloadLabel?: string;
  fullReloadLabel?: string;
  resetKey?: string | number;
  maxRetries?: number;
  onError?: (info: {name: string; isChunkError: boolean; timestamp: string}) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  retryCount: number;
}

export function isChunkLoadFailure(error: Error): boolean {
  const name = (error.name || '').toLowerCase();
  const msg = (error.message || '').toLowerCase();
  return (
    name.includes('chunkloaderror') ||
    msg.includes('loading chunk') ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed')
  );
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {hasError: false, isChunkError: false, retryCount: 0};
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      isChunkError: isChunkLoadFailure(error),
    };
  }

  componentDidCatch(error: Error, _errorInfo: React.ErrorInfo): void {
    const safeInfo = {
      name: error.name || 'RenderError',
      isChunkError: isChunkLoadFailure(error),
      timestamp: new Date().toISOString(),
    };
    this.props.onError?.(safeInfo);
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[FINOVA UI Boundary]', safeInfo);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({hasError: false, isChunkError: false, retryCount: 0});
    }
  }

  private handleInlineRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      isChunkError: false,
      retryCount: prev.retryCount + 1,
    }));
  };

  private handleHardReload = () => {
    if (typeof window !== 'undefined' && window.location) {
      window.location.reload();
    }
  };

  render() {
    const maxRetries = this.props.maxRetries ?? 3;
    if (this.state.hasError) {
      const retriesExhausted = this.state.retryCount >= maxRetries;
      const heading = this.state.isChunkError
        ? 'Pembaruan Modul Diperlukan'
        : this.props.title || 'Terjadi Kesalahan Tampilan';
      const bodyText = this.state.isChunkError
        ? 'Versi terbaru modul halaman belum termuat di browser Anda. Muat ulang halaman untuk melanjutkan.'
        : retriesExhausted
          ? 'Gangguan tampilan masih berlanjut setelah beberapa kali percobaan. Silakan muat ulang halaman.'
          : this.props.description || 'Komponen mengalami gangguan tak terduga. Sesi dan data Anda tetap aman.';

      return (
        <div
          role="alert"
          className="mx-auto my-12 max-w-lg rounded-xl border border-red-200 bg-white p-6 text-center dark:border-red-900/60 dark:bg-slate-900"
        >
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {heading}
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {bodyText}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            {!this.state.isChunkError && !retriesExhausted ? (
              <Button variant="outline" onClick={this.handleInlineRetry}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                {this.props.reloadLabel || 'Muat Ulang Tampilan'}
              </Button>
            ) : null}
            {this.state.isChunkError || retriesExhausted ? (
              <Button variant="primary" onClick={this.handleHardReload}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                {this.props.fullReloadLabel || 'Muat Ulang Halaman'}
              </Button>
            ) : null}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
