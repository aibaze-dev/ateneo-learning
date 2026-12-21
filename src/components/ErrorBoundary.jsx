import { Component } from 'react';
import { Button } from './ui/button';

// The panel's own texts. A public store passes the ones of its language (`copy`:
// errorTitle, errorText and errorRetry of the `storefront` texts in shared/locales).
const PANEL_COPY = { errorTitle: 'No pudimos cargar esta pantalla', errorText: 'Puede que el link ya no exista o que haya un problema de conexión.', errorRetry: 'Volver a intentar' };

// Queries throw while rendering when the server rejects them (bad link, lost access).
export default class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error, info) { this.props.onError?.(error, info); }
  render() {
    if (!this.state.failed) return this.props.children;
    const copy = this.props.copy ?? PANEL_COPY;
    return <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{copy.errorTitle}</h1>
      <p className="text-sm leading-6 text-muted-foreground">{copy.errorText}</p>
      <Button variant="outline" onClick={() => window.location.reload()}>{copy.errorRetry}</Button>
    </div>;
  }
}
