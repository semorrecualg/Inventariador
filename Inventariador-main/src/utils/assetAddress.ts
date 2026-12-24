/**
 * Endereço efetivo do ativo — UMA regra para o inventário, a tela de ENDEREÇO
 * FÍSICO (`getLocationsWithStats`), o App e a busca ativa.
 *
 * Precedência: local auditado (`_localMaster`) → `endereco` → `LOCALIZACAO` →
 * `CENTRO_CUSTO`. Manter as pontas alinhadas é o que faz o toque numa
 * localidade encontrar os mesmos ativos em todos os ecrãs.
 *
 * A comparação entre o local da base e o local auditado também vive aqui: o
 * de-para da exportação e o bloco «Fluxo de Adoção» do cartão e do Kardex
 * perguntam a mesma coisa, e comparar as strings cruas dizia «COM ALTERAÇÃO»
 * em «ALMOX CENTRAL» → «almox central».
 */
import { SEM_LOCAL_LABEL } from '../constants/addressLabels';
import { normalizeKey } from './schema';

export type AssetAddressFields = Partial<
  Record<'_localMaster' | 'endereco' | 'LOCALIZACAO' | 'CENTRO_CUSTO', unknown>
>;

/** Endereço efetivo, `''` quando o ativo não declara nenhum. */
export const pickAssetAddress = (a: AssetAddressFields): string =>
  String(a._localMaster || a.endereco || a.LOCALIZACAO || a.CENTRO_CUSTO || '').trim();

/** `pickAssetAddress` com o rótulo partilhado «SEM LOCAL» no lugar do vazio. */
export const effectiveAssetAddress = (a: AssetAddressFields): string =>
  pickAssetAddress(a) || SEM_LOCAL_LABEL;

/**
 * O local da base e o local auditado são o MESMO local?
 *
 * Mesma tolerância de `normalizeKey` que o resto do app usa para localidade
 * (maiúsculas, acentos, `-`/`_` e espaços repetidos). Sem `_localMaster` não
 * houve auditoria de local, logo não há alteração a mostrar.
 */
export const mesmoEnderecoAuditado = (a: AssetAddressFields): boolean =>
  normalizeKey(String(a.endereco || '')) ===
  normalizeKey(String(a._localMaster || a.endereco || ''));

/**
 * O LOCAL A GRAVAR QUANDO A CONFERÊNCIA CHEGA SEM ELE
 * ============================================================================
 * O local onde o ativo foi encontrado (`_localMaster`) não pode depender do
 * ecrã por onde a conferência passou. O inventário e o lote escrevem-no no
 * próprio patch; a ficha do ativo não — e a conferência feita por lá deixava o
 * registo com a data, o auditor e a TAG, mas sem local nenhum, que é o
 * «LOCAL ONDE FOI ENCONTRADO» vazio na ficha e o item fora de qualquer
 * endereço na exportação.
 *
 * A precedência é a mesma dos outros caminhos: o local já registado manda (não
 * se reescreve uma conferência anterior com o endereço da base); sem ele vale o
 * endereço do inventário aberto; sem esse, o endereço do próprio ativo. Devolve
 * `null` quando não há nada a afirmar — nunca se inventa um local.
 */
export const localDaConferencia = (
  asset: AssetAddressFields,
  localDoInventario?: string | null
): string | null => {
  if (String(asset._localMaster ?? '').trim()) return null;
  const inventario = String(localDoInventario ?? '').trim();
  if (inventario) return inventario;
  const base = String(asset.endereco ?? '').trim();
  return base || null;
};

/**
 * O LOCAL A GRAVAR NUMA CONFERÊNCIA EM LOTE, SEM APAGAR O JÁ ENCONTRADO
 * ============================================================================
 * O lote (conciliação de contas, plaqueta, lista) gravava `_localMaster` a
 * partir do endereço do INVENTÁRIO aberto e, sem ele, do `endereco` da base —
 * por isso a confirmação em massa de uma conta esvaziava o «LOCAL ONDE FOI
 * ENCONTRADO» de TODOS os ativos conferidos (2.648 conferidos, nenhum local).
 *
 * A precedência é a da conferência item a item: o local do inventário aberto
 * manda; sem ele vale o local que o chamador envia explicitamente; depois o
 * local que o ativo JÁ TEM (a prova não se reescreve); só no fim o endereço da
 * base. Devolve `''` quando não há nada a afirmar — nunca se inventa um local.
 */
export const localDoLote = (
  asset: AssetAddressFields,
  localDoInventario?: string | null,
  localAtribuido?: string | null
): string => {
  const inventario = String(localDoInventario ?? '').trim();
  if (inventario) return inventario;
  const atribuido = String(localAtribuido ?? '').trim();
  if (atribuido) return atribuido;
  const registado = String(asset._localMaster ?? '').trim();
  if (registado) return registado;
  return String(asset.endereco ?? '').trim();
};

export type AssetDeParaFields = AssetAddressFields & { DE_PARA?: unknown };

/**
 * Rótulo «DE → PARA» que a exportação de auditoria leva para a planilha.
 *
 * Um `DE_PARA` já registado no ativo (gravado pela conciliação) é a prova do
 * que aconteceu e vale por si; sem ele, quem responde é a conferência — item
 * por conferir é `PENDENTE`, conferido num local diferente é `COM ALTERAÇÃO`.
 */
export const rotuloDePara = (a: AssetDeParaFields, conferido: boolean): string => {
  if (a.DE_PARA) return String(a.DE_PARA);
  if (!conferido) return 'PENDENTE';
  return mesmoEnderecoAuditado(a) ? 'SEM ALTERAÇÃO' : 'COM ALTERAÇÃO';
};

/**
 * Valor de `DE_PARA` a gravar na conferência em lote.
 *
 * Lê o ativo **antes** do patch: depois de `_localMaster` passar a valer o
 * local do inventário aberto, o endereço efetivo já é o de destino e a conta
 * dizia sempre «SEM ALTERAÇÃO».
 *
 * Um `DE_PARA` já registado (a prova da conciliação) fica como está quando
 * nenhum campo mudou. Quando algo mudou, a conferência de agora é a prova nova.
 */
export const deParaDaConferencia = (
  a: AssetDeParaFields,
  localConferido?: string | null,
  camposAlterados = false
): string => {
  if (camposAlterados) return 'COM ALTERAÇÃO';
  if (a.DE_PARA) return String(a.DE_PARA);
  const mesmoLocal =
    normalizeKey(pickAssetAddress(a)) === normalizeKey(String(localConferido ?? ''));
  return mesmoLocal ? 'SEM ALTERAÇÃO' : 'COM ALTERAÇÃO';
};

/**
 * As duas pontas do «DE → PARA» do aviso de conflito de localização.
 *
 * `de` é onde o ativo está hoje no aparelho (com «SEM LOCAL» quando não há
 * nada a afirmar); `para` é o local do inventário aberto. Nenhum dos dois é
 * inventado: o que falta fica com o rótulo partilhado.
 */
export type DeParaDoConflito = { de: string; para: string };

export const deParaDoConflito = (
  a: AssetAddressFields,
  localConferido?: string | null
): DeParaDoConflito => ({
  de: effectiveAssetAddress(a),
  para: String(localConferido ?? '').trim() || SEM_LOCAL_LABEL
});

/**
 * PONTE `_localMaster` ↔ `local_master` (a coluna da nuvem)
 * ============================================================================
 * O local onde o ativo foi encontrado é a única prova do «de → para»: sem ele
 * a ficha mostra «LOCAL ONDE FOI ENCONTRADO» vazio e o bloco de adoção só
 * sabia repetir o endereço da base. A coluna vivia apenas no aparelho — o
 * pull/restauro devolvia o ativo sem ela, e a ficha dizia «---».
 *
 * Sem local devolve `{}` e não `{ local_master: null }`: no
 * `ON CONFLICT DO UPDATE` a coluna ausente do payload fica como está, por
 * isso um ativo conferido sem local não apaga o que outro aparelho gravou
 * (a mesma regra do GPS em `utils/assetGps`).
 */
export const assetLocalColumns = (asset: unknown): { local_master?: string } => {
  if (!asset || typeof asset !== 'object') return {};
  const row = asset as Record<string, unknown>;
  const local = String(row._localMaster ?? '').trim();
  return local ? { local_master: local } : {};
};

/** O caminho inverso: `local_master` da nuvem → `_localMaster` do app. */
export const localMasterDaNuvem = (row: Record<string, unknown>): { _localMaster?: string } => {
  const local = String(row.local_master ?? '').trim();
  return local ? { _localMaster: local } : {};
};

/**
 * PONTE `areaId` ↔ `area_id` (a coluna da nuvem)
 * ============================================================================
 * A área do inventário é o `endereco` escolhido antes da leitura. O `areaId`
 * vivia só no aparelho: a projeção do envio leva as 21 colunas do contrato e as
 * pontes conhecidas, e não há `areaId` em nenhuma delas. O pull/restauro
 * devolvia o ativo sem área e o carimbo da conferência desaparecia.
 *
 * Sem área devolve `{}` e não `{ area_id: null }`: no `ON CONFLICT DO UPDATE`
 * a coluna ausente do payload fica como está, por isso um ativo gravado sem
 * área não apaga a que outro aparelho subiu (a mesma regra do GPS e do local
 * encontrado). Se a coluna ainda não existir na nuvem, o envio remove-a do
 * lote e reenvia (PGRST204) — a sincronização não depende do script.
 *
 * PORQUE NÃO SE LÊ A ÁREA DE `local_master`: são valores diferentes. O local
 * encontrado é o endereço ABERTO no inventário (`localDoLote` recebe
 * `selectedLocation`); a área é a que o operador escolhe, ou seja
 * `areaEscolhida || selectedLocation`. Quando ele escolhe outra área, ou quando
 * a unidade não tem endereço e a área é digitada, `local_master` fica com outro
 * valor (ou vazio). Derivar a área dele daria a área errada.
 */
export const assetAreaColumns = (asset: unknown): { area_id?: string } => {
  if (!asset || typeof asset !== 'object') return {};
  const row = asset as Record<string, unknown>;
  const area = String(row.areaId ?? row.area_id ?? '').trim();
  return area ? { area_id: area } : {};
};

/**
 * O caminho inverso: `area_id` da nuvem → `areaId`/`areaName` do app.
 * Os dois campos locais têm o mesmo texto: a área é o nome do endereço.
 */
export const areaDaNuvem = (
  row: Record<string, unknown>
): { areaId?: string; areaName?: string } => {
  const area = String(row.area_id ?? '').trim();
  return area ? { areaId: area, areaName: area } : {};
};
