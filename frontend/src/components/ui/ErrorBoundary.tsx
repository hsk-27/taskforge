import { AlertTriangle, RotateCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BrandMark } from './BrandMark';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public override state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(error: Error, info: ErrorInfo): void {
    if (import.meta.env.DEV) {
      console.error('Unhandled UI error:', error, info.componentStack);
    }
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false });
    window.location.assign('/projects');
  };

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="drafting-grid flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
        <div
          role="alert"
          className="w-full max-w-md rounded-[12px] border border-line bg-surface p-6 text-center shadow-raised sm:p-8"
        >
          <div className="mx-auto flex items-center justify-center gap-2.5">
            <BrandMark size="md" />
            <span className="text-sm font-semibold tracking-[-0.02em] text-ink">TaskForge</span>
          </div>
          <span
            className="mx-auto mt-6 flex h-11 w-11 items-center justify-center rounded-[9px] border border-status-failed-line bg-status-failed-bg text-status-failed-fg"
            aria-hidden="true"
          >
            <AlertTriangle className="h-5 w-5" />
          </span>
          <h1 className="mt-4 text-lg font-semibold tracking-tight text-ink">
            Something went wrong
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            An unexpected display error interrupted this view. Reload the page or return to your
            projects workspace.
          </p>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-line-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-hover sm:min-h-[38px]"
            >
              Go to Projects
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] sm:min-h-[38px]"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
