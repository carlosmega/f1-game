import { Component, type ReactNode } from 'react';

export class WebGLErrorBoundary extends Component<
  { children: ReactNode; onFallback: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="webgl-fallback">
          <p>WebGL 2 no está disponible en este dispositivo.</p>
          <button type="button" className="btn-primary" onClick={this.props.onFallback}>
            Cambiar a Vista Táctica 2D
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export class SilentPropBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? (this.props.fallback ?? null) : this.props.children;
  }
}
