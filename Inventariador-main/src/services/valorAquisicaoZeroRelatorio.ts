/**
 * Relatório «valor de aquisição a zero» lido da base local.
 *
 * Lê a tabela viva (`ativos`) e não a cópia de ecrã: `_sourceRow` é preservado
 * no aparelho e é a única prova do texto original da planilha. Só leitura.
 */
import { db } from './sqliteService';
import {
  linhasDeValorZero,
  linhaDeValorZero,
  type LinhaValorZero
} from '../utils/valorAquisicaoZero';

export interface RelatorioValorZero {
  linhas: LinhaValorZero[];
  totalLidos: number;
  linhasDeLog: string[];
}

export const relatorioValorZero = async (): Promise<RelatorioValorZero> => {
  const registos = await db.ativos.toArray();
  const linhas = linhasDeValorZero(registos);

  const perdidos = linhas.filter((linha) => linha.causa === 'LEITURA_PERDEU_O_VALOR').length;
  const semValorNoFicheiro = linhas.length - perdidos;

  const linhasDeLog = [
    `[SRE_VALOR] ${registos.length} registo(s) lido(s) na base local.`,
    `[SRE_VALOR] ${linhas.length} com valor de aquisição a zero.`,
    `[SRE_VALOR] ${semValorNoFicheiro} sem valor na planilha (ficheiro).`,
    `[SRE_VALOR] ${perdidos} com valor na planilha perdido na leitura.`
  ];

  // Amostra curta no terminal do Gestor: as primeiras 20 chaves por causa.
  [...linhas]
    .sort((a, b) => a.causa.localeCompare(b.causa))
    .slice(0, 20)
    .forEach((linha) => {
      linhasDeLog.push(
        `[SRE_VALOR] ${linha.causa} · ${linha.primarykey} · planilha='${linha.textoPlanilha}'`
      );
    });

  return { linhas, totalLidos: registos.length, linhasDeLog };
};

/** Contagem para o cartão, sem exportar: quantos estão a zero em cada causa. */
export const resumoDoRelatorio = (relatorio: RelatorioValorZero) => ({
  total: relatorio.linhas.length,
  ficheiro: relatorio.linhas.filter((linha) => linha.causa === 'FICHEIRO_SEM_VALOR').length,
  leitura: relatorio.linhas.filter((linha) => linha.causa === 'LEITURA_PERDEU_O_VALOR').length
});

export { linhaDeValorZero };
