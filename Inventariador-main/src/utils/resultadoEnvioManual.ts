/**
 * O QUE O BOTÃO «SINCRONIZAR AGORA» DIZ
 * ============================================================================
 * O botão chamava a fila e recarregava os contadores sem ler o resultado: com o
 * portão fechado (Base Local), a fila em recuo ou os pendentes de outra filial,
 * a fila devolvia `processedCount: 0` e a tela voltava igual — o operador lia
 * «feito» e nada subia. A mensagem passa a sair do resultado real da fila.
 */
export type ResultadoFilaDados = {
  success: boolean;
  processedCount: number;
  failedCount?: number;
  error?: string;
  /** Já havia um ciclo de envio em curso: este pedido não enviou nada. */
  emCurso?: boolean;
};

export type FeedbackEnvioManual = {
  type: 'success' | 'error' | 'warning';
  title: string;
  message: string;
};

export const feedbackDoEnvioManual = (
  resultado: ResultadoFilaDados,
  restantes: number
): FeedbackEnvioManual => {
  const enviados = resultado.processedCount;
  const recusados = resultado.failedCount ?? 0;

  if (resultado.emCurso) {
    return {
      type: 'warning',
      title: 'Envio em curso',
      message: `O envio já está a decorrer neste aparelho.${restantes > 0 ? ` Os ${restantes} ativo(s) pendentes sobem no fim deste ciclo.` : ''} Não é preciso tocar outra vez.`
    };
  }

  if (enviados > 0 && recusados > 0) {
    return {
      type: 'warning',
      title: 'Envio parcial',
      message: `${enviados} ativo(s) subiram para a Base Oficial e ${recusados} foram recusados.${resultado.error ? ` Motivo: ${resultado.error}` : ''}`
    };
  }

  if (enviados > 0) {
    return {
      type: 'success',
      title: 'Enviado',
      message: `${enviados} ativo(s) subiram para a Base Oficial.${restantes > 0 ? ` Ainda faltam ${restantes} neste aparelho (o ciclo continua sozinho).` : ' Nada ficou pendente.'}`
    };
  }

  if (resultado.error) {
    return {
      type: 'error',
      title: 'Nada foi enviado',
      message: `${resultado.error}${restantes > 0 ? ` ${restantes} ativo(s) continuam guardados neste aparelho.` : ''}`
    };
  }

  if (restantes > 0) {
    return {
      type: 'warning',
      title: 'Nada foi enviado',
      message: `Nenhum dos ${restantes} pendente(s) desta filial foi processado. O ciclo de 60 segundos volta a tentar; se persistir, abra o Gestor de Base.`
    };
  }

  return {
    type: 'success',
    title: 'Tudo em dia',
    message: 'Não há ativos pendentes nesta filial.'
  };
};
