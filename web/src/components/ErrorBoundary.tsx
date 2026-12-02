import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** What every crash shows: what happened, that nothing was signed, and a way out. */
export function CrashScreen({ message }: { message?: string }) {
  return (
    <div className="crash" role="alert">
      <div className="crash__inner">
        <p className="eyebrow">Error</p>
        <h1 className="crash__title">Something broke on this page</h1>
        <p className="crash__text">
          Nothing was signed or sent. Your files stay encrypted. Reload the page, or go back to the start.
        </p>
        {message && <pre className="crash__message">{message}</pre>}
        <div className="crash__actions">
          <button type="button" className="btn btn--primary btn--md" onClick={() => window.location.reload()}>
            <span className="btn__label">Reload</span>
          </button>
          <a className="btn btn--secondary btn--md" href="/">
            <span className="btn__label">Back to Folio</span>
          </a>
        </div>
      </div>
    </div>
  );
}

/** Last-resort boundary around the whole app, so a render error never leaves a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Folio crashed", error, info.componentStack);
  }

  render() {
    if (this.state.error) return <CrashScreen message={this.state.error.message} />;
    return this.props.children;
  }
}
