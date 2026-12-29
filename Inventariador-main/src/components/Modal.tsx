
import React, { useEffect } from 'react';
import { X, AlertTriangle, Info, CheckCircle2, ShieldCheck } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: () => void;
  title: string;
  message?: string;
  type?: 'info' | 'warning' | 'error' | 'success' | 'confirm' | 'security';
  confirmText?: string;
  cancelText?: string;
  showCancel?: boolean;
  children?: React.ReactNode;
}

const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  type = 'info',
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  showCancel = false,
  children
}) => {
  // VOLTAR DO ANDROID FECHA O AVISO.
  //
  // O app não tratava o `backButton` do Capacitor: com um aviso aberto, o
  // botão físico do Android não fazia nada e o operador ficava preso no ecrã —
  // foi o que aconteceu no aviso «Nuvem sem resposta», em campo, sem outra
  // saída. Aqui o voltar faz o mesmo que o botão de fechar e não sai do app.
  // Fora do Android (browser/PWA, testes) o plugin não existe: a falha é
  // ignorada e o aviso continua a fechar-se pelos botões.
  // `onClose` dos chamadores é recriado em cada render: guardado numa ref, o
  // ouvinte regista-se uma vez por aviso aberto em vez de a cada render.
  const fecharRef = React.useRef(onClose);
  useEffect(() => {
    fecharRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let vivo = true;
    let ouvinte: { remove: () => Promise<void> } | undefined;

    import('@capacitor/app')
      .then(async ({ App: CapacitorApp }) => {
        const registado = await CapacitorApp.addListener('backButton', () => {
          fecharRef.current();
        });
        if (vivo) ouvinte = registado;
        else void registado.remove();
      })
      .catch(() => {
        /* sem plugin nativo não há botão de voltar para tratar */
      });

    return () => {
      vivo = false;
      void ouvinte?.remove();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const getIcon = () => {
    switch (type) {
      case 'warning':
      case 'confirm':
        return <AlertTriangle className="text-amber-500" size={32} />;
      case 'error':
        return <X className="text-red-500" size={32} />;
      case 'success':
        return <CheckCircle2 className="text-emerald-500" size={32} />;
      case 'security':
        return <ShieldCheck className="text-blue-600" size={32} />;
      default:
        return <Info className="text-blue-500" size={32} />;
    }
  };

  const getHeaderColor = () => {
    switch (type) {
      case 'warning':
      case 'confirm':
        return 'bg-amber-50 border-amber-100';
      case 'error':
        return 'bg-red-50 border-red-100';
      case 'success':
        return 'bg-emerald-50 border-emerald-100';
      case 'security':
        return 'bg-blue-50 border-blue-100';
      default:
        return 'bg-bg-main border-border';
    }
  };

  return (
    <div className="fixed inset-0 z-[20000] flex items-center justify-center p-6 overflow-y-auto bg-slate-900/80 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-sm my-auto max-h-[calc(100dvh-3rem)] flex flex-col bg-surface rounded-[2.5rem] overflow-hidden shadow-2xl animate-scaleIn border border-border">
        <div className={`p-8 shrink-0 flex flex-col items-center text-center ${getHeaderColor()} border-b`}>
          <div className="mb-4 p-4 bg-surface rounded-2xl shadow-sm">
            {getIcon()}
          </div>
          <h3 className="text-xl font-bold text-ink uppercase tracking-tight">{title}</h3>
        </div>
        
        <div className="p-8 min-h-0 overflow-y-auto">
          {message && (
            <p className="text-ink-muted font-medium leading-relaxed whitespace-pre-wrap break-words">
              {message}
            </p>
          )}
          
          {children}
          
          <div className="mt-8 space-y-3">
            {(type === 'confirm' || showCancel) ? (
              <>
                <button
                  onClick={() => {
                    onConfirm?.();
                    onClose();
                  }}
                  className="w-full py-4 bg-slate-900 text-white rounded-2xl font-bold uppercase tracking-widest text-xs shadow-lg active:scale-[0.98] transition-all"
                >
                  {confirmText}
                </button>
                <button
                  onClick={onClose}
                  className="w-full py-4 bg-accent-soft text-ink-muted rounded-2xl font-bold uppercase tracking-widest text-xs active:scale-[0.98] transition-all"
                >
                  {cancelText}
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  onConfirm?.();
                  onClose();
                }}
                className="w-full py-4 bg-slate-900 text-white rounded-2xl font-bold uppercase tracking-widest text-xs shadow-lg active:scale-[0.98] transition-all"
              >
                {onConfirm ? confirmText : 'OK'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Modal;
