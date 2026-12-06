// recuperarLocalEncontrado.ts — o «LOCAL ONDE FOI ENCONTRADO» que ficou na trilha
//
// Uma correção anterior fez a carga da base reescrever os ativos sem
// `_localMaster`: o campo desapareceu do aparelho, mas a conferência que o
// gravou deixou prova no registo de auditoria local
// (`db.audit_logs.new_data`, escrito por `localDb.assets.update`), que é o
// estado que a ficha enviou naquele momento.
//
// Esta recuperação lê essa trilha — SÓ LEITURA e só planeamento. Quem aplica é
// o serviço (`syncService.recuperarLocaisEncontradosDoHistorico`), e só depois
// do toque do operador. Regras:
//  · o local gravado no ativo manda: quem já tem local nunca é tocado;
//  · vale a última prova conhecida da trilha (data mais recente);
//  · um local vazio não afirma nada — não se inventa endereço nenhum.

/** Uma linha do registo de auditoria local, como o Dexie a guarda. */
export type LinhaDeAuditoria = {
  registro_id?: unknown;
  tenantid?: unknown;
  timestamp?: unknown;
  updated_at?: unknown;
  new_data?: unknown;
  old_data?: unknown;
  delta?: unknown;
};

/** Um local encontrado registado na trilha de auditoria. */
export type LocalRegistado = {
  tenantid: string;
  primarykey: string;
  local: string;
  /** Data ISO da prova mais recente (comparação de texto). */
  quando: string;
};

const lerJson = (valor: unknown): Record<string, unknown> | null => {
  if (valor === undefined || valor === null) return null;
  if (typeof valor === 'object') return valor as Record<string, unknown>;
  if (typeof valor !== 'string') return null;
  const texto = valor.trim();
  if (!texto.startsWith('{')) return null;
  try {
    return JSON.parse(texto) as Record<string, unknown>;
  } catch {
    return null;
  }
};

/** Chave canónica da trilha: contrato em caixa alta + chave do ativo. */
export const chaveDoLocalRegistado = (tenantid: unknown, primarykey: unknown): string =>
  `${String(tenantid ?? '').trim().toUpperCase()}|${String(primarykey ?? '').trim()}`;

/**
 * Lê a trilha e devolve o ÚLTIMO local encontrado de cada ativo.
 *
 * Lê `new_data`, `old_data` e o `delta` legado (o mesmo `lerJsonDoLog` da
 * interface de auditoria), porque as linhas antigas guardaram o estado só no
 * `delta`. Linhas sem contrato ou sem chave de ativo não afirmam nada.
 */
export const locaisDoHistorico = (linhas: LinhaDeAuditoria[]): LocalRegistado[] => {
  const porChave = new Map<string, LocalRegistado>();

  for (const linha of linhas) {
    const primarykey = String(linha.registro_id ?? '').trim();
    const tenantid = String(linha.tenantid ?? '').trim().toUpperCase();
    if (!primarykey || !tenantid) continue;
    const quando = String(linha.updated_at ?? linha.timestamp ?? '');
    const chave = chaveDoLocalRegistado(tenantid, primarykey);

    for (const estado of [linha.new_data, linha.old_data, linha.delta]) {
      const json = lerJson(estado);
      if (!json) continue;
      const local = String(json._localMaster ?? json.local_master ?? '').trim();
      if (!local) continue;
      const anterior = porChave.get(chave);
      if (anterior && anterior.quando > quando) continue;
      porChave.set(chave, { tenantid, primarykey, local, quando });
    }
  }

  return Array.from(porChave.values());
};

/**
 * Cruza a trilha com a base do aparelho: só quem ficou SEM local e tem uma
 * prova na trilha entra no plano. `comLocal` conta quem já estava bem; o que
 * sobra é o que a trilha nunca viu.
 */
export const planearRecuperacaoDeLocais = (
  locais: LocalRegistado[],
  ativos: Array<Record<string, unknown>>
): {
  atualizacoes: Array<{ ativo: Record<string, unknown>; local: string }>;
  comLocal: number;
  semProva: number;
} => {
  const porChave = new Map<string, LocalRegistado>();
  for (const registado of locais) {
    porChave.set(chaveDoLocalRegistado(registado.tenantid, registado.primarykey), registado);
  }

  let comLocal = 0;
  let semProva = 0;
  const atualizacoes: Array<{ ativo: Record<string, unknown>; local: string }> = [];

  for (const ativo of ativos) {
    const primarykey = String(ativo.primarykey ?? ativo.id ?? '').trim();
    if (!primarykey) continue;
    if (Number(ativo._is_deleted) === 1) continue;
    if (String(ativo._localMaster ?? '').trim()) {
      comLocal += 1;
      continue;
    }

    const tenantid = String(ativo.tenantid ?? '').trim().toUpperCase();
    const registado = porChave.get(chaveDoLocalRegistado(tenantid, primarykey));
    if (!registado) {
      semProva += 1;
      continue;
    }
    atualizacoes.push({ ativo, local: registado.local });
  }

  return { atualizacoes, comLocal, semProva };
};
