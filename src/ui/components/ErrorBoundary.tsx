import { Component, type ErrorInfo, type ReactNode } from 'react';
import { KEYS } from '../../state/store';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * React-felgräns som fångar oväntade renderingfel och ger användaren möjlighet att
 * ladda om eller rensa ett skadat sparat scenario i stället för en vit skärm.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Oväntat fel i Lastsimulator:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetCurrent = () => {
    try {
      localStorage.removeItem(KEYS.current);
    } catch {
      // ignorera om lagring saknas
    }
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#0d1117',
          color: '#e6edf3',
          padding: 24,
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: 520,
            background: '#161b22',
            border: '1px solid #30363d',
            borderRadius: 12,
            padding: 24,
          }}
        >
          <h1 style={{ margin: '0 0 8px', fontSize: 20 }}>Något gick fel i Lastsimulator</h1>
          <p style={{ margin: '0 0 14px', color: '#9ca3af', lineHeight: 1.5 }}>
            Ett oväntat fel avbröt visningen. Om felet uppstod efter en uppdatering eller en importerad fil kan du
            återställa det senast öppna scenariot (dina sparade uppdragsrekord och karriärdata rörs inte).
          </p>
          <pre
            style={{
              margin: '0 0 16px',
              padding: 12,
              background: '#0d1117',
              borderRadius: 8,
              overflowX: 'auto',
              fontSize: 12,
              color: '#f87171',
            }}
          >
            {this.state.error.message || String(this.state.error)}
          </pre>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn primary" onClick={this.handleReload}>
              Ladda om sidan
            </button>
            <button type="button" className="btn" onClick={this.handleResetCurrent}>
              Återställ aktuellt scenario &amp; ladda om
            </button>
          </div>
        </div>
      </div>
    );
  }
}
