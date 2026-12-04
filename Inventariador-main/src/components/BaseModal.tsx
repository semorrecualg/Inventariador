
import React from 'react';
import { X } from 'lucide-react';

interface BaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}

const BaseModal: React.FC<BaseModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg'
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-6 bg-slate-900/80 backdrop-blur-sm animate-fadeIn">
      <div className={`w-full ${maxWidth} bg-surface rounded-[2.5rem] overflow-hidden shadow-2xl animate-scaleIn border border-border flex flex-col max-h-[90vh]`}>
        <div className="p-8 flex items-center justify-between border-b bg-bg-main">
          <h3 className="text-xl font-bold text-ink uppercase tracking-tight">{title}</h3>
          <button 
            onClick={onClose}
            className="p-3 bg-surface border border-border rounded-2xl text-slate-400 hover:text-ink transition-all shadow-sm active:scale-90"
          >
            <X size={20} />
          </button>
        </div>
        
        <div className="p-8 overflow-y-auto custom-scrollbar">
          {children}
        </div>
      </div>
    </div>
  );
};

export default BaseModal;
