import React from 'react';
import { ArrowLeft } from 'lucide-react';

interface BackButtonProps {
  onClick: () => void;
}

/**
 * «Voltar» — só a seta, no sentido da navegação.
 *
 * Padrão seguido (Apple HIG «Toolbars» e Material 3 «Top app bar»): o botão de
 * voltar é um ícone, nunca um rótulo com o texto «Voltar». O significado fica
 * no `aria-label`/`title`, que o leitor de ecrã e o toque longo anunciam.
 */
const BackButton: React.FC<BackButtonProps> = ({ onClick }) => {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Voltar"
      title="Voltar"
      className="w-10 h-10 shrink-0 rounded-xl bg-surface border border-border flex items-center justify-center text-ink active:scale-90 transition-all"
    >
      <ArrowLeft size={20} strokeWidth={2.5} />
    </button>
  );
};

export default BackButton;
