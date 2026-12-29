import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Lock, ShieldCheck, UserRound } from 'lucide-react';
import { BiometriaIcone } from './BiometriaIcone';
import { describeBiometria } from '../utils/biometriaTipo';

interface BiometricUnlockProps {
  /** Último utilizador autenticado neste aparelho (chave da credencial). */
  username: string;
  /**
   * Tipo de biometria que o aparelho verifica (`faceId`, `faceAuthentication`,
   * `fingerprintAuthentication`, …). Sem tipo, a tela usa o texto genérico.
   */
  biometryType?: string;
  /** Verifica a biometria e devolve se o prompt foi confirmado. */
  authenticate: (username: string) => Promise<boolean>;
  /** Prompt confirmado: a sessão local é concluída pelo `Login`. */
  onUnlocked: () => void | Promise<void>;
  /** Saída explícita para a senha — o plano B nunca desaparece. */
  onUsePassword: () => void;
  /**
   * Segundo utilizador no aparelho: esquece o último utilizador (o `Login`
   * apaga `gbr_last_login_user`) e abre o formulário vazio, para que ninguém
   * herde a credencial biométrica do anterior.
   */
  onUseAnotherAccount: () => void;
}

/**
 * DESBLOQUEIO BIOMÉTRICO (primeira etapa no mobile)
 *
 * Abre com o último utilizador do aparelho e dispara o prompt do sistema uma
 * única vez, sem teclado. Recusa/cancelamento não prendem: a tela oferece
 * «Tentar novamente» e «Usar senha». Só é montada no casco nativo, quando a
 * política (`canOfferBiometricUnlock`) confirmou capacidade + credencial — no
 * web sem autenticador o acesso continua a ser utilizador + senha.
 */
export const BiometricUnlock: React.FC<BiometricUnlockProps> = ({
  username,
  biometryType,
  authenticate,
  onUnlocked,
  onUsePassword,
  onUseAnotherAccount
}) => {
  const tipo = describeBiometria(biometryType);
  const [status, setStatus] = useState<'prompting' | 'failed' | 'unlocked'>('prompting');
  // O prompt é automático, mas só uma vez: rerenders e o botão de repetir não
  // devem disparar prompts em loop.
  const autoPrompted = useRef(false);

  const runPrompt = useCallback(async () => {
    setStatus('prompting');
    let confirmed = false;
    try {
      confirmed = await authenticate(username);
    } catch (err) {
      console.error('[BiometricUnlock] Falha ao pedir a biometria:', err);
      confirmed = false;
    }

    if (confirmed) {
      setStatus('unlocked');
      await onUnlocked();
      return;
    }
    setStatus('failed');
  }, [authenticate, onUnlocked, username]);

  useEffect(() => {
    if (autoPrompted.current) return;
    autoPrompted.current = true;
    void runPrompt();
  }, [runPrompt]);

  const prompting = status === 'prompting';
  const unlocked = status === 'unlocked';

  return (
    <div
      className="w-full min-h-screen bg-surface text-ink flex flex-col items-center justify-center px-6 pb-safe pt-safe"
      data-testid="biometric-unlock"
    >
      <div className="w-24 h-24 bg-surface border border-border rounded-full flex items-center justify-center shadow-md ring-4 ring-white mb-6">
        {unlocked ? (
          <ShieldCheck size={44} className="text-emerald-500" />
        ) : (
          <BiometriaIcone
            kind={tipo.kind}
            size={44}
            className={prompting ? 'text-accent animate-pulse' : 'text-slate-400'}
          />
        )}
      </div>

      <p className="text-[9px] font-black text-ink-muted uppercase tracking-[0.3em] mb-2">
        Desbloqueio biométrico
      </p>
      {/* O tipo que o aparelho vai pedir, antes de o pedir. */}
      <p
        data-testid="biometric-unlock-type"
        className="text-[10px] font-bold text-ink-muted uppercase tracking-[0.2em] mb-2"
      >
        {tipo.label} · {tipo.detail}
      </p>
      <h1
        className="text-lg font-black text-ink uppercase tracking-[0.12em] text-center break-all mb-4"
        data-testid="biometric-unlock-user"
      >
        {username}
      </h1>

      <div className="h-10 flex items-center justify-center mb-6">
        {prompting && (
          <p className="text-[10px] font-bold text-ink-muted uppercase tracking-widest flex items-center gap-2">
            <Loader2 size={14} className="animate-spin text-accent" />
            {tipo.gesture}
          </p>
        )}
        {unlocked && (
          <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest">
            Biometria confirmada
          </p>
        )}
        {status === 'failed' && (
          <p
            className="text-[10px] font-bold text-amber-600 uppercase tracking-widest text-center px-2"
            data-testid="biometric-unlock-status"
          >
            Biometria não confirmada
          </p>
        )}
      </div>

      <div className="w-full max-w-sm space-y-2.5">
        {status === 'failed' && (
          <button
            type="button"
            onClick={() => void runPrompt()}
            data-testid="biometric-unlock-retry"
            className="w-full bg-accent text-white font-extrabold py-4 rounded-2xl shadow-md active:scale-[0.98] transition-all uppercase tracking-[0.15em] text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <BiometriaIcone kind={tipo.kind} size={18} />
            <span>Tentar novamente</span>
          </button>
        )}

        <button
          type="button"
          onClick={onUsePassword}
          data-testid="biometric-unlock-password"
          className="w-full bg-surface border-2 border-border text-ink font-bold py-3.5 rounded-2xl shadow-sm active:scale-[0.98] transition-all uppercase tracking-[0.12em] text-[11px] flex items-center justify-center gap-2 cursor-pointer"
        >
          <Lock size={16} />
          <span>Usar senha</span>
        </button>

        <button
          type="button"
          onClick={onUseAnotherAccount}
          data-testid="biometric-unlock-other-account"
          className="w-full bg-transparent text-ink-muted hover:text-accent font-bold py-2.5 rounded-2xl active:scale-[0.98] transition-all uppercase tracking-[0.12em] text-[10px] flex items-center justify-center gap-2 cursor-pointer"
        >
          <UserRound size={14} />
          <span>Entrar com outra conta</span>
        </button>

        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest text-center pt-1">
          A senha continua a ser a alternativa neste aparelho
        </p>
      </div>
    </div>
  );
};

export default BiometricUnlock;
