/**
 * Guarda de área do inventário.
 *
 * O operador escolhe a área ANTES de ler. Estas três funções são a regra
 * partilhada pela tela `Inventory.tsx`:
 *
 * 1. `INVENTARIO_AREAS_TRAVA` — o texto que explica a trava;
 * 2. `semAreaEscolhida` — verdadeiro enquanto não há área escolhida;
 * 3. `vincularAreaAoAtivo` — carimba a área no ativo que vai ser gravado.
 *
 * A área é o `endereco` do ativo: o mesmo nome que o cartão de áreas usa.
 */

/** Mensagem de trava quando a área ainda não foi escolhida. */
export const INVENTARIO_AREAS_TRAVA = 'Escolha a área do inventário antes de ler o código.';

/** Verdadeiro quando não há área escolhida (nome vazio ou nulo). */
export const semAreaEscolhida = (area?: string | null): boolean =>
  String(area ?? '').trim() === '';

/**
 * Vínculo da área ao ativo para gravação. Sem área escolhida devolve um objeto
 * vazio: nunca apaga a área que o registo já tinha.
 */
export const vincularAreaAoAtivo = (
  area?: string | null,
  nomeDaArea?: string | null
): { areaId?: string; areaName?: string } => {
  const id = String(area ?? '').trim();
  if (!id) return {};
  const nome = String(nomeDaArea ?? '').trim();
  return {
    areaId: id,
    areaName: nome || id,
  };
};
