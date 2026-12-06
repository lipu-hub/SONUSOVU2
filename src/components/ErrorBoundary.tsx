import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Sovu ErrorBoundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--sovu-bg)] px-6 text-[var(--sovu-text)]">
          <div className="max-w-md rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-6 text-center">
            <h1 className="font-display text-lg font-semibold">
              Something interrupted Sovu
            </h1>
            <p className="mt-2 text-xs text-[var(--sovu-muted)]">
              Your saved cloud &amp; local data remain safe. Reload the page to continue cleanly.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-xl bg-[var(--sovu-accent)] px-4 py-2 text-xs font-semibold text-[#111318] cursor-pointer"
            >
              Reload Sovu
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
