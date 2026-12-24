/**
 * Runner do benchmark de leitura no browser, com o IndexedDB REAL do Chromium.
 *
 * Mede as mesmas seis leituras do `bench/leituraBarata.bench.ts` (Node com
 * `fake-indexeddb`), a partir do mesmo módulo `bench/leituraBarataComum.ts`.
 * Corre com o servidor do app (`npm run dev`) e abre
 * `http://localhost:5173/bench/browser/`.
 *
 * Tamanho por parâmetro: `?rows=50000&logs=30000&reps=3`.
 * O resultado fica em `window.__benchResultado`; a página mostra a tabela.
 */
import {
  TAMANHOS_PADRAO,
  correrMedicoes,
  formatarTabela,
  semear,
  type ResultadoDoBench,
} from '../leituraBarataComum';

interface ResultadoPublicado {
  ok: boolean;
  texto: string;
  erro?: string;
  resultado?: ResultadoDoBench;
}

const params = new URLSearchParams(location.search);
const numero = (nome: string, padrao: number) => {
  const valor = Number(params.get(nome));
  return Number.isFinite(valor) && valor > 0 ? valor : padrao;
};

const tamanhos = {
  linhas: numero('rows', TAMANHOS_PADRAO.linhas),
  trilha: numero('logs', TAMANHOS_PADRAO.trilha),
  repeticoes: numero('reps', TAMANHOS_PADRAO.repeticoes),
};

const saida = document.getElementById('saida');
const escrever = (mensagem: string) => {
  if (saida) saida.textContent = mensagem;
};

const publicar = (resultado: ResultadoPublicado) => {
  (window as unknown as { __benchResultado?: ResultadoPublicado }).__benchResultado = resultado;
};

const main = async () => {
  escrever(`a semear ${tamanhos.linhas} linhas e ${tamanhos.trilha} eventos…`);
  await semear(tamanhos);

  const resultado = await correrMedicoes(tamanhos, escrever);
  const texto = formatarTabela(resultado);
  const ok = resultado.conferencias.every(c => c.igual);

  escrever(texto + '\n\nmotor: IndexedDB real do browser');
  publicar({ ok, texto, resultado });
};

main().catch((erro: unknown) => {
  const texto = `falhou: ${erro instanceof Error ? erro.message : String(erro)}`;
  escrever(texto);
  publicar({ ok: false, texto, erro: texto });
});
