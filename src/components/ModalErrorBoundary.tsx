import React from 'react';

interface ModalErrorBoundaryProps {
  title?: string;
  onClose: () => void;
  children: React.ReactNode;
}

interface ModalErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Isolates modal rendering errors so a failure inside an overlay (e.g. options)
 * never propagates to the root AppErrorBoundary and crashes the 3D scene.
 */
export class ModalErrorBoundary extends React.Component<
  ModalErrorBoundaryProps,
  ModalErrorBoundaryState
> {
  constructor(props: ModalErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ModalErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error);
    return { hasError: true, message };
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  private handleClose = (): void => {
    this.setState({ hasError: false, message: '' });
    this.props.onClose();
  };

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(6, 9, 14, 0.86)' }}
          role="dialog"
          aria-modal="true"
          aria-label={this.props.title ?? 'Error en el menú'}
        >
          <div className="max-w-md w-full rounded-md border border-amber-400/35 bg-[#0e141d] p-6 shadow-2xl text-center">
            <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-amber-300">
              {this.props.title ?? 'No se pudo abrir el menú'}
            </h2>
            <p className="mt-2 text-xs text-[#f4f1ea]/80 leading-relaxed">
              Ocurrió un error al mostrar este panel. La partida sigue activa.
            </p>
            {this.state.message && (
              <p className="mt-2 text-[11px] font-mono-num text-rose-300/90 break-words">
                {this.state.message}
              </p>
            )}
            <div className="mt-4 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-4 py-2 rounded-sm bg-amber-500 hover:bg-amber-400 text-[#080c12] text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                Reintentar
              </button>
              <button
                type="button"
                onClick={this.handleClose}
                className="px-4 py-2 rounded-sm border border-white/20 hover:border-white/40 text-[#f4f1ea] text-xs font-semibold uppercase tracking-wider cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
