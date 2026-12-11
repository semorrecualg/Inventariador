/**
 * EMPRESAS DA BASE — a lista que o painel e a Auditoria percorrem com `.map`
 * ============================================================================
 * `InventoryState.companies` é `string[]` no tipo, mas o estado vem da
 * configuração gravada, e essa configuração pode não ter a lista (o pull do
 * arranque grava só o que a nuvem manda; uma base limpa não tem filial nenhuma
 * de onde extrair). O resultado era um estado com `companies: undefined` a
 * sair de `loadInventory`, e o primeiro `.map` da aplicação rebentava com
 * «Cannot read properties of undefined (reading 'map')» — no painel, na
 * Auditoria ou em qualquer ecrã, porque a lista é do App, não do ecrã.
 *
 * Regra única: a lista é sempre um array.
 *   1. `companies` da configuração, quando é array (vazios e repetidos fora);
 *   2. sem lista guardada → as filiais dos ativos carregados;
 *   3. sem ativos → lista vazia (nunca `undefined`).
 */
import type { Asset } from '../types';

const texto = (valor: unknown): string => String(valor ?? '').trim();

/** Mantém a ordem, descarta vazios e repetidos (sem distinguir maiúsculas). */
const semRepetidos = (valores: string[]): string[] => {
  const vistos = new Set<string>();
  const saida: string[] = [];
  for (const valor of valores) {
    if (!valor) continue;
    const chave = valor.toUpperCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(valor);
  }
  return saida;
};

/** A empresa (filial) que o ativo declara; vazio quando não declara nenhuma. */
const empresaDoAtivo = (ativo: Asset): string => texto(ativo.filial || ativo._unitid);

/**
 * Lista de empresas do estado: sempre um array, mesmo quando a configuração
 * gravada não traz `companies`.
 */
export const empresasDaBase = (config: unknown, assets: readonly Asset[]): string[] => {
  const guardadas = (config as { companies?: unknown } | null | undefined)?.companies;
  if (Array.isArray(guardadas)) {
    const lista = semRepetidos(guardadas.map(texto));
    if (lista.length > 0) return lista;
  }
  return semRepetidos(assets.map(empresaDoAtivo));
};
