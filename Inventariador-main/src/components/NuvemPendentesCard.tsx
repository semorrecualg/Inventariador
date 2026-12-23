import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  UploadCloud,
  Loader2,
  LogIn,
  X
} from 'lucide-react';
import { DatabaseMode } from '../types';
import { getSyncQueueLength, lerFilaDoCartao } from '../services/syncService';
import { contarAuditoriaDeLado, devolverEventosDeLado } from '../services/auditoriaNuvem';
import { pareceFaltaDeSessao } from '../utils/sessaoNuvem';
import { logger } from '../utils/logger';

/**
 * «O QUE ESTÁ FEITO AINDA NÃO ESTÁ NA BASE OFICIAL»
 * ============================================================================
 * A conferência no campo grava no aparelho — é o desenho offline-first, e está
 * certo. O que faltava era o operador saber, em qualquer ecrã, quantos ativos
 * ainda não chegaram ao Supabase e ter UM botão que os enviasse sem procurar o
 * Gestor de Sincronização.
 *
 * Este cartão responde a isso e aparece por cima de todas as telas depois do
 * login (está montado no `App`, não em cada ecrã):
 *   - BASE OFICIAL — conta os ativos pendentes deste contrato/filial e oferece
 *     «Enviar»: o mesmo `syncFromCloud` do resto do app (envia as alterações
 *     locais e traz o que mudou na nuvem), por isso não há um segundo caminho
 *     de envio para divergir do primeiro.
 *   - BASE LOCAL — modo offline para trabalhar sem dados/internet: tudo o que
 *     é feito fica guardado no aparelho e sobe para o Supabase quando houver
 *     rede e o operador ativar a Base Oficial. O cartão diz isso e oferece
 *     «Ativar Base Oficial», em vez de um botão que não faria nada enquanto a
 *     nuvem estiver desligada.
 *
 * NÃO consulta o perfil nem as permissões: qualquer nível de acesso vê o mesmo
 * aviso e pode carregar no mesmo botão. A autorização de escrita continua a ser
 * a da nuvem (RLS), não uma barreira nova do app.
 *
 * O cartão minimiza-se para uma pastilha (o campo tem pouco ecrã) e desaparece
 * quando não há nada por enviar, para não tapar trabalho nenhum.
 *
 * TRILHA POSTA DE LADO: um evento recusado 5 vezes sai da fila e só aparecia no
 * Gestor de Base. Aqui o operador vê o número e tem «Devolver à fila», em
 * qualquer ecrã: a devolução é local (não precisa de rede) e o evento volta a
 * tentar subir no envio seguinte.
 */

/** Cadência da contagem local (mesma ordem de grandeza do selo do cabeçalho). */
export const INTERVALO_CONTAGEM_PENDENTES_MS = 5000;
/** Quanto tempo o «tudo na Base Oficial» fica visível antes de desaparecer. */
export const FEEDBACK_CONCLUIDO_MS = 5000;

interface NuvemPendentesCardProps {
  /** Modo activo: BASE LOCAL (`INTERNAL`) ou BASE OFICIAL (nuvem). */
  databaseMode: DatabaseMode;
  /** Build com chaves do Supabase — sem elas não há Base Oficial para ligar. */
  hasSupabase: boolean;
  /** Envio/pull em curso (estado do `App`, partilhado com o resto do app). */
  isSyncing: boolean;
  /** Último erro de sincronização, quando existe. */
  syncError?: string | null;
  /**
   * Chaves que a Nuvem ACEITOU no último envio (`processedCount` da fila).
   * É a única prova de que algo chegou à Base Oficial: a caixa verde só
   * aparece com este número acima de zero.
   */
  aceitesNoUltimoEnvio?: number;
  /** Envia as alterações locais e atualiza a partir da nuvem. */
  onSync: () => void;
  /** Sessão da nuvem ausente: sair e entrar outra vez. */
  onReautenticar?: () => void;
  /** Base Local activa: pedir a troca para a Base Oficial. */
  onAtivarBaseOficial?: () => void;
  /** Abre o Gestor de Sincronização (detalhe da fila e dos motivos). */
  onAbrirGestor?: () => void;
  /**
   * Tenta subir outra vez só os ativos que ficaram com falha de envio.
   * O pedido é dirigido: o recuo da outbox não trava estas chaves.
   */
  onRetryFailed?: () => void | Promise<void>;
}

const formatarNumero = (valor: number): string => valor.toLocaleString('pt-BR');

const encurtar = (texto: string, limite = 90): string =>
  texto.length > limite ? `${texto.slice(0, limite - 1)}…` : texto;

export const NuvemPendentesCard: React.FC<NuvemPendentesCardProps> = ({
  databaseMode,
  hasSupabase,
  isSyncing,
  syncError,
  aceitesNoUltimoEnvio = 0,
  onSync,
  onReautenticar,
  onAtivarBaseOficial,
  onAbrirGestor,
  onRetryFailed
}) => {
  const [ativosPendentes, setAtivosPendentes] = useState(0);
  /** Pendentes com carimbo de recusa (`_syncFailAt`): já falharam a subir. */
  const [falhasDeEnvio, setFalhasDeEnvio] = useState(0);
  /** Motivo da recusa mais recente (`_syncFailReason`), quando existe. */
  const [motivoDaFalha, setMotivoDaFalha] = useState<string | null>(null);
  const [aReenviarFalhas, setAReenviarFalhas] = useState(false);
  const [fotosPendentes, setFotosPendentes] = useState(0);
  /** Eventos da trilha recusados 5 vezes: estão de lado, fora da fila activa. */
  const [trilhaDeLado, setTrilhaDeLado] = useState(0);
  const [aDevolver, setADevolver] = useState(false);
  const [minimizado, setMinimizado] = useState(false);
  /**
   * Caixa de confirmação do fim de uma ação.
   * `tom: 'nuvem'` só quando a Nuvem aceitou chaves — é o único caso verde.
   * Devolver eventos à fila, ou terminar sem nada aceite, fica neutro.
   */
  const [confirmacao, setConfirmacao] = useState<{
    titulo: string;
    detalhe: string;
    tom: 'nuvem' | 'local';
  } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [online, setOnline] = useState<boolean>(() => navigator.onLine);
  const houveTentativaRef = useRef(false);
  /** O envio chegou a arrancar? Distingue «terminou» de «nem começou». */
  const envioIniciadoRef = useRef(false);
  /**
   * Maior número de aceites já visto. O ciclo de fundo de 60 s sobe-o sem
   * passar por `isSyncing`; um aumento é a mesma prova de aceite do botão.
   */
  const aceitesVistosRef = useRef(Math.max(0, Number(aceitesNoUltimoEnvio) || 0));

  const baseOficial = databaseMode !== DatabaseMode.INTERNAL;
  const totalPendentes = ativosPendentes + fotosPendentes;

  const contar = useCallback(async (): Promise<number> => {
    try {
      // Uma leitura só da tabela: pendentes, falhas e o motivo vêm juntos.
      const [fila, fotos, deLado] = await Promise.all([
        lerFilaDoCartao(),
        getSyncQueueLength(),
        contarAuditoriaDeLado()
      ]);
      const ativos = fila.pendentes;
      setAtivosPendentes(ativos);
      setFalhasDeEnvio(fila.falhas);
      setMotivoDaFalha(fila.motivoDaUltimaRecusa ?? null);
      setFotosPendentes(fotos);
      setTrilhaDeLado(deLado);
      return ativos + fotos;
    } catch (err) {
      logger.warn('>>> [NuvemPendentes] Falha ao contar pendentes:', err);
      return 0;
    }
  }, []);

  useEffect(() => {
    void contar();
    const intervalo = setInterval(() => void contar(), INTERVALO_CONTAGEM_PENDENTES_MS);

    const aoEscrever = () => void contar();
    const aoVoltarRede = () => {
      setOnline(true);
      void contar();
    };
    const aoPerderRede = () => setOnline(false);

    window.addEventListener('gbr_physical_write', aoEscrever);
    window.addEventListener('gbr_photo_synced', aoEscrever);
    window.addEventListener('online', aoVoltarRede);
    window.addEventListener('offline', aoPerderRede);

    return () => {
      clearInterval(intervalo);
      window.removeEventListener('gbr_physical_write', aoEscrever);
      window.removeEventListener('gbr_photo_synced', aoEscrever);
      window.removeEventListener('online', aoVoltarRede);
      window.removeEventListener('offline', aoPerderRede);
    };
  }, [contar]);

  /**
   * Fim de um envio: a contagem é refeita e o cartão diz o que aconteceu. Sem
   * isto, o operador via o botão voltar ao normal sem saber se algo subiu — e a
   * garantia que ele pediu («tudo está na Base Oficial») ficava por confirmar.
   */
  useEffect(() => {
    const aceites = Math.max(0, Number(aceitesNoUltimoEnvio) || 0);
    const subiu = aceites > aceitesVistosRef.current;
    aceitesVistosRef.current = aceites;

    if (isSyncing) {
      houveTentativaRef.current = true;
      envioIniciadoRef.current = true;
      return;
    }
    // O número subiu sem o botão: foi o ciclo de fundo que aceitou chaves.
    if (subiu) houveTentativaRef.current = true;
    if (!houveTentativaRef.current) return;
    houveTentativaRef.current = false;

    let activo = true;
    void (async () => {
      const restantes = await contar();
      if (!activo) return;
      if (restantes > 0) {
        setAviso('Continua pendente — veja Detalhes para o motivo.');
        return;
      }
      setAviso(null);
      // O envio terminou com erro: não há prova nenhuma e «nada por enviar»
      // seria falso — alguma coisa ficou por subir.
      if (syncError) {
        setAviso('O envio não concluiu — veja Detalhes para o motivo.');
        return;
      }
      const aceitesConfirmados = aceites;
      if (aceitesConfirmados > 0) {
        // Só aqui há prova: a fila devolveu chaves que a Nuvem aceitou.
        setConfirmacao({
          titulo: 'Tudo na Base Oficial',
          detalhe: aceitesConfirmados === 1
            ? '1 ativo aceite pela Nuvem.'
            : `${formatarNumero(aceitesConfirmados)} ativos aceites pela Nuvem.`,
          tom: 'nuvem'
        });
      } else {
        // Nada foi aceite: não se promete Nuvem nenhuma.
        setConfirmacao({
          titulo: 'Nada mais por enviar deste aparelho',
          detalhe: 'A Nuvem não aceitou nenhum ativo neste envio.',
          tom: 'local'
        });
      }
    })();

    return () => {
      activo = false;
    };
  }, [isSyncing, contar, aceitesNoUltimoEnvio, syncError]);

  useEffect(() => {
    if (!confirmacao) return;
    const tempo = setTimeout(() => setConfirmacao(null), FEEDBACK_CONCLUIDO_MS);
    return () => clearTimeout(tempo);
  }, [confirmacao]);

  useEffect(() => {
    if (!aviso) return;
    const tempo = setTimeout(() => setAviso(null), FEEDBACK_CONCLUIDO_MS);
    return () => clearTimeout(tempo);
  }, [aviso]);

  /**
   * Devolve à fila os eventos da trilha que estavam de lado.
   *
   * A devolução é local (só limpa o carimbo no aparelho), por isso funciona
   * sem rede e em Base Local. Com Base Oficial e rede, o envio arranca logo
   * para o evento não esperar o próximo ciclo de 60 s.
   */
  const aoDevolverTrilha = async () => {
    setADevolver(true);
    try {
      const n = await devolverEventosDeLado();
      await contar();
      if (n === 0) {
        setAviso('Não havia eventos de lado para devolver.');
        return;
      }
      setConfirmacao({
        titulo: n === 1
          ? '1 evento da trilha voltou à fila'
          : `${formatarNumero(n)} eventos da trilha voltaram à fila`,
        detalhe: 'Sobem no próximo envio. Se voltarem a falhar, aparecem aqui outra vez.',
        tom: 'local'
      });
      const faltaSessao = !!syncError && pareceFaltaDeSessao(syncError);
      if (baseOficial && online && !faltaSessao) onSync();
    } catch (err) {
      logger.warn('>>> [NuvemPendentes] Falha ao devolver eventos da trilha:', err);
      setAviso('Não foi possível devolver os eventos agora.');
    } finally {
      setADevolver(false);
    }
  };

  /**
   * «Tentar de novo» só nos que falharam. Depois da tentativa a contagem é
   * refeita: o cartão diz quantos continuam com falha, sem prometer nada.
   */
  const aoReenviarFalhas = async () => {
    if (!onRetryFailed) return;
    setAReenviarFalhas(true);
    setAviso(null);
    try {
      await onRetryFailed();
      await contar();
    } catch (err) {
      logger.warn('>>> [NuvemPendentes] Falha ao tentar de novo os ativos com falha:', err);
      setAviso('Não foi possível tentar de novo agora.');
    } finally {
      setAReenviarFalhas(false);
    }
  };

  const posicao = { bottom: 'calc(env(safe-area-inset-bottom, 0px) + 5.5rem)' } as React.CSSProperties;

  if (confirmacao) {
    // Verde só no aceite da Nuvem. Os outros casos são neutros: dizer «tudo na
    // Base Oficial» sem uma chave aceite era a promessa que o campo desmentia.
    const verde = confirmacao.tom === 'nuvem';
    return (
      <div id="nuvem-pendentes-card" style={posicao} className="fixed inset-x-3 z-[9500] animate-fadeIn">
        <div
          data-tom={confirmacao.tom}
          className={`flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 shadow-xl ${
            verde
              ? 'border-emerald-200 bg-emerald-50'
              : 'border-slate-300 bg-surface'
          }`}
        >
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              verde ? 'bg-emerald-100 text-emerald-700' : 'bg-accent-soft text-ink-muted'
            }`}
          >
            {verde ? <CheckCircle2 size={18} /> : <Cloud size={18} />}
          </div>
          <div className="min-w-0 flex-1">
            <p
              className={`text-[10px] font-black uppercase leading-tight tracking-wider ${
                verde ? 'text-emerald-900' : 'text-ink'
              }`}
            >
              {confirmacao.titulo}
            </p>
            <p
              className={`mt-0.5 truncate text-[8px] font-bold uppercase tracking-wide ${
                verde ? 'text-emerald-800/80' : 'text-ink-muted'
              }`}
            >
              {confirmacao.detalhe}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (totalPendentes === 0 && trilhaDeLado === 0) return null;

  // Só há eventos de lado: o cartão fala deles, não de «0 ativos pendentes».
  const soTrilhaDeLado = totalPendentes === 0;

  if (minimizado) {
    return (
      <button
        id="nuvem-pendentes-card"
        type="button"
        style={posicao}
        onClick={() => setMinimizado(false)}
        title="Mostrar o aviso da Base Oficial"
        className={`fixed left-3 z-[9500] flex items-center gap-1.5 rounded-full border px-3 py-2 text-[9px] font-black uppercase tracking-widest shadow-lg active:scale-95 ${
          baseOficial
            ? 'border-amber-300 bg-amber-50 text-amber-800'
            : 'border-slate-300 bg-surface text-ink'
        }`}
      >
        <Cloud size={12} />
        <span>
          {totalPendentes > 0
            ? `${formatarNumero(totalPendentes)} por enviar`
            : `${formatarNumero(trilhaDeLado)} de lado`}
        </span>
      </button>
    );
  }

  const faltaSessao = !!syncError && pareceFaltaDeSessao(syncError);
  const destino = baseOficial ? 'para a Base Oficial' : 'guardados aqui';
  // Sem ativos mas com fotos na fila (os dados subiram, as imagens não) o
  // título tem de falar das fotos — «0 ativos» não diria nada de útil.
  const titulo = soTrilhaDeLado
    ? 'Eventos da trilha de lado'
    : ativosPendentes === 0
      ? `${formatarNumero(fotosPendentes)} ${fotosPendentes === 1 ? 'foto' : 'fotos'} ${destino}`
      : `${formatarNumero(ativosPendentes)} ${ativosPendentes === 1 ? 'ativo' : 'ativos'} ${destino}`;

  const detalheFotos = ativosPendentes > 0 && fotosPendentes > 0
    ? ` + ${formatarNumero(fotosPendentes)} ${fotosPendentes === 1 ? 'foto' : 'fotos'}`
    : '';

  // O subtítulo é a resposta à dúvida «onde isto vai parar?»: muda com o modo e
  // com o estado da rede/sessão, em vez de repetir sempre a mesma frase.
  const subtitulo = soTrilhaDeLado
    ? aviso ?? 'A nuvem recusou estes eventos 5 vezes. Devolva-os à fila para tentar outra vez — nada foi apagado.'
    : !baseOficial
    ? 'Base Local (offline): tudo fica guardado neste aparelho e sobe para a Base Oficial quando tiver internet e ativar o modo oficial.'
    : faltaSessao
      ? 'Sem sessão da nuvem neste aparelho — entre de novo para enviar.'
      : syncError
        ? encurtar(syncError)
        : aviso
          ? aviso
          : !online
            ? 'Sem rede — os ativos ficam guardados e sobem quando o sinal voltar.'
            : `Feito neste aparelho e ainda fora do Supabase${detalheFotos}.`;

  const acaoLabel = faltaSessao
    ? 'Entrar'
    : !baseOficial
      ? 'Ativar Base Oficial'
      : isSyncing
        ? 'A enviar…'
        : 'Enviar';

  const acaoDesativada = faltaSessao
    ? !onReautenticar
    : !baseOficial
      ? !hasSupabase || isSyncing || !onAtivarBaseOficial
      : isSyncing || !online;

  const aoAcionar = () => {
    if (faltaSessao) {
      onReautenticar?.();
      return;
    }
    if (!baseOficial) {
      onAtivarBaseOficial?.();
      return;
    }
    setAviso(null);
    envioIniciadoRef.current = false;
    onSync();

    // O `syncFromCloud` recusa em silêncio quando não há filial resolvida ou o
    // aparelho está blindado: sem esta verificação o operador carregava em
    // «Enviar» e nada acontecia. Se o envio não arrancou, o cartão di-lo.
    setTimeout(() => {
      if (envioIniciadoRef.current) return;
      void (async () => {
        const restantes = await contar();
        if (restantes > 0) {
          setAviso('Nada foi enviado — confirme a unidade de trabalho ou abra Detalhes.');
        }
      })();
    }, 2500);
  };

  const cores = faltaSessao || syncError
    ? {
        caixa: 'border-red-200 bg-red-50',
        icone: 'bg-red-100 text-red-600',
        titulo: 'text-red-900',
        sub: 'text-red-700/80',
        botao: 'bg-red-600 text-white shadow-red-600/20'
      }
    : baseOficial
      ? {
          caixa: 'border-amber-300 bg-amber-50',
          icone: 'bg-amber-100 text-amber-700',
          titulo: 'text-amber-900',
          sub: 'text-amber-800/80',
          botao: 'bg-amber-600 text-white shadow-amber-600/20'
        }
      : {
          caixa: 'border-slate-300 bg-surface',
          icone: 'bg-accent-soft text-ink-muted',
          titulo: 'text-ink',
          sub: 'text-ink-muted',
          botao: 'bg-slate-800 text-white shadow-slate-800/20'
        };

  return (
    <div id="nuvem-pendentes-card" style={posicao} className="fixed inset-x-3 z-[9500] animate-fadeIn">
      <div className={`rounded-2xl border px-3 py-2.5 shadow-xl ${cores.caixa}`}>
        <div className="flex items-start gap-2.5">
          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${cores.icone}`}>
            {isSyncing ? (
              <Loader2 size={18} className="animate-spin" />
            ) : faltaSessao || syncError ? (
              <AlertTriangle size={18} />
            ) : baseOficial ? (
              <UploadCloud size={18} />
            ) : (
              <Cloud size={18} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className={`text-[10px] font-black uppercase leading-tight tracking-wider ${cores.titulo}`}>
              {titulo}
            </p>
            <p className={`mt-0.5 line-clamp-2 text-[8px] font-bold uppercase leading-tight tracking-wide ${cores.sub}`}>
              {subtitulo}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMinimizado(true)}
            aria-label="Minimizar aviso da nuvem"
            className="-mr-1 -mt-1 rounded-lg p-1.5 text-slate-400 active:scale-90"
          >
            <X size={14} />
          </button>
        </div>

        {falhasDeEnvio > 0 && (
          <div className="mt-2 rounded-xl border border-red-300 bg-red-50 px-2 py-1.5">
            <div className="flex items-center gap-2">
              <AlertTriangle size={12} className="shrink-0 text-red-600" />
              <p className="min-w-0 flex-1 text-[8px] font-bold uppercase leading-tight tracking-wide text-red-800">
                {falhasDeEnvio === 1
                  ? '1 ativo com falha de envio'
                  : `${formatarNumero(falhasDeEnvio)} ativos com falha de envio`}
              </p>
              {onRetryFailed && (
                <button
                  id="nuvem-reenviar-falhas-btn"
                  type="button"
                  onClick={() => void aoReenviarFalhas()}
                  disabled={aReenviarFalhas || isSyncing || !online}
                  className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1.5 text-[8px] font-black uppercase tracking-widest text-white shadow-sm active:scale-95 disabled:opacity-40"
                >
                  {aReenviarFalhas ? 'A tentar…' : 'Tentar de novo'}
                </button>
              )}
            </div>
            {motivoDaFalha && (
              // O motivo vem da recusa mais recente (`_syncFailReason`): o
              // operador vê o que corrigir antes de tentar outra vez.
              <p
                id="nuvem-motivo-falha"
                title={motivoDaFalha}
                className="mt-1 line-clamp-2 text-[8px] font-bold uppercase leading-tight tracking-wide text-red-700/80"
              >
                Última recusa: {encurtar(motivoDaFalha)}
              </p>
            )}
          </div>
        )}

        {trilhaDeLado > 0 && (
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-2 py-1.5">
            <AlertTriangle size={12} className="shrink-0 text-red-600" />
            <p className="min-w-0 flex-1 text-[8px] font-bold uppercase leading-tight tracking-wide text-red-800">
              {trilhaDeLado === 1
                ? '1 evento da trilha está de lado'
                : `${formatarNumero(trilhaDeLado)} eventos da trilha estão de lado`}
            </p>
            <button
              id="nuvem-devolver-trilha-btn"
              type="button"
              onClick={() => void aoDevolverTrilha()}
              disabled={aDevolver}
              className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1.5 text-[8px] font-black uppercase tracking-widest text-white shadow-sm active:scale-95 disabled:opacity-40"
            >
              {aDevolver ? 'A devolver…' : 'Devolver à fila'}
            </button>
          </div>
        )}

        <div className="mt-2 flex items-center gap-2">
          {!soTrilhaDeLado && (
            <button
              id="nuvem-acao-btn"
              type="button"
              onClick={aoAcionar}
              disabled={acaoDesativada}
              title={!baseOficial && !hasSupabase ? 'Este build não tem as chaves do Supabase.' : subtitulo}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[9px] font-black uppercase tracking-widest shadow-md transition-all active:scale-[0.98] disabled:opacity-40 ${cores.botao}`}
            >
              {faltaSessao ? <LogIn size={12} /> : isSyncing ? <Loader2 size={12} className="animate-spin" /> : <UploadCloud size={12} />}
              <span>{acaoLabel}</span>
            </button>
          )}
          {onAbrirGestor && (
            <button
              type="button"
              onClick={onAbrirGestor}
              className={`rounded-xl border border-border bg-surface/70 px-3 py-2.5 text-[9px] font-black uppercase tracking-widest text-ink-muted active:scale-95 ${
                soTrilhaDeLado ? 'ml-auto' : ''
              }`}
            >
              Detalhes
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default NuvemPendentesCard;
