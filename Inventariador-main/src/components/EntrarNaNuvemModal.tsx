import React, { useState } from 'react';
import { Cloud, Loader2 } from 'lucide-react';
import { estabelecerSessaoNuvem } from '../services/supabaseService';

interface EntrarNaNuvemModalProps {
  /** E-mail já conhecido (o do login local), para o operador só digitar a senha. */
  emailInicial?: string;
  /** Chamado quando há sessão da nuvem para o e-mail pedido. */
  onSucesso: () => void;
  /** Chamado quando o operador fecha sem entrar. */
  onCancelar: () => void;
}

/**
 * ENTRAR NA NUVEM — aberto na troca para Base Oficial
 * ============================================================================
 * A troca avisava «exige sessão autenticada no Supabase — se ainda não
 * autenticou, verá a base vazia» e não abria formulário nenhum: o operador
 * ficava na base vazia sem forma de entrar (só saíndo da conta). Este modal
 * pede e-mail e senha na hora e abre a sessão com `estabelecerSessaoNuvem`, a
 * mesma porta usada pelo login local em Base Oficial.
 */
const EntrarNaNuvemModal: React.FC<EntrarNaNuvemModalProps> = ({
  emailInicial = '',
  onSucesso,
  onCancelar
}) => {
  const [email, setEmail] = useState(emailInicial);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [aEntrar, setAEntrar] = useState(false);

  const entrar = async () => {
    if (aEntrar) return;
    setErro(null);
    if (!email.trim() || !senha) {
      setErro('Informe o e-mail e a senha da nuvem.');
      return;
    }
    setAEntrar(true);
    try {
      const ok = await estabelecerSessaoNuvem(email.trim(), senha);
      if (ok) onSucesso();
      else setErro('Não foi possível entrar. Verifique o e-mail, a senha e a internet.');
    } finally {
      setAEntrar(false);
    }
  };

  return (
    <div
      data-testid="modal-entrar-na-nuvem"
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm space-y-5 rounded-2xl border border-sky-800/60 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-start gap-4">
          <div className="shrink-0 rounded-xl border border-sky-900/50 bg-sky-950 p-3 text-sky-400">
            <Cloud className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-100">
              Entrar na nuvem
            </h3>
            <p className="text-[8px] font-bold uppercase tracking-widest text-ink-muted">
              A Base Oficial precisa da sua sessão para mostrar os dados.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <input
            type="email"
            autoComplete="username"
            placeholder="E-mail da nuvem"
            value={email}
            onChange={(e) => { setEmail(e.target.value); setErro(null); }}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="password"
            autoComplete="current-password"
            placeholder="Senha da nuvem"
            value={senha}
            onChange={(e) => { setSenha(e.target.value); setErro(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') void entrar(); }}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          {erro && <p className="text-[9px] font-bold uppercase text-rose-300">{erro}</p>}
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onCancelar}
            disabled={aEntrar}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-3 text-[9px] font-bold uppercase tracking-wider text-slate-300 transition-all active:scale-95 hover:bg-slate-700 disabled:opacity-50"
          >
            Agora não
          </button>
          <button
            type="button"
            onClick={() => { void entrar(); }}
            disabled={aEntrar}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-sky-500 bg-sky-650 py-3 text-[9px] font-bold uppercase tracking-wider text-white transition-all active:scale-95 hover:bg-sky-700 disabled:opacity-50"
          >
            {aEntrar && <Loader2 size={12} className="animate-spin" />}
            {aEntrar ? 'Entrando' : 'Entrar'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default EntrarNaNuvemModal;
