import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Camera,
  UserCheck,
  ShieldAlert,
  Settings,
  RefreshCw
} from 'lucide-react';
import { BiometriaIcone } from './BiometriaIcone';
import {
  registerBiometric,
  isBiometricSupported,
  checkNativeBiometry,
  type NativeBiometryFacts
} from '../services/biometricService';
import { biometricReasonText, type BiometricReason } from '../utils/biometricPolicy';
import {
  describeBiometria,
  passosInscreverRosto,
  avisoRostoAusente,
  type PlataformaAparelho
} from '../utils/biometriaTipo';
import { motion } from 'motion/react';

export type BiometricScreenMode = 'required' | 'fallback';

interface BiometricRegistrationProps {
  username: string;
  /** `required`: aparelho capaz, cadastro obrigatório. `fallback`: aparelho incapaz. */
  mode?: BiometricScreenMode;
  /** Motivo decidido pela política (`resolveBiometricStep`) — vai para a tela. */
  reason?: BiometricReason;
  onComplete: () => void;
  /**
   * Saída explícita e auditada da etapa (o App grava `BIOMETRIC_FALLBACK`).
   * Recebe o motivo: `fallback` quando o aparelho não pode verificar,
   * `registration-failed` quando o cadastro falhou no modo obrigatório.
   */
  onSkip?: (reason: BiometricReason) => void;
}

const DEFAULT_FALLBACK_REASON: BiometricReason = 'device-without-authenticator';

const BiometricRegistration: React.FC<BiometricRegistrationProps> = ({
  username,
  mode = 'required',
  reason,
  onComplete,
  onSkip,
}) => {
  const [status, setStatus] = useState<'idle' | 'registering' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  // O que o aparelho verifica, lido ao plugin: decide o ícone e o texto.
  const [facts, setFacts] = useState<NativeBiometryFacts | null>(null);
  // Painel com os passos para inscrever o rosto no sistema.
  const [showEnrollHelp, setShowEnrollHelp] = useState(false);
  // Resultado da nova leitura, depois de o utilizador voltar das definições.
  const [recheckNote, setRecheckNote] = useState<string | null>(null);

  const tipo = describeBiometria(facts?.biometryType);
  const plataforma: PlataformaAparelho = facts?.platform ?? 'other';

  const refreshFacts = useCallback(async () => {
    try {
      const next = await checkNativeBiometry();
      setFacts(next);
      return next;
    } catch (err) {
      console.warn('[BiometricRegistration] Falha ao ler o tipo de biometria:', err);
      setFacts(null);
      return null;
    }
  }, []);

  useEffect(() => {
    isBiometricSupported().then(setSupported);
    void refreshFacts();
  }, [refreshFacts]);

  // Voltar das definições do sistema é sair do app: ao regressar, o tipo é
  // lido outra vez. Sem isto, o utilizador teria de fechar e abrir o app para
  // o rosto recém-inscrito aparecer.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === 'visible') void refreshFacts();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [refreshFacts]);

  const handleRecheck = async () => {
    const next = await refreshFacts();
    if (next?.status === 'available' && describeBiometria(next.biometryType).kind === 'face') {
      // O painel fica aberto com a boa notícia: fechá-lo faria o aviso
      // desaparecer no mesmo instante em que é lido.
      setRecheckNote('Rosto detetado. Toque em «Cadastrar biometria» para concluir.');
      return;
    }
    setRecheckNote('O rosto ainda não aparece. Confirme os passos e tente outra vez.');
  };

  const handleRegister = async () => {
    try {
      setStatus('registering');
      setErrorMessage(null);

      const success = await registerBiometric(username.toLowerCase().trim());

      if (success) {
        setStatus('success');
        setTimeout(() => {
          onComplete();
        }, 2000);
      } else {
        throw new Error("Não foi possível completar o registro biométrico.");
      }
    } catch (err: unknown) {
      const error = err as Error;
      console.error('Erro no registro biométrico:', error);
      setStatus('error');
      setErrorMessage(error.message || "Erro ao registrar biometria. Tente novamente.");
    }
  };

  // Fase 2: a dispensa só existe onde o aparelho NÃO pode verificar a biometria
  // (WebView do app nativo / hardware sem autenticador). Se o suporte cair
  // depois da decisão, a tela degrada para o fallback em vez de prender o
  // utilizador ou de fingir um cadastro impossível.
  const fallbackMode = mode === 'fallback' || supported === false;
  // Se a política pediu o cadastro (`required`) mas o aparelho afinal não
  // verifica biometria, o motivo real é a falta de hardware — não o
  // `credential-required` decidido antes de o suporte ser conhecido.
  const fallbackReason: BiometricReason =
    mode === 'required' && supported === false
      ? DEFAULT_FALLBACK_REASON
      : reason ?? DEFAULT_FALLBACK_REASON;

  /** Dispensa explícita — sempre com motivo, para o App auditor. */
  const requestSkip = (skipReason: BiometricReason) => {
    if (onSkip) {
      onSkip(skipReason);
      return;
    }
    onComplete();
  };

  const handleFallback = () => requestSkip(fallbackReason);

  // Cadastro OBRIGATÓRIO que falhou (recusa do sensor, credencial rejeitada,
  // tempo esgotado): o utilizador pode tentar outra vez ou sair com uma
  // dispensa explícita e auditada — a tela nunca vira um beco sem saída.
  const handleRegistrationFailureExit = () => requestSkip('registration-failed');

  if (fallbackMode) {
    return (
      <div className="p-6 h-full flex flex-col items-center justify-center text-center bg-bg-main">
        <div className="w-20 h-20 bg-amber-50 rounded-full flex items-center justify-center mb-6">
          <ShieldAlert size={40} className="text-amber-500" />
        </div>
        <h2 className="text-xl font-bold text-ink mb-2 uppercase tracking-tight">Biometria indisponível</h2>
        <p className="text-sm text-ink-muted mb-4 max-w-xs leading-relaxed">
          {biometricReasonText(fallbackReason)}
        </p>
        <p className="text-[11px] font-bold text-ink-muted uppercase tracking-wider mb-8 max-w-xs leading-tight">
          A dispensa vale para esta sessão e fica registada na auditoria.
        </p>
        <button
          onClick={handleFallback}
          className="w-full py-4 bg-accent text-white rounded-2xl font-bold uppercase tracking-widest shadow-lg active:scale-95 transition-all"
        >
          Continuar sem biometria neste aparelho
        </button>
      </div>
    );
  }

  if (supported === null) {
    return (
      <div className="p-6 h-full flex flex-col items-center justify-center text-center bg-bg-main">
        <Loader2 size={40} className="text-accent animate-spin mb-6" />
        <p className="text-xs font-bold text-ink-muted uppercase tracking-widest">A verificar segurança do aparelho...</p>
      </div>
    );
  }

  return (
    <div className="p-6 h-full flex flex-col bg-bg-main overflow-y-auto no-scrollbar">
      <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
        <motion.div 
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="relative mb-8"
        >
          <div className="w-32 h-32 bg-accent/10 rounded-full flex items-center justify-center">
            {status === 'success' ? (
              <CheckCircle2 size={64} className="text-green-500 animate-bounce" />
            ) : status === 'registering' ? (
              <Loader2 size={64} className="text-accent animate-spin" />
            ) : (
              <div className="relative">
                <BiometriaIcone kind={tipo.kind} size={64} className="text-accent" />
                <div className="absolute -bottom-2 -right-2 bg-surface p-1.5 rounded-full shadow-md border border-accent/20">
                  <Camera size={24} className="text-accent" />
                </div>
              </div>
            )}
          </div>
          
          {status === 'idle' && (
            <motion.div 
              animate={{ scale: [1, 1.1, 1] }}
              transition={{ repeat: Infinity, duration: 2 }}
              className="absolute inset-0 border-4 border-accent/20 rounded-full"
            />
          )}
        </motion.div>

        <h2 className="text-2xl font-black text-ink mb-3 uppercase tracking-tighter italic">
          {status === 'success' ? 'REGISTRO CONCLUÍDO!' : 'SEGURANÇA BIOMÉTRICA'}
        </h2>

        {/* Tipo detetado: o utilizador vê o que o aparelho vai pedir. */}
        {status !== 'success' && (
          <div
            data-testid="biometric-type"
            className="mb-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border border-border"
          >
            <BiometriaIcone kind={tipo.kind} size={16} className="text-accent" />
            <span className="text-[10px] font-black text-ink uppercase tracking-widest">
              {tipo.label}
            </span>
            <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
              {tipo.detail}
            </span>
          </div>
        )}

        <p className="text-sm text-ink-muted mb-4 max-w-xs leading-relaxed">
          {status === 'success'
            ? 'Sua biometria foi cadastrada com sucesso. Agora você pode acessar o sistema com o gesto que o aparelho pede.'
            : `Este aparelho verifica ${tipo.label.toLowerCase()}. Toque em cadastrar e ${tipo.gesture.toLowerCase()} quando o sistema pedir.`}
        </p>

        {status === 'idle' && (
          <p className="text-[11px] font-bold text-accent uppercase tracking-wider mb-6 max-w-xs leading-tight">
            Cadastro obrigatório neste aparelho — o acesso só avança com a biometria registada.
          </p>
        )}

        {status === 'error' && (
          <div className="mb-6 p-3 bg-red-50 border border-red-100 rounded-xl flex items-center gap-3 text-left">
            <AlertCircle size={20} className="text-red-500 shrink-0" />
            <p className="text-[10px] font-bold text-red-600 uppercase tracking-wider leading-tight">
              {errorMessage}
            </p>
          </div>
        )}

        {status === 'error' && (
          <p className="text-[11px] font-bold text-ink-muted uppercase tracking-wider mb-6 max-w-xs leading-tight">
            Pode tentar novamente ou continuar sem biometria — a dispensa fica registada na auditoria.
          </p>
        )}

        {/* Rosto: quando o aparelho usa outro gesto, a tela ensina a inscrevê-lo. */}
        {status !== 'success' && !showEnrollHelp && (
          <div className="w-full max-w-xs mb-5">
            <p className="text-[10px] font-bold text-ink-muted leading-tight">
              {avisoRostoAusente(tipo)}
            </p>
            {tipo.kind !== 'face' && (
              <button
                type="button"
                onClick={() => {
                  setShowEnrollHelp(true);
                  setRecheckNote(null);
                }}
                data-testid="biometric-enroll-help"
                className="mt-3 w-full py-3 bg-surface border border-border text-ink rounded-2xl font-bold uppercase tracking-wider text-[10px] flex items-center justify-center gap-2 active:scale-95 transition-all"
              >
                <Settings size={16} />
                Inscrever rosto nas definições
              </button>
            )}
          </div>
        )}

        {status !== 'success' && showEnrollHelp && (
          <div
            data-testid="biometric-enroll-steps"
            className="w-full max-w-xs mb-5 p-4 bg-surface border border-border rounded-2xl text-left"
          >
            <p className="text-[10px] font-black text-ink uppercase tracking-widest mb-2">
              Inscrever o rosto
            </p>
            <ol className="space-y-1.5 mb-3">
              {passosInscreverRosto(plataforma).map((passo, i) => (
                <li key={passo} className="text-[11px] text-ink-muted leading-snug flex gap-2">
                  <span className="font-black text-accent">{i + 1}.</span>
                  <span>{passo}</span>
                </li>
              ))}
            </ol>
            {recheckNote && (
              <p
                data-testid="biometric-enroll-note"
                className="text-[10px] font-bold text-ink uppercase tracking-wider mb-3"
              >
                {recheckNote}
              </p>
            )}
            {tipo.kind !== 'face' && (
              <button
                type="button"
                onClick={() => void handleRecheck()}
                data-testid="biometric-enroll-recheck"
                className="w-full py-3 bg-accent/10 text-accent rounded-xl font-bold uppercase tracking-wider text-[10px] flex items-center justify-center gap-2 active:scale-95 transition-all"
              >
                <RefreshCw size={14} />
                Já inscrevi — verificar
              </button>
            )}
          </div>
        )}

        {(status === 'idle' || status === 'error') && (
          <div className="w-full space-y-4">
            <button 
              onClick={handleRegister}
              className="w-full py-4 bg-accent text-white rounded-2xl font-bold uppercase tracking-widest shadow-lg shadow-accent/20 active:scale-95 transition-all flex items-center justify-center gap-3"
            >
              <UserCheck size={20} />
              {status === 'error' ? 'Tentar novamente' : 'Cadastrar Biometria'}
            </button>

            {status === 'error' && (
              <button
                onClick={handleRegistrationFailureExit}
                className="w-full py-4 bg-surface border border-border text-ink-muted rounded-2xl font-bold uppercase tracking-widest active:scale-95 transition-all"
              >
                Continuar sem biometria neste aparelho
              </button>
            )}
          </div>
        )}

        {status === 'registering' && (
          <p className="text-xs font-bold text-accent uppercase tracking-widest animate-pulse">
            Siga as instruções do seu dispositivo...
          </p>
        )}
      </div>

      <div className="mt-auto pt-6 border-t border-border flex items-center justify-center gap-2 text-ink-muted opacity-50">
        <ShieldCheck size={14} />
        <span className="text-[10px] font-bold uppercase tracking-widest">Proteção de Dados GBR</span>
      </div>
    </div>
  );
};

export default BiometricRegistration;
