import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';

/**
 * Carga no Gestor de Base → CONTRATO DE TRABALHO (unidade fundida).
 *
 * O contrato SRE exige `tenantid` em CADA linha preenchida: uma linha sem
 * contrato bloqueia a carga inteira e a mensagem nomeia as linhas do arquivo
 * (1 = cabeçalho). Antes aceitava-se a coluna vazia nalgumas linhas, e essas
 * linhas entravam com a chave composta `['', primarykey]`.
 *
 * O que se confirma no CONTRATO DE TRABALHO (`/contexto`), que herdou a
 * contagem por filial da antiga Unidade Operacional (`/unit`):
 *  - UM cartão por filial (não um por linha);
 *  - a contagem por filial («N ATIVOS») e o total da secção são iguais ao
 *    número de linhas da planilha;
 *  - reimportar a MESMA planilha não cria cópias: continuam 2 cartões e N
 *    ativos.
 */

const CABECALHO = [
  'tenantid', 'filial', 'status', 'etiqueta', 'qt', 'descricaodoativo', 'serial',
  'dataaqusic', 'cnpj', 'nomefornecedor', 'notafiscal', 'endereco', 'registro',
  'subreg', 'databaixa', 'contacontabil', 'primarykey', 'centrodecusto',
  'vlraquisic', 'sn1_recno', 'sn3_recno'
];

const FILIAL_GO = '010101 CICOPAL GO';
const FILIAL_PA = '010102 CICOPAL PA';

/** 6 linhas, 3 por filial — todas com o contrato preenchido. */
const LINHAS: string[][] = [
  ['CICOPAL', FILIAL_GO, 'Em uso', 'ETQ-MISTA-1', '1', 'ATIVO MISTO 1', 'SER-1', '31/12/2025', '', 'Fornecedor XPTO', 'NF-1', 'A 1', 'REG-1', '', '', '', 'PK-MISTA-1', '', '1000', '1', '1'],
  ['CICOPAL', FILIAL_GO, 'Em uso', 'ETQ-MISTA-2', '1', 'ATIVO MISTO 2', 'SER-2', '31/12/2025', '', 'Fornecedor XPTO', 'NF-2', 'A 2', 'REG-2', '', '', '', 'PK-MISTA-2', '', '2000', '2', '2'],
  ['CICOPAL', FILIAL_GO, 'Em uso', 'ETQ-MISTA-3', '1', 'ATIVO MISTO 3', 'SER-3', '31/12/2025', '', 'Fornecedor XPTO', 'NF-3', 'A 3', 'REG-3', '', '', '', 'PK-MISTA-3', '', '3000', '3', '3'],
  ['CICOPAL', FILIAL_PA, 'Em uso', 'ETQ-MISTA-4', '1', 'ATIVO MISTO 4', 'SER-4', '31/12/2025', '', 'Fornecedor XPTO', 'NF-4', 'B 1', 'REG-4', '', '', '', 'PK-MISTA-4', '', '4000', '4', '4'],
  ['CICOPAL', FILIAL_PA, 'Em uso', 'ETQ-MISTA-5', '1', 'ATIVO MISTO 5', 'SER-5', '31/12/2025', '', 'Fornecedor XPTO', 'NF-5', 'B 2', 'REG-5', '', '', '', 'PK-MISTA-5', '', '5000', '5', '5'],
  ['CICOPAL', FILIAL_PA, 'Em uso', 'ETQ-MISTA-6', '1', 'ATIVO MISTO 6', 'SER-6', '31/12/2025', '', 'Fornecedor XPTO', 'NF-6', 'B 3', 'REG-6', '', '', '', 'PK-MISTA-6', '', '6000', '6', '6']
];

const TOTAL_DE_LINHAS = LINHAS.length;

const planilhaCsv = () =>
  [CABECALHO, ...LINHAS].map((linha) => linha.join(',')).join('\n');

/** Índice da linha de dados que fica sem `tenantid` no teste de bloqueio. */
const INDICE_SEM_TENANTID = 4;
/** Linha física no arquivo (1 = cabeçalho). */
const LINHA_SEM_TENANTID = INDICE_SEM_TENANTID + 2;

/** A mesma planilha, com uma linha sem contrato — tem de bloquear a carga. */
const planilhaSemTenantid = () => {
  const linhas = LINHAS.map((linha) => [...linha]);
  linhas[INDICE_SEM_TENANTID][0] = '';
  return [CABECALHO, ...linhas].map((linha) => linha.join(',')).join('\n');
};

/**
 * Fecha os avisos que se sobrepõem ao ecrã (o mais comum é «Operando na Base
 * Local», cujo botão se chama **Confirmar**). O spec antigo só conhecia «OK»:
 * o aviso ficava aberto e o toque seguinte nunca chegava ao contrato.
 */
const fecharAvisos = async (page: Page) => {
  for (let i = 0; i < 3; i += 1) {
    const aviso = page.getByRole('button', { name: /^(OK|Confirmar)$/ });
    if (!(await aviso.first().isVisible().catch(() => false))) return;
    await aviso.first().click().catch(() => {});
    await page.waitForTimeout(150);
  }
};

/**
 * O login `admin/admin` resolve ADMINISTRADOR GLOBAL — um perfil **sem
 * contrato**. Nesse caso o ecrã abre na escolha do CONTRATO e a lista de
 * filiais só é montada depois de escolher um. O spec antigo assumia o contrato
 * já resolvido e por isso encontrava zero cartões em CI.
 *
 * O cartão do contrato é o único botão que anuncia «N filial(is) na base»;
 * usar o nome do contrato casaria também com os cartões de filial.
 */
const escolherContrato = async (page: Page) => {
  const cartao = page.locator('button', { hasText: /filial\(is\) na base/ });
  const filiais = page.locator('[data-testid="filial-options"] > button');

  // O URL muda para `/contexto` antes de o ecrã montar. Esperar por uma das
  // duas formas — contrato por escolher OU filiais já montadas — em vez de
  // desistir no primeiro instante: era esta corrida que dava o spec flaky
  // (falhava à primeira e passava no retry, com o ecrã já quente).
  await expect
    .poll(
      async () =>
        (await cartao.first().isVisible().catch(() => false)) || (await filiais.count()) > 0,
      { timeout: 20000, intervals: [250, 500, 1000] }
    )
    .toBe(true);

  if ((await filiais.count()) > 0) return; // o contrato já está resolvido

  // O aviso de mudança de modo pode montar depois do ecrã: fechá-lo agora,
  // senão o toque no cartão do contrato cai no overlay.
  await fecharAvisos(page);
  await cartao.first().click();

  const acessar = page.getByRole('button', { name: /Acessar o Módulo/i });
  // Em algumas versões a escolha do contrato já monta as filiais na mesma
  // tela; noutras é preciso entrar no módulo. Os dois caminhos são aceites.
  const montou = await expect
    .poll(async () => (await filiais.count()) > 0, { timeout: 5000, intervals: [250, 500, 1000] })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  if (!montou && (await acessar.isEnabled().catch(() => false))) {
    await acessar.click();
    await page.waitForURL(/#\/contexto$/, { timeout: 15000 });
  }
};

/** Abre um ecrã da app pelo mesmo `pushScreen` que os botões usam. */
const abrirEcra = async (page: Page, ecra: string) => {
  await page.evaluate((destino) => {
    (window as unknown as { pushScreen: (screen: string) => void }).pushScreen(destino);
  }, ecra);
};

/** Carrega a planilha mista pelo input do botão «SELECIONAR E CARREGAR PLANILHA». */
const carregarPlanilha = async (page: Page) => {
  await expect(page.locator('#file-loader')).toBeAttached({ timeout: 20000 });
  await page.setInputFiles('#file-loader', {
    name: 'carga-mista.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(planilhaCsv(), 'utf-8')
  });

  // O log do Gestor de Base fecha a carga; só depois disto a base local tem
  // as linhas e a Unidade Operacional pode ser lida com confiança.
  await expect(
    page.getByText(new RegExp(`${TOTAL_DE_LINHAS} ativos injetados com sucesso`))
  ).toBeVisible({ timeout: 60000 });

  // Aviso de mudança para BASE LOCAL (só aparece quando o modo muda). O botão
  // já foi «OK» e hoje é «Confirmar». Espera-o aparecer — decidir num instante
  // deixava a camada modal aberta e o toque seguinte ficava bloqueado.
  await fecharAvisoBaseLocal(page);
};

/** Fecha o aviso «Operando na Base Local», esperando que ele monte/feche. */
const fecharAvisoBaseLocal = async (page: Page) => {
  const aviso = page.getByRole('heading', { name: /Operando na Base Local/i });
  await aviso.waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined);
  if (!(await aviso.isVisible().catch(() => false))) return;
  await page.getByRole('button', { name: /^(OK|Confirmar)$/ }).first().click();
  await aviso.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => undefined);
};

/** Abre o CONTRATO DE TRABALHO e confere filiais, contagens e total. */
const confirmarUnidadeSemCopias = async (page: Page) => {
  await abrirEcra(page, 'WORK_CONTEXT_SELECTION');
  await page.waitForURL(/#\/contexto$/, { timeout: 15000 });

  // Admin global: contrato ainda por escolher → as filiais não existem ainda.
  await fecharAvisos(page);
  await escolherContrato(page);
  await fecharAvisos(page);

  // Um cartão por filial.
  await expect(page.locator('[data-testid="filial-options"] > button')).toHaveCount(2, { timeout: 20000 });
  await expect(page.getByText(FILIAL_GO, { exact: true })).toHaveCount(1);
  await expect(page.getByText(FILIAL_PA, { exact: true })).toHaveCount(1);

  // 3 linhas em cada filial.
  await expect(page.getByText(/3 ATIVOS/)).toHaveCount(2);

  // Resumo da secção: o total é o número de linhas da planilha.
  await expect(page.getByTestId('filial-summary')).toContainText(`${TOTAL_DE_LINHAS} ativos`);
};

/** Login do mestre local e entrada no Gestor de Base. */
const entrarNoGestorDeBase = async (page: Page) => {
  await page.goto('/#/login');
  await page.getByPlaceholder(/Digite seu usuário/).fill('admin');
  await page.getByPlaceholder('••••••••').fill('admin');
  await page.getByRole('button', { name: /Acessar Sistema/i }).click();

  // Aparelho novo (base vazia) → Gestor de Base. Se o pós-login parar no
  // contrato, o caminho para o Gestor é o mesmo `pushScreen` da app.
  await page.waitForURL(/\/(contexto|db-manager)/, { timeout: 20000 });
  await fecharAvisos(page);
  if (!page.url().includes('/db-manager')) await abrirEcra(page, 'DATABASE_MANAGER');
};

test.describe('Carga — um cartão por filial e total do cabeçalho', () => {
  test('planilha completa mantém 2 cartões e o total igual às linhas', async ({ page }) => {
    await entrarNoGestorDeBase(page);
    await carregarPlanilha(page);
    await confirmarUnidadeSemCopias(page);
  });

  test('linha sem tenantid bloqueia a carga e nomeia a linha do arquivo', async ({ page }) => {
    await entrarNoGestorDeBase(page);

    await expect(page.locator('#file-loader')).toBeAttached({ timeout: 20000 });
    await page.setInputFiles('#file-loader', {
      name: 'carga-sem-tenantid.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(planilhaSemTenantid(), 'utf-8')
    });

    // A carga inteira é bloqueada (não entra nenhuma linha) e a mensagem dá a
    // linha física a corrigir no Excel.
    await expect(
      page.getByText(/CARGA BLOQUEADA: 1 linha\(s\) sem 'tenantid'/)
    ).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(new RegExp(`Linhas: linha ${LINHA_SEM_TENANTID}\\b`))).toBeVisible();
    await expect(page.getByText(/ativos injetados com sucesso/)).toHaveCount(0);
  });

  test('reimportar a mesma planilha não duplica cartões nem ativos', async ({ page }) => {
    await entrarNoGestorDeBase(page);
    await carregarPlanilha(page);
    await confirmarUnidadeSemCopias(page);

    // Volta ao Gestor de Base e carrega o MESMO ficheiro outra vez.
    await abrirEcra(page, 'DATABASE_MANAGER');
    await page.waitForURL(/#\/db-manager$/, { timeout: 15000 });
    await carregarPlanilha(page);

    // A carga é idempotente: um cartão por filial e o total da planilha, sem
    // uma segunda cópia de cada ativo.
    await confirmarUnidadeSemCopias(page);
  });
});
