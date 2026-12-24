// src/utils/median.ts
// A mediana das amostras em milissegundos, num só sítio.
//
// Duas medições da sessão usam a mesma conta: o tempo até ler (captura 2) e o
// tempo de leitor até aos 48 °C (captura 7a). Fica num módulo próprio para o
// `scanDiagnostics` poder repor o orçamento térmico no reset da sessão sem criar
// um ciclo de imports com o `thermalBudget`.
export const percentileOf = (values: readonly number[], p: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // Posto mais próximo: com 20 amostras, o P95 é a 19.ª (a segunda pior).
  // Amostras pequenas nunca devolvem o maior valor como se fosse um P99.
  const clamped = Math.min(100, Math.max(0, p));
  const rank = Math.ceil((clamped / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
};

export const medianOf = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};
