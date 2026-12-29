/**
 * ERRO DA NUVEM COM A CARA REAL
 * ============================================================================
 * O PostgREST responde com um objeto `{ code, message, details, hint }` que NÃO
 * é uma instância de `Error`. Os leitores da base usavam `error.message ||
 * 'Erro de esquema.'`: quando o servidor devolvia um corpo sem mensagem (401 do
 * gateway, 5xx do projeto, resposta vazia), o operador via «Erro de esquema.» —
 * um texto que o próprio app inventava e que não distingue causa nenhuma.
 *
 * Esta função é o único formatador desses erros. Nunca devolve string vazia e
 * nunca substitui o motivo real por uma suposição: mostra o que veio e, quando
 * não veio nada, diz exactamente isso.
 */

type ErroNuvem = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  status?: unknown;
  statusCode?: unknown;
  name?: unknown;
};

const texto = (valor: unknown): string =>
  typeof valor === 'string' ? valor.trim() : (typeof valor === 'number' ? String(valor) : '');

/**
 * O motivo vai para dentro de uma caixa de aviso no telemóvel. Uma mensagem de
 * `fetch` traz a pilha inteira colada ao texto (`Failed to fetch\n at https://
 * localhost/assets/index-…js:127:43893 …`): num ecrã de 6 polegadas isso são
 * dezenas de linhas que empurram o botão de saída para fora do ecrã. A pilha não
 * diz nada ao operador e fica no log; aqui só fica a causa, numa linha.
 */
const LIMITE_MOTIVO = 240;

const umaLinhaSemPilha = (descricao: string): string =>
  descricao
    .split('\n')
    .filter((linha) => !/^\s*(at|async)\b/.test(linha))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

const encurtar = (descricao: string): string =>
  descricao.length > LIMITE_MOTIVO ? `${descricao.slice(0, LIMITE_MOTIVO).trimEnd()}…` : descricao;

/**
 * Descreve um erro da nuvem para o operador e para os logs.
 *
 * Formatos:
 *   `[42501] permission denied for table dics · detalhe: … · dica: …`
 *   `[PGRST205] Could not find the table …`
 *   `(sem mensagem do servidor) · HTTP 401`   ← erro com estado, sem mensagem
 *   `resposta sem código nem mensagem do servidor`
 *   `TypeError: Failed to fetch`
 */
const descreverCompleto = (err: unknown): string => {
  if (err === null || err === undefined) return 'resposta vazia da nuvem (sem erro nem dados)';

  if (typeof err === 'string') return err.trim() || 'erro sem texto';
  if (typeof err !== 'object') return String(err);

  const e = err as ErroNuvem;
  const nome = err instanceof Error && texto(e.name) && texto(e.name) !== 'Error' ? `${texto(e.name)}: ` : '';
  const codigo = texto(e.code);
  const mensagem = texto(e.message);
  const detalhe = texto(e.details);
  const dica = texto(e.hint);
  const estado = texto(e.status) || texto(e.statusCode);

  // Sem nenhum campo útil: não inventar causa. Mostra o corpo, se houver.
  if (!codigo && !mensagem && !detalhe && !dica && !estado) {
    if (err instanceof Error) return `${nome}(sem mensagem do servidor)`;
    try {
      const bruto = JSON.stringify(err);
      if (bruto && bruto !== '{}') return `erro sem código nem mensagem: ${bruto}`;
    } catch {
      return 'erro sem código nem mensagem (não serializável)';
    }
    return 'resposta sem código nem mensagem do servidor';
  }

  // Código e mensagem formam o motivo; sem mensagem, o código não fica solto.
  const principal = codigo
    ? `[${codigo}]${mensagem ? ` ${mensagem}` : ' (sem mensagem do servidor)'}`
    : (mensagem || '(sem mensagem do servidor)');
  // A dica do PostgREST para um 42501 é «GRANT SELECT ON public.assets TO anon»
  // — exactamente o que a RLS endurecida proíbe (`docs/SESSAO-ANON-42501.md`).
  // Mostrá-la ao operador mandava-o reabrir a tabela a quem não tem sessão, em
  // vez de o mandar entrar. As restantes dicas continuam a passar; só a que
  // concede privilégios a `anon` é descartada.
  const dicaSegura = /\banon\b/i.test(dica) ? '' : dica;
  const partes = [
    principal,
    estado ? `HTTP ${estado}` : '',
    detalhe ? `detalhe: ${detalhe}` : '',
    dicaSegura ? `dica: ${dicaSegura}` : ''
  ].filter(Boolean);

  return `${nome}${partes.join(' · ')}`;
};

export const descreverErroNuvem = (err: unknown): string => encurtar(umaLinhaSemPilha(descreverCompleto(err)));

/**
 * O erro é de CANAL (rede/webview) e não uma recusa da nuvem?
 *
 * A classificação antiga no `App` testava `message.includes('io')` — e
 * «permiss**io**n denied for table assets» casa com isso: um 42501 era tratado
 * como falha de tráfego, a app passava para o modo offline e a recusa real
 * desaparecia. Só os sinais do canal contam.
 */
const SINAIS_DE_CANAL = [
  'suspended',
  'network',
  'failed to fetch',
  'fetch failed',
  'load failed',
  'timeout',
  'tempo esgotado',
  'abort',
  'err_network',
  'net::',
  'sem conexão',
];

export const pareceFalhaDeCanal = (err: unknown): boolean => {
  // Texto completo: um sinal de canal pode estar depois do ponto onde a
  // mensagem mostrada ao operador é cortada.
  const descricao = descreverCompleto(err).toLowerCase();
  if (SINAIS_DE_CANAL.some((sinal) => descricao.includes(sinal))) return true;
  if (err && typeof err === 'object') {
    const e = err as { status?: unknown; statusCode?: unknown };
    return e.status === 0 || e.statusCode === 0;
  }
  return false;
};
