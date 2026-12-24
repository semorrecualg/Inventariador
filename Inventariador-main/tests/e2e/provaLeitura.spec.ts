import { test, expect } from '@playwright/test';

/**
 * CAPTURA 6 — a leitura real, provada.
 *
 * Todos os testes do Scanner (incluindo os do rearme e da mediana) usam o
 * `html5-qrcode` simulado: dizem que o componente faz o que o contrato diz, não
 * que o pipeline descodifica. Esta spec troca o fake por uma câmara sintética —
 * um `MediaStream` que sai de um `<canvas>` onde está um QR conhecido — e espera
 * que o caminho real (html5-qrcode + ZXing, o mesmo que corre no telemóvel)
 * devolva o texto.
 *
 * A página é `/prova-leitura.html` (harness de `src/__prova__/`): monta o
 * `Scanner` verdadeiro, sem base de dados nem login, porque o que se prova aqui
 * é a descodificação e não o fluxo do inventário.
 *
 * O harness devolve **duas câmaras** em `enumerateDevices`, por isso o leitor
 * abre pelo `deviceId` da última — o caminho que a captura 6 contornou e a 6b
 * corrigiu (a lista a chegar desmontava a câmara e o ecrã ficava em «Scanner
 * paused»). É de propósito: a prova atravessa o arranque que falhou, e não só o
 * `facingMode`.
 *
 * O Chromium é o único alvo: `canvas.captureStream()` é o que dá o feed, e o
 * `object-fit: cover` do leitor é estável nele. Correr isto em WebKit/Firefox
 * não prova mais nada sobre o aparelho e só acrescenta flakiness.
 */

/** O texto que a câmara sintética mostra. Fixo para a asserção ser exacta. */
const CODIGO_DA_PROVA = 'INV-E2E-0001';

// Retrato: o `aspectRatio` do leitor é escolhido por `innerHeight > innerWidth`
// e é aplicado como constraint ao track. Em paisagem o feed sintético (9:16)
// era esmagado para 270×152 px e o QR deixava de ter píxeis para descodificar.
test.use({ viewport: { width: 480, height: 800 } });

test.describe('Leitura real — câmara sintética', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'prova de leitura só no Chromium: é o único alvo que usa captureStream()'
  );

  test('o pipeline descodifica o QR do feed sintético e regista o tempo até ler', async ({ page }) => {
    await page.goto('/prova-leitura.html');

    // Sem este estado, uma falha de leitura podia ser apenas um ecrã em erro
    // (permissão, arranque). A prova só começa quando há câmara e leitor vivos.
    await expect(page.getByTestId('prova-leitura-estado')).toHaveText('câmara sintética activa', {
      timeout: 20000
    });

    // «Trocar Câmera» só existe com 2+ câmaras listadas: vê-lo prova que a
    // enumeração chegou ao estado da UI — e, antes da correção da captura 6b,
    // era precisamente essa chegada que fechava a câmara.
    await expect(page.getByTitle('Trocar Câmera')).toBeVisible({ timeout: 20000 });

    // O equivalente a apontar: o código já está no feed. O teto é largo (o
    // arranque tem uma pausa de 500 ms e a descodificação corre a 10 fps), mas
    // existe: um teste que espera para sempre nunca falha.
    await expect(page.getByTestId('prova-leitura-leitura')).toHaveText(CODIGO_DA_PROVA, {
      timeout: 30000
    });

    // O texto exportado (captura 4) existe na página real e é o do mesmo
    // diagnóstico: com uma câmara de campo a leitura chega depois de quadros
    // falhados (mediana com `n=1`); numa imagem já parada pode descodificar no
    // primeiro quadro, e aí não há espera para medir. As duas são honestas.
    const diagnostico = await page.getByTestId('prova-leitura-diagnostico').textContent();
    expect(diagnostico).toContain('Diagnóstico de Leitura — Scanner');
    expect(diagnostico).toContain('Rearmes por falta de recorte: 0');
    expect(diagnostico).toMatch(/Mediana até ler: (sem amostra|\d+ ms · P95 \d+ ms · n=1)/);
  });
});
