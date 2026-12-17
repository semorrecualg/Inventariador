/**
 * VALOR DE AQUISIÇÃO — leitura única.
 *
 * O mesmo campo chega de três sítios: a coluna numérica `vlraquisic`, a grafia
 * do contrato (`VLRAQUISIC`) e o texto literal da planilha (`_sourceRow`).
 * Cada ecrã lia uma delas, por isso uma linha importada com a célula em texto
 * (`1.234,56`) aparecia como `R$ 0,00` na ficha e nos relatórios.
 *
 * `parseValorAquisicao` aceita número, `1.234,56`, `R$ 1.234,56`, `1234.56` e
 * `1234,56`. `valorDeAquisicao` procura pela ordem: coluna numérica, grafia
 * canónica, grafia UPPER e, por fim, o texto literal da linha importada.
 */
import { preservarPendenciaLocal } from './pendencia';

/** Converte um texto já sem moeda/espaços em número; `null` quando não é número. */
const normalizarNumero = (limpo: string): number | null => {
  if (!/^[+-]?[\d.,]+$/.test(limpo)) return null;

  const temVirgula = limpo.includes(',');
  const temPonto = limpo.includes('.');
  let normalizado: string;

  if (temVirgula && temPonto) {
    // O separador que aparece por último é o decimal.
    normalizado = limpo.lastIndexOf(',') > limpo.lastIndexOf('.')
      ? limpo.replace(/\./g, '').replace(',', '.')
      : limpo.replace(/,/g, '');
  } else if (temVirgula) {
    // `1,234,567` (vírgulas só em grupos de três) é milhar, como `1.234.567`.
    normalizado = /^[+-]?\d{1,3}(,\d{3})+$/.test(limpo)
      ? limpo.replace(/,/g, '')
      : limpo.replace(',', '.');
  } else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(limpo)) {
    // `1.234` no padrão da planilha é mil duzentos e trinta e quatro.
    normalizado = limpo.replace(/\./g, '');
  } else {
    normalizado = limpo;
  }

  const valor = Number.parseFloat(normalizado);
  return Number.isFinite(valor) ? valor : null;
};

/**
 * Converte o valor de aquisição em número; `null` quando não há número.
 * Aceita qualquer texto numérico da planilha: `1.234,56`, `R$ 1.234,56`,
 * `1234.56`, `1234,56`, `1.234`, `1,234.56`, `1 234,56` ou o número dentro de
 * texto (`Valor: R$ 1.234,56`, `1.234,56/unid`).
 */
export const parseValorAquisicao = (raw: unknown): number | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;

  const texto = String(raw).trim();
  if (!texto) return null;

  const direto = normalizarNumero(texto.replace(/[R$\s]/gi, ''));
  if (direto !== null) return direto;

  // Célula com texto à volta: o primeiro trecho numérico é o valor. Sem
  // número nenhum (`abc`, `---`), não se inventa valor.
  const trecho = texto.match(/[+-]?\d+(?:[.,]\d+)*/);
  return trecho ? normalizarNumero(trecho[0]) : null;
};

/**
 * Valor de aquisição efetivo do ativo. A coluna numérica manda; quando ela está
 * ausente ou a zero, o texto literal da planilha responde.
 */
export const valorDeAquisicao = (asset: unknown): number => {
  if (!asset || typeof asset !== 'object') return 0;
  const registo = asset as Record<string, unknown>;

  const candidatos: unknown[] = [registo._valor_aquisicao, registo.vlraquisic, registo.VLRAQUISIC];

  const linha = registo._sourceRow;
  if (linha && typeof linha === 'object') {
    const origem = linha as Record<string, unknown>;
    candidatos.push(origem.vlraquisic, origem.VLRAQUISIC, origem.VLR_AQUISIC, origem.VALOR);
  }

  for (const candidato of candidatos) {
    const valor = parseValorAquisicao(candidato);
    if (valor !== null && valor > 0) return valor;
  }
  return 0;
};

/**
 * O PULL NÃO ZERA O VALOR NEM APAGA A PROVA DA PLANILHA.
 *
 * A nuvem não guarda `_sourceRow` e pode ainda ter `vlraquisic = 0` (carga
 * antiga feita antes de o cabeçalho ser lido sem caixa). Quando a linha da
 * nuvem não traz valor, fica o valor que o aparelho tem (coluna numérica ou
 * texto literal) e a linha literal continua no registo. O registo repõe-se na
 * fila pelo helper de pendência (`preservarPendenciaLocal`) para o valor subir
 * na próxima sincronização, sem inventar data de alteração. Quando a coluna
 * numérica da própria linha está a zero e o texto literal traz o número, é
 * esse número que se grava.
 */
export const preservarValorDeAquisicaoLocal = (
  nuvem: Record<string, unknown>,
  local?: Record<string, unknown> | null
): Partial<Record<string, unknown>> => {
  const preservado: Record<string, unknown> = {};

  // A própria linha pode trazer o valor em texto (coluna `vlraquisic` em texto,
  // `_sourceRow` ou grafia UPPER) com a coluna numérica a zero ou em texto:
  // fecha o número antes de gravar, para qualquer texto numérico da planilha.
  const valorDaNuvem = valorDeAquisicao(nuvem);
  const colunaCrua = nuvem.vlraquisic ?? nuvem.VLRAQUISIC;
  if (valorDaNuvem > 0 && (typeof colunaCrua !== 'number' || colunaCrua !== valorDaNuvem)) {
    preservado.vlraquisic = valorDaNuvem;
  }

  if (!local) return preservado;

  const linhaLocal = local._sourceRow;
  const linhaNuvem = nuvem._sourceRow;
  if (linhaLocal && typeof linhaLocal === 'object' && !(linhaNuvem && typeof linhaNuvem === 'object')) {
    preservado._sourceRow = linhaLocal;
  }

  if (valorDaNuvem <= 0) {
    const doLocal = valorDeAquisicao(local);
    if (doLocal > 0) {
      preservado.vlraquisic = doLocal;
      const pendencia = preservarPendenciaLocal(local);
      // Um toque novo (edição/carga) já traz a sua data: não se troca por uma
      // data antiga que o registo local tivesse.
      const carimboNovo = nuvem._lastUpdated;
      if (typeof carimboNovo === 'string' && carimboNovo.trim()) pendencia._lastUpdated = carimboNovo;
      Object.assign(preservado, pendencia);
    }
  }

  return preservado;
};

/**
 * Aplica a regra única a um lote de linhas que vão gravar por cima das
 * existentes. `buscarExistentes` devolve as linhas locais com as mesmas chaves.
 */
export const preservarValorDeAquisicaoNoLote = async <T>(
  lote: T[],
  buscarExistentes: (chaves: string[]) => Promise<T[]>
): Promise<T[]> => {
  const chaveDe = (item: T): string => {
    const linha = item as unknown as Record<string, unknown>;
    return `${String(linha.tenantid || '').trim().toUpperCase()}|${String(linha.primarykey || '')}`;
  };
  const chaves = Array.from(new Set(
    lote.map((item) => String((item as unknown as Record<string, unknown>).primarykey || '')).filter(Boolean)
  ));
  if (chaves.length === 0) return lote;
  const existentes = await buscarExistentes(chaves);
  if (existentes.length === 0) return lote;
  const porChave = new Map(existentes.map((local) => [chaveDe(local), local]));
  return lote.map((item) => {
    const preservado = preservarValorDeAquisicaoLocal(
      item as unknown as Record<string, unknown>,
      porChave.get(chaveDe(item)) as unknown as Record<string, unknown> | undefined
    );
    if (Object.keys(preservado).length === 0) return item;
    return { ...item, ...preservado };
  });
};
