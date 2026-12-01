// ============================================================================
// moduloTermicoNativo.test.ts — a ponte `window.ThermalModule` existe mesmo?
//
// O código JS sempre procurou `window.ThermalModule`, mas nada o definia: nem o
// repositório tem um projecto `android/` versionado (o APK nasce com
// `npx cap add android`), nem o casco gerado regista interfaces. A ponte vive
// agora em `android-overlay/MainActivity.java` e é instalada pelo workflow.
//
// Este gate prova duas metades que a suíte JS não alcança: (1) a classe nativa
// regista a interface com o nome que o JS procura e lê o sensor; (2) o build do
// APK copia essa classe para o casco e falha se ela não ficar lá.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raizApp = fileURLToPath(new URL('../..', import.meta.url));
const lerApp = (rel: string): string => readFileSync(join(raizApp, rel), 'utf8');
const raizRepo = fileURLToPath(new URL('../../../', import.meta.url));
const lerRepo = (rel: string): string => readFileSync(join(raizRepo, rel), 'utf8');

describe('a ponte térmica nativa', () => {
  const java = (): string => lerApp('android-overlay/MainActivity.java');

  it('regista a interface com o nome que o JS procura', () => {
    expect(java()).toContain('addJavascriptInterface');
    expect(java()).toMatch(/BRIDGE_NAME\s*=\s*"ThermalModule"/);
  });

  it('expõe getDeviceMetrics a devolver JSON com a temperatura e o estado térmico', () => {
    const fonte = java();

    expect(fonte).toContain('@JavascriptInterface');
    expect(fonte).toContain('getDeviceMetrics');
    expect(fonte, 'a temperatura deixou de vir do sensor da bateria').toContain(
      'BatteryManager.EXTRA_TEMPERATURE'
    );
    expect(fonte).toContain('getCurrentThermalStatus');
  });

  it('não inventa temperatura quando o sensor não responde', () => {
    expect(java()).toMatch(/source"\s*,\s*"unavailable"/);
  });
});

describe('o build do APK instala a ponte', () => {
  const workflow = (): string => lerRepo('.github/workflows/android-build.yml');

  it('copia o MainActivity versionado por cima do gerado', () => {
    const fonte = workflow();

    expect(fonte).toContain('android-overlay/MainActivity.java');
    expect(fonte, 'o passo não copia para o casco gerado').toMatch(
      /cp\s+android-overlay\/MainActivity\.java/
    );
  });

  it('falha o build se a ponte não ficar no casco', () => {
    const fonte = workflow();

    expect(fonte).toMatch(/grep -q 'addJavascriptInterface'/);
    expect(fonte).toMatch(/grep -q '"ThermalModule"'/);
  });

  it('acerta o pacote da classe gerada em vez de o fixar', () => {
    expect(workflow()).toMatch(/package \$PKG/);
  });
});
