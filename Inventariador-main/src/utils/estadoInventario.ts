/**
 * LISTAS DE ENTRADA DO ESTADO — `assets` e `companies` são sempre arrays
 * ============================================================================
 * O App percorre `inventory.assets` e `inventory.companies` com `.map` em
 * memos que correm em todos os ecrãs. Várias entradas do estado vêm de fora e
 * podem não trazer as listas: a configuração da nuvem, o backup restaurado, o
 * estado lido do SQLite e o JSON legado do `localStorage`. Um `undefined` numa
 * delas rebentava o ecrã aberto com
 * «Cannot read properties of undefined (reading 'map')».
 *
 * Regra única, num sítio só:
 *   - `assets`: o array do payload, senão o da base, senão `[]`;
 *   - `companies`: a lista do payload, senão a da base; sem nenhuma delas,
 *     reconstrói-se a partir das filiais dos ativos (`empresasDaBase`);
 *   - nunca `undefined`, nunca `null`.
 */
import type { Asset, InventoryState } from '../types';
import { empresasDaBase } from './empresasDaBase';

export type ListasDoInventario = Pick<InventoryState, 'assets' | 'companies'>;

const ativosDe = (valor: unknown): Asset[] | null => (Array.isArray(valor) ? (valor as Asset[]) : null);

const empresasDe = (valor: unknown): string[] | null => {
  const lista = (valor as { companies?: unknown } | null | undefined)?.companies;
  return Array.isArray(lista) && lista.length > 0 ? (lista as string[]) : null;
};

/**
 * As duas listas do estado, já seguras. `payload` é o que chega (nuvem,
 * backup, SQLite, legado); `base` é o estado atual, usado quando o payload não
 * traz a lista.
 */
export const listasDoEstado = (payload: unknown, base?: unknown): ListasDoInventario => {
  const assets = ativosDe((payload as { assets?: unknown } | null | undefined)?.assets)
    ?? ativosDe((base as { assets?: unknown } | null | undefined)?.assets)
    ?? [];
  const guardadas = empresasDe(payload) ?? empresasDe(base) ?? [];

  return { assets, companies: empresasDaBase({ companies: guardadas }, assets) };
};
