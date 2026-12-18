import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] Nieoczekiwany błąd renderowania:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="studio-bg flex min-h-[100dvh] items-center justify-center p-6">
        <div className="prime-stage w-full max-w-md rounded-3xl p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/35 bg-rose-500/15 text-rose-300">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">Coś poszło nie tak</h1>
          <p className="mt-2 text-sm text-slate-300">
            Wystąpił nieoczekiwany błąd interfejsu. Odśwież stronę, aby bezpiecznie wrócić do gry.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="prime-btn-gold mt-6 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-5 py-3.5 font-bold"
          >
            <RefreshCw className="h-4 w-4" />
            Odśwież stronę
          </button>
        </div>
      </div>
    );
  }
}
