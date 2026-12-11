/**
 * Relatório «valor de aquisição a zero» lido da base local.
 *
 * Lê a tabela viva (`ativos`) e não a cópia de ecrã: `_sourceRow` é preservado
 * no aparelho e é a única prova do texto original da planilha. Só leitura.
 *
 * MEMÓRIA: a tabela pode ter dezenas de milhares de ativos. A leitura usa o
 * cursor da Dexie (`each`), que lê a base em blocos e entrega um registo de
 * cada vez; cada registo é reduzido logo às 8 colunas do relatório e o objeto
 * completo é descartado. Nunca se faz `toArray()` da tabela inteira, por isso
 * a memória em uso não cresce com o número de ativos lidos.
 */
import { db } from './sqliteService';
import {
  linhaDeValorZero,
  ordenarLinhasValorZero,
  type LinhaValorZero
} from '../utils/valorAquisicaoZero';

export interface RelatorioValorZero {
  linhas: LinhaValorZero[];
  totalLidos: number;
  linhasDeLog: string[];
}

export const relatorioValorZero = async (): Promise<RelatorioValorZero> => {
  const linhas: LinhaValorZero[] = [];
  let totalLidos = 0;

  await db.ativos.toCollection().each((registo) => {
    totalLidos += 1;
    const linha = linhaDeValorZero(registo);
    if (linha) linhas.push(linha);
  });

  ordenarLinhasValorZero(linhas);

  const perdidos = linhas.filter((linha) => linha.causa === 'LEITURA_PERDEU_O_VALOR').length;
  const semValorNoFicheiro = linhas.length - perdidos;

  const linhasDeLog = [
    `[SRE_VALOR] ${totalLidos} registo(s) lido(s) na base local, um a um pelo cursor.`,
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

  return { linhas, totalLidos, linhasDeLog };
};

/** Contagem para o cartão, sem exportar: quantos estão a zero em cada causa. */
export const resumoDoRelatorio = (relatorio: RelatorioValorZero) => ({
  total: relatorio.linhas.length,
  ficheiro: relatorio.linhas.filter((linha) => linha.causa === 'FICHEIRO_SEM_VALOR').length,
  leitura: relatorio.linhas.filter((linha) => linha.causa === 'LEITURA_PERDEU_O_VALOR').length
});

export { linhaDeValorZero };
