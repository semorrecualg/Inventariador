// src/utils/diarioDeBordo.ts
// Diário de Bordo local — agenda, item 1.
//
// Hoje uma falha no campo morre no registo da consola: não fica prova. Este
// diário guarda as falhas numa tabela local própria, com tecto de linhas, e
// deixa o operador exportá-las como texto num toque.
//
// Escrever no diário nunca pode quebrar a ação que o chamou: uma falha aqui é
// ignorada. Sem rede e sem servidor — o texto sai do aparelho.
import { db } from '../services/sqliteService';
import type { EntradaDoDiario } from '../services/diarioDeBordoSchema';
import { APP_VERSION } from './appVersion';
import { getCurrentTenantid } from './tenantAtual';

export type { EntradaDoDiario };

/** Tecto de linhas: a mais antiga sai quando o diário passa disto. */
export const TECTO_DO_DIARIO = 500;

/** Ações que hoje escrevem no diário. */
export const ACAO_LEITURA = 'LEITURA';
export const ACAO_ENVIO = 'ENVIO';

const MENSAGEM_MAX = 300;

export type NovaEntrada = {
  acao: string;
  ativo?: string | null;
  mensagem: string;
  tenantid?: string | null;
  filial?: string | null;
};

/** Texto limpo ou `null`: um campo vazio não é um dado. */
const textoOuNulo = (valor: string | null | undefined): string | null =>
  String(valor ?? '').trim() || null;

/**
 * Escreve uma entrada e corta a mais antiga se o diário passar do tecto.
 * Uma falha aqui é ignorada: o chamador não fica à espera.
 */
export const registarNoDiario = async ({
  acao,
  ativo = null,
  mensagem,
  tenantid,
  filial
}: NovaEntrada): Promise<void> => {
  try {
    await db.diario.add({
      hora: new Date().toISOString(),
      acao,
      ativo,
      mensagem: mensagem.slice(0, MENSAGEM_MAX),
      tenantid: textoOuNulo(tenantid),
      filial: textoOuNulo(filial),
      versao: APP_VERSION
    });
    const total = await db.diario.count();
    if (total > TECTO_DO_DIARIO) {
      const antigas = await db.diario.orderBy('id').limit(total - TECTO_DO_DIARIO).primaryKeys();
      await db.diario.bulkDelete(antigas);
    }
  } catch {
    // O diário é uma prova a mais; nunca pode quebrar a gravação ou o envio.
  }
};

/** A falha de uma leitura, escrita pelos dois leitores. */
export const registarFalhaDeLeitura = (
  ativo: string,
  mensagem: string,
  origem?: { tenantid?: string | null; filial?: string | null }
): void => {
  void registarNoDiario({
    acao: ACAO_LEITURA,
    ativo,
    mensagem,
    tenantid: origem?.tenantid,
    filial: origem?.filial
  });
};

/**
 * A origem de uma leitura: o contrato efetivo e a unidade que o inventário
 * escolheu. A unidade chega como prop própria do leitor, não é deduzida do
 * `scanContext`.
 */
export const origemDaLeitura = (unit: string | undefined): { tenantid: string; filial: string } => ({
  tenantid: getCurrentTenantid(),
  filial: String(unit ?? '').trim()
});

/** A rejeição ou o erro de um envio para a nuvem. */
export const registarRecusaDeEnvio = (
  mensagem: string,
  ativo: string | null = null,
  origem?: { tenantid?: string | null; filial?: string | null }
): void => {
  void registarNoDiario({
    acao: ACAO_ENVIO,
    ativo,
    mensagem,
    tenantid: origem?.tenantid,
    filial: origem?.filial
  });
};

/** As entradas mais recentes primeiro. */
export const lerDiario = async (): Promise<EntradaDoDiario[]> =>
  db.diario.orderBy('id').reverse().limit(TECTO_DO_DIARIO).toArray();

/**
 * Texto do diário para copiar: a mais antiga primeiro, para a leitura seguir a
 * ordem em que as coisas aconteceram. A entrada vem pela ordem do `lerDiario`
 * (mais recente primeiro); aqui é invertida.
 */
/** O diário vazio não é uma cópia falhada. */
export const TEXTO_SEM_ENTRADAS = 'Sem entradas — nenhuma falha registada neste aparelho.';

export const formatarDiario = (entradas: readonly EntradaDoDiario[]): string => [
  'Diário de Bordo — GBR KARDEK',
  `Versão: ${APP_VERSION} · ${entradas.length} entrada(s)`,
  ...(entradas.length === 0 ? [TEXTO_SEM_ENTRADAS] : []),
  ...[...entradas]
    .reverse()
    .map(entrada => {
      const linha = `${entrada.hora} · ${entrada.acao} · ${entrada.ativo ?? '—'} · ${entrada.mensagem}`;
      const origem = [entrada.tenantid, entrada.filial].filter(Boolean).join(' · ');
      return origem ? `${linha} · ${origem}` : linha;
    })
].join('\n');

export const exportarDiario = async (): Promise<string> => formatarDiario(await lerDiario());
