/**
 * SESSÃO DO APARELHO — SINCRONISMO SEM SENHA
 * ============================================================================
 * O envio automático não pode depender do e-mail e da senha do operador. O
 * aparelho recebe uma sessão anónima do Supabase e é inscrito num contrato com
 * um código de uso único (`scripts/sync-aparelho-inscricao.sql`).
 *
 * Aqui vive só a parte pura: normalizar o código, classificar o estado e
 * escrever a mensagem que o cartão mostra. A conversa com a nuvem fica em
 * `services/supabaseService` (`garantirSessaoDoAparelho`, `inscreverAparelho`).
 */

/** Estado do aparelho tal como o cartão do Gestor o mostra. */
export type EstadoAparelho =
  /** Inscrito no contrato; o envio usa esta sessão. */
  | 'inscrito'
  /** Tem sessão anónima, mas ninguém o inscreveu ainda. */
  | 'nao-inscrito'
  /** O administrador revogou este aparelho. */
  | 'revogado'
  /** Não há sessão de nuvem (offline ou sessão anónima desligada). */
  | 'sem-sessao'
  /** O SQL da inscrição ainda não foi corrido na base. */
  | 'sem-tabela'
  /** Sem credenciais de nuvem neste build, ou a perguntar. */
  | 'indisponivel';

/** Linha de `sync_devices` que interessa ao cliente. */
export interface AparelhoInscrito {
  user_id: string;
  tenantid: string;
  filial: string;
  label?: string | null;
  revoked?: boolean | null;
  enrolled_at?: string | null;
  last_seen_at?: string | null;
}

/** Comprimento do código de inscrição gravado pelo administrador. */
export const CODIGO_INSCRICAO_TAMANHO = 6;

/**
 * Código escrito pelo operador → forma que a base compara. Aceita espaços,
 * hífen e minúsculas (o operador copia o código do papel ou de uma mensagem).
 */
export const normalizarCodigoInscricao = (bruto: string | null | undefined): string =>
  String(bruto ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODIGO_INSCRICAO_TAMANHO);

/** `true` quando vale a pena chamar a nuvem com este código. */
export const codigoDeInscricaoValido = (codigo: string): boolean =>
  new RegExp(`^[A-Z0-9]{${CODIGO_INSCRICAO_TAMANHO}}$`).test(
    normalizarCodigoInscricao(codigo)
  );

/** A linha da nuvem vira estado do cartão. */
export const classificarAparelho = (
  linha: AparelhoInscrito | null | undefined
): EstadoAparelho => {
  if (!linha) return 'nao-inscrito';
  return linha.revoked ? 'revogado' : 'inscrito';
};

/** «CICOPAL · 010101 CICOPAL GO» — o contrato e a filial da inscrição. */
export const descreverContratoDoAparelho = (
  aparelho: AparelhoInscrito | null | undefined
): string => {
  if (!aparelho) return '';
  const contrato = String(aparelho.tenantid ?? '').trim().toUpperCase();
  const filial = String(aparelho.filial ?? '').trim();
  return [contrato, filial].filter(Boolean).join(' · ');
};

/** Texto principal do cartão de inscrição. */
export const descreverAparelho = (
  estado: EstadoAparelho,
  aparelho?: AparelhoInscrito | null
): string => {
  switch (estado) {
    case 'inscrito':
      return `Aparelho inscrito · ${descreverContratoDoAparelho(aparelho)}`;
    case 'revogado':
      return 'Aparelho revogado — peça um código novo ao administrador.';
    case 'sem-sessao':
      return 'Sem sessão do aparelho — precisa de internet para a abrir.';
    case 'sem-tabela':
      return 'Falta correr o SQL da inscrição na base (scripts/sync-aparelho-inscricao.sql).';
    case 'indisponivel':
      return 'Nuvem não configurada neste ambiente — a inscrição não está disponível.';
    case 'nao-inscrito':
    default:
      return 'Aparelho não inscrito — o envio automático espera um código.';
  }
};

/** O cartão pede o código quando o aparelho ainda não está inscrito. */
export const precisaDeCodigo = (estado: EstadoAparelho | null): boolean =>
  estado === 'nao-inscrito' || estado === 'revogado';

/** Texto do erro de inscrição, já sem códigos técnicos do Postgres. */
export const mensagemDeErroInscricao = (erro: unknown): string => {
  const texto =
    erro instanceof Error ? erro.message : String(erro ?? '');
  const bruto = texto.trim();
  const normalizado = bruto.toUpperCase();

  if (normalizado.includes('SEM_SESSAO')) {
    return 'Sem sessão do aparelho — verifique a internet e tente outra vez.';
  }
  if (normalizado.includes('CODIGO_INVALIDO')) {
    return 'Código inválido, usado ou expirado. Peça um código novo ao administrador.';
  }
  if (/anonymous.*(disabled|not allowed)|anonymous_provider_disabled/i.test(bruto)) {
    return 'O servidor não aceita sessões anónimas. Ative «Allow anonymous sign-ins» no Supabase.';
  }
  if (/42P01|PGRST20[25]|does not exist|schema cache/i.test(bruto)) {
    return 'Falta correr o SQL da inscrição na base (scripts/sync-aparelho-inscricao.sql).';
  }
  if (/failed to fetch|network|offline|timeout/i.test(bruto)) {
    return 'Sem resposta da nuvem — verifique a internet e tente outra vez.';
  }
  return bruto || 'Não foi possível inscrever o aparelho.';
};

/** Aviso que substitui o pedido de senha quando não há inscrição. */
export const MENSAGEM_APARELHO_NAO_INSCRITO =
  'Sem sessão do aparelho — inscreva este telemóvel com um código no Gestor de Base.';
