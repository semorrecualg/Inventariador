/**
 * DIAGNÓSTICO DA FILA DE ENVIO — «3381 por enviar, porquê?»
 * ============================================================================
 * O selo («N por enviar») diz quantos ativos estão `_is_synced = 0`, mas não
 * diz o que os prende: um registo de outro contrato/filial, um registo em recuo
 * na outbox, uma recusa carimbada pela nuvem ou um registo que nunca passou por
 * nenhuma tentativa apareciam todos iguais. Sem essa separação o operador não
 * sabe se deve esperar, entrar de novo ou corrigir a nuvem.
 *
 * Este módulo é a regra pura (sem Dexie, sem rede): recebe os pendentes, a
 * outbox e a sessão activa, e devolve os grupos com a prioridade em que o
 * operador os deve ler. O serviço (`syncService.diagnosticarFilaEnvio`) lê a
 * base e a nuvem; o ecrã do Gestor só mostra as linhas.
 *
 * Os grupos são exclusivos para somarem o total (semChave, fora da sessão,
 * regra fiscal, em recuo, nunca tentado, pronto). As recusas são contadas à
 * parte, porque uma recusa também está em recuo — é a causa, não um grupo.
 */
import { sanitizeAssetKey } from './assetKey';
import { matchUnitKeys } from './schema';
import { resumirMotivoFalha } from './syncFalha';

/** Registo de `local_assets` com o que o diagnóstico precisa de ler. */
export interface PendenteDaFila {
  primarykey?: unknown;
  id?: unknown;
  tenantId?: unknown;
  _tenantid?: unknown;
  tenantid?: unknown;
  filial?: unknown;
  _unitid?: unknown;
  contacontabil?: unknown;
  conta_contabil?: unknown;
  _syncFailAt?: unknown;
  _syncFailReason?: unknown;
}

/** Entrada de `sync_outbox` (schema v9): tentativas, recuo e último erro. */
export interface EntradaDaOutbox {
  primarykey?: unknown;
  tenantid?: unknown;
  status?: unknown;
  attempts?: unknown;
  next_attempt_at?: unknown;
  last_error?: unknown;
}

export interface SessaoDaFila {
  tenantid: string;
  filial: string;
}

export interface MotivoDeRecusa {
  motivo: string;
  total: number;
  /** Data da recusa mais recente do grupo (ISO), quando o carimbo existe. */
  ultimaEm: string | null;
}

export interface OrigemForaDaSessao {
  origem: string;
  total: number;
}

export interface DiagnosticoFila {
  sessao: SessaoDaFila;
  total: number;
  naSessao: number;
  foraDaSessao: number;
  origensForaDaSessao: OrigemForaDaSessao[];
  semChave: number;
  regraFiscal: number;
  emRecuo: number;
  proximaTentativaEm: number | null;
  nuncaTentados: number;
  prontos: number;
  recusados: number;
  motivos: MotivoDeRecusa[];
  outbox: { total: number; pendentes: number; falhas: number };
  /** Chaves da sessão comparáveis com a nuvem (uso interno do serviço). */
  chavesDaSessao: string[];
  /** Quantas chaves da sessão já têm linha na nuvem; `null` = não comparado. */
  naNuvem: number | null;
  /** `não` na nuvem entre as da sessão; `null` = não comparado. */
  ausentesNaNuvem: number | null;
}

export interface DiagnosticoFilaFormatado extends DiagnosticoFila {
  linhas: string[];
  resumo: string;
}

const chaveDoPendente = (registo: PendenteDaFila): string =>
  sanitizeAssetKey(String(registo.primarykey ?? registo.id ?? ''));

const tenantDoPendente = (registo: PendenteDaFila): string =>
  String(registo.tenantId ?? registo._tenantid ?? registo.tenantid ?? '').trim().toUpperCase();

const filialDoPendente = (registo: PendenteDaFila): string =>
  String(registo.filial ?? registo._unitid ?? '').trim();

const chaveDaOutbox = (tenantid: unknown, primarykey: unknown): string =>
  `${String(tenantid ?? '').trim().toUpperCase()}|${sanitizeAssetKey(primarykey)}`;

const numero = (valor: number): string => valor.toLocaleString('pt-BR');

/**
 * Classifica os pendentes. Leitura pura: nenhum registo é alterado.
 *
 * Ordem dos grupos (cada um retira do seguinte):
 *  1. sem chave — nunca pode subir (não há `primarykey` para o upsert);
 *  2. outro contrato/filial — o ciclo filtra por sessão e nunca os vê;
 *  3. regra fiscal 131105001 — marco fiscal sobe como sincronizado sem envio;
 *  4. em recuo — a nuvem recusou e a outbox empurrou a nova tentativa;
 *  5. nunca tentado — sem envelope na outbox nem recusa carimbada;
 *  6. pronto — o próximo ciclo tenta.
 */
export const diagnosticarPendentes = (input: {
  pendentes: readonly PendenteDaFila[];
  outbox: readonly EntradaDaOutbox[];
  sessao: SessaoDaFila;
  agora?: number;
}): DiagnosticoFila => {
  const agora = input.agora ?? Date.now();
  const tenantDaSessao = String(input.sessao.tenantid ?? '').trim().toUpperCase();
  const filialDaSessao = String(input.sessao.filial ?? '').trim();

  const outboxPorChave = new Map<string, EntradaDaOutbox>();
  let pendentesOutbox = 0;
  let falhasOutbox = 0;
  for (const entrada of input.outbox) {
    outboxPorChave.set(chaveDaOutbox(entrada.tenantid, entrada.primarykey), entrada);
    if (String(entrada.status ?? '').trim().toUpperCase() === 'FALHA') falhasOutbox += 1;
    else pendentesOutbox += 1;
  }

  let naSessao = 0;
  let foraDaSessao = 0;
  let semChave = 0;
  let regraFiscal = 0;
  let emRecuo = 0;
  let nuncaTentados = 0;
  let recusados = 0;
  let proximaTentativaEm: number | null = null;
  const chavesDaSessao: string[] = [];
  const origens = new Map<string, number>();
  const motivos = new Map<string, { total: number; ultimaEm: string | null }>();

  for (const registo of input.pendentes) {
    const chave = chaveDoPendente(registo);
    if (!chave) {
      semChave += 1;
      continue;
    }

    const tenant = tenantDoPendente(registo);
    const filial = filialDoPendente(registo);
    if (tenant !== tenantDaSessao || !matchUnitKeys(filial, filialDaSessao)) {
      foraDaSessao += 1;
      const origem = `${tenant || '(sem contrato)'} / ${filial.toUpperCase() || '(sem filial)'}`;
      origens.set(origem, (origens.get(origem) ?? 0) + 1);
      continue;
    }

    naSessao += 1;
    chavesDaSessao.push(chave);

    const conta = String(registo.contacontabil ?? registo.conta_contabil ?? '').trim();
    if (conta === '131105001') regraFiscal += 1;

    const entrada = outboxPorChave.get(chaveDaOutbox(tenant, chave));
    const motivo = String(registo._syncFailReason ?? '').trim()
      || String(entrada?.last_error ?? '').trim();
    if (motivo) {
      recusados += 1;
      const resumido = resumirMotivoFalha(motivo);
      const anterior = motivos.get(resumido) ?? { total: 0, ultimaEm: null };
      anterior.total += 1;
      const carimbo = String(registo._syncFailAt ?? '').trim();
      if (carimbo && (!anterior.ultimaEm || carimbo > anterior.ultimaEm)) anterior.ultimaEm = carimbo;
      motivos.set(resumido, anterior);
    }

    const proxima = Number(entrada?.next_attempt_at ?? 0);
    if (Number.isFinite(proxima) && proxima > agora) {
      emRecuo += 1;
      if (proximaTentativaEm === null || proxima < proximaTentativaEm) proximaTentativaEm = proxima;
    } else if (!entrada) {
      nuncaTentados += 1;
    }
  }

  const prontos = Math.max(0, naSessao - regraFiscal - emRecuo - nuncaTentados);

  return {
    sessao: { tenantid: tenantDaSessao, filial: filialDaSessao },
    total: input.pendentes.length,
    naSessao,
    foraDaSessao,
    origensForaDaSessao: Array.from(origens, ([origem, total]) => ({ origem, total }))
      .sort((a, b) => b.total - a.total || a.origem.localeCompare(b.origem)),
    semChave,
    regraFiscal,
    emRecuo,
    proximaTentativaEm,
    nuncaTentados,
    prontos,
    recusados,
    motivos: Array.from(motivos, ([motivo, dados]) => ({ motivo, ...dados }))
      .sort((a, b) => b.total - a.total || a.motivo.localeCompare(b.motivo)),
    outbox: {
      total: input.outbox.length,
      pendentes: pendentesOutbox,
      falhas: falhasOutbox
    },
    chavesDaSessao,
    naNuvem: null,
    ausentesNaNuvem: null
  };
};

const hora = (instante: number): string =>
  new Date(instante).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Uma frase para o toast: o que fazer com o número que o operador está a ver. */
const resumoDoDiagnostico = (diag: DiagnosticoFila): string => {
  if (diag.total === 0) return 'A fila está vazia: nenhum ativo pendente neste aparelho.';
  if (diag.naSessao === 0) {
    return `${numero(diag.total)} por enviar, todos de outro contrato/filial — nada sobe nesta sessão.`;
  }
  if (diag.recusados > 0) {
    return `${numero(diag.naSessao)} na sessão: ${numero(diag.recusados)} com recusa — ${diag.motivos[0]?.motivo ?? 'erro sem detalhe'}`;
  }
  if (diag.naNuvem !== null && diag.naNuvem === diag.naSessao) {
    return `${numero(diag.naSessao)} por enviar, mas todos já existem na nuvem — falta só o selo local.`;
  }
  if (diag.emRecuo > 0) {
    return `${numero(diag.naSessao)} na sessão: ${numero(diag.emRecuo)} em recuo na fila.`;
  }
  if (diag.prontos > 0) {
    return `${numero(diag.prontos)} prontos para o próximo ciclo de envio.`;
  }
  return `${numero(diag.naSessao)} na sessão, sem envio possível neste estado.`;
};

/** Texto da sessão: contrato / filial, ou o que falta para o envio acontecer. */
const descricaoDaSessao = (diag: DiagnosticoFila): string => {
  const contrato = diag.sessao.tenantid || '(sem contrato)';
  const filial = diag.sessao.filial || '(sem filial)';
  return `${contrato} / ${filial}`;
};

/** As linhas que o Gestor de Base escreve no log (`[SRE_FILA]`). */
export const formatarDiagnosticoFila = (diag: DiagnosticoFila): DiagnosticoFilaFormatado => {
  const linhas: string[] = [];

  linhas.push(
    `[SRE_FILA] ${numero(diag.total)} ativo(s) com _is_synced=0 · sessão ${descricaoDaSessao(diag)}`
  );

  if (diag.total === 0) {
    linhas.push('[SRE_FILA] Nada por enviar neste aparelho.');
  } else {
    const origens = diag.origensForaDaSessao
      .slice(0, 3)
      .map((origem) => `${origem.origem} (${numero(origem.total)})`)
      .join(', ');
    linhas.push(
      `[SRE_FILA] ${numero(diag.naSessao)} desta sessão · ${numero(diag.foraDaSessao)} de outro contrato/filial`
      + (origens ? `: ${origens}` : '')
    );

    const proxima = diag.proximaTentativaEm === null ? '' : ` (próxima às ${hora(diag.proximaTentativaEm)})`;
    linhas.push(
      `[SRE_FILA] ${numero(diag.prontos)} pronto(s) para o próximo ciclo · `
      + `${numero(diag.emRecuo)} em recuo${proxima} · `
      + `${numero(diag.recusados)} com recusa carimbada · `
      + `${numero(diag.nuncaTentados)} nunca tentado(s)`
    );

    if (diag.regraFiscal > 0) {
      linhas.push(
        `[SRE_FILA] ${numero(diag.regraFiscal)} com conta fiscal 131105001 — marco fiscal sobe como sincronizado, sem envio à nuvem.`
      );
    }
    if (diag.semChave > 0) {
      linhas.push(
        `[SRE_FILA] ${numero(diag.semChave)} sem chave (primarykey) — não podem ser enviados; corrigir a origem.`
      );
    }

    for (const motivo of diag.motivos.slice(0, 5)) {
      const ultima = motivo.ultimaEm ? ` · última ${motivo.ultimaEm.slice(11, 16)}` : '';
      linhas.push(`[SRE_FILA] Recusa ×${numero(motivo.total)}: ${motivo.motivo}${ultima}`);
    }

    if (diag.naNuvem === null) {
      linhas.push('[SRE_FILA] Nuvem não comparada (sem sessão, sem contrato ou leitura falhou) — a contagem local continua válida.');
    } else if (diag.naNuvem === diag.naSessao) {
      linhas.push(
        `[SRE_FILA] Nuvem: todos os ${numero(diag.naSessao)} da sessão já têm linha — não há dados em falta, falta o selo local (o próximo envio só reescreve o mesmo).`
      );
    } else {
      linhas.push(
        `[SRE_FILA] Nuvem: ${numero(diag.naNuvem)} de ${numero(diag.naSessao)} já têm linha · ${numero(diag.ausentesNaNuvem ?? 0)} continuam ausentes lá.`
      );
    }

    linhas.push(
      `[SRE_FILA] Outbox: ${numero(diag.outbox.total)} entrada(s) · ${numero(diag.outbox.pendentes)} pendente(s) · ${numero(diag.outbox.falhas)} com falha.`
    );
  }

  return {
    ...diag,
    linhas,
    resumo: resumoDoDiagnostico(diag)
  };
};
