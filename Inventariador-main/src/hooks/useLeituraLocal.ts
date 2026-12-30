import { useCallback, useEffect, useRef, useState } from 'react';
import { LeituraSemRespostaError, comPrazoDeLeitura } from '../utils/prazoDeLeitura';

/**
 * LEITURA DA BASE LOCAL COM ESTADO (regra de ouro)
 * ============================================================================
 * As telas que listam a base local usam este hook para ler do aparelho. Ele
 * garante três coisas:
 *
 * 1. **nunca fica presa em carga** — a leitura corre contra o prazo de
 *    `comPrazoDeLeitura` (20 s);
 * 2. **uma falha é dita** — o erro fica legível em `erro`, e o ecrã pode
 *    mostrar «Tentar novamente» em vez de uma lista vazia;
 * 3. **a lista anterior não é apagada por uma leitura má** — os dados antigos
 *    só saem quando a chave muda (outra filial/contrato), nunca por um erro.
 *
 * `chave` identifica a leitura (por exemplo `tenantid|filial`). Chave vazia =
 * não há nada para ler (o ecrã vive dos ativos em memória).
 */

export interface EstadoDeLeituraLocal<T> {
  /** Último resultado bom. `null` enquanto não houver leitura concluída. */
  dados: T | null;
  isLoading: boolean;
  /** Motivo legível da última falha; `null` quando correu bem. */
  erro: string | null;
  /** Repete a leitura (botão «Tentar novamente»). */
  recarregar: () => void;
}

const mensagemDoErro = (erro: unknown, descricao: string): string => {
  if (erro instanceof LeituraSemRespostaError) return erro.message;
  if (erro instanceof Error && erro.message.trim()) return erro.message.trim();
  const texto = String(erro ?? '').trim();
  return texto || `Não foi possível concluir ${descricao}.`;
};

export function useLeituraLocal<T>(
  chave: string,
  leitura: () => Promise<T>,
  descricao: string
): EstadoDeLeituraLocal<T> {
  // A função de leitura muda a cada render (fecha sobre props). O ref mantém
  // sempre a mais recente sem entrar nas dependências do efeito.
  const leituraRef = useRef(leitura);
  leituraRef.current = leitura;

  const [dados, setDados] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (!chave) {
      setDados(null);
      setIsLoading(false);
      setErro(null);
      return;
    }

    let activa = true;
    // Outra filial/contrato: a lista antiga não serve, sai já.
    setDados(null);
    setIsLoading(true);
    setErro(null);

    comPrazoDeLeitura(leituraRef.current(), descricao)
      .then((resultado) => {
        if (activa) setDados(resultado);
      })
      .catch((falha) => {
        if (activa) setErro(mensagemDoErro(falha, descricao));
      })
      .finally(() => {
        if (activa) setIsLoading(false);
      });

    return () => {
      activa = false;
    };
  }, [chave, tentativa, descricao]);

  const recarregar = useCallback(() => setTentativa((valor) => valor + 1), []);

  return { dados, isLoading, erro, recarregar };
}

export default useLeituraLocal;
