import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let msg = error.message || 'Something went wrong.';
    try {
      const parsed = JSON.parse(msg);
      if (parsed?.error) msg = String(parsed.error);
    } catch {
      // plain text error
    }
    return { hasError: true, message: msg };
  }

  componentDidCatch(error: Error): void {
    console.error('Application error boundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
          <div className="w-full max-w-md border border-neutral-800 bg-neutral-950 p-6 rounded-xl space-y-4">
            <h2 className="text-xl font-semibold tracking-tight">Something interrupted this view</h2>
            <p className="text-sm text-neutral-400 break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2.5 text-sm font-medium bg-white text-black rounded-lg hover:bg-neutral-200 transition-colors"
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
