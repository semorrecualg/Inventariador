#!/usr/bin/env node
/**
 * GBR KARDEK · Etapa 5 do leitor — votos do plugin ML Kit
 *
 * Falha (exit 1) se:
 *   1. o `package.json` ou o `package-lock.json` deixarem de fixar a versão
 *      exata do plugin (o `^` deixa entrar 6.3.x e o patch deixa de aplicar);
 *   2. o ficheiro do patch mudar de nome, tiver mais do que uma alteração ou
 *      apontar para outro ficheiro;
 *   3. a linha dos votos no patch deixar de ser `10` → `2`;
 *   4. o Java instalado em `node_modules` tiver outro limite, ou já não tiver
 *      as linhas de contexto do patch (o patch deixaria de aplicar).
 *
 * Sem `node_modules` o script avisa e sai com 0: a instalação não é dele.
 * Não precisa de JDK nem de Android SDK. Uso: `npm run check:mlkit-votos`.
 */
'use strict';

const { readFileSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const PLUGIN = '@capacitor-mlkit/barcode-scanning';
const PIN = '6.2.0';
const PATCH_REL = `patches/${PLUGIN.replace('/', '+')}+${PIN}.patch`;
const JAVA_REL = `node_modules/${PLUGIN}/android/src/main/java/io/capawesome/capacitorjs/plugins/mlkit/barcodescanning/BarcodeScanner.java`;

const LINHA_ANTIGA = 'if (votes >= 10) {';
const LINHA_NOVA = 'if (votes >= 2) {';

const appRoot = resolve(__dirname, '..');
const falhas = [];

const lerJson = (rel, aviso) => {
  const caminho = join(appRoot, rel);
  if (!existsSync(caminho)) {
    falhas.push(`${rel} não existe${aviso ? ` (${aviso})` : ''}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(caminho, 'utf8'));
  } catch (erro) {
    falhas.push(`${rel} não é JSON válido: ${erro.message}`);
    return null;
  }
};

// 1. Versão fixa no package.json
const pkg = lerJson('package.json');
if (pkg) {
  const pedido = pkg.dependencies?.[PLUGIN];
  if (pedido !== PIN) {
    falhas.push(`package.json: ${PLUGIN} está em ${JSON.stringify(pedido)}; tem de ser ${PIN} exato (sem ^ ou ~)`);
  }
}

// 2. Versão fixa no package-lock.json
const lock = lerJson('package-lock.json');
if (lock) {
  const raiz = lock.packages?.['']?.dependencies?.[PLUGIN];
  if (raiz !== PIN) {
    falhas.push(`package-lock.json (raiz): ${PLUGIN} está em ${JSON.stringify(raiz)}; tem de ser ${PIN} exato`);
  }
  const instalado = lock.packages?.[`node_modules/${PLUGIN}`]?.version;
  if (instalado !== PIN) {
    falhas.push(`package-lock.json (pacote): versão ${JSON.stringify(instalado)}; o patch é feito para ${PIN}`);
  }
}

// 3. Ficheiro do patch
const patchPath = join(appRoot, PATCH_REL);
let patchTexto = null;
if (!existsSync(patchPath)) {
  falhas.push(`${PATCH_REL} não existe`);
} else {
  patchTexto = readFileSync(patchPath, 'utf8');
  const linhas = patchTexto.split('\n');
  const hunks = linhas.filter(linha => linha.startsWith('@@'));
  const removidas = linhas.filter(linha => linha.startsWith('-') && !linha.startsWith('---'));
  const acrescentadas = linhas.filter(linha => linha.startsWith('+') && !linha.startsWith('+++'));
  const alvos = linhas.filter(linha => linha.startsWith('+++ '));

  if (hunks.length !== 1) {
    falhas.push(`${PATCH_REL}: ${hunks.length} bloco(s) de alteração; a etapa 5 mexe só na linha dos votos`);
  }
  if (alvos.length !== 1 || !alvos[0].includes('BarcodeScanner.java')) {
    falhas.push(`${PATCH_REL}: o patch tem de apontar só para BarcodeScanner.java`);
  }
  if (removidas.length !== 1 || removidas[0].slice(1).trim() !== LINHA_ANTIGA) {
    falhas.push(`${PATCH_REL}: a linha removida tem de ser "${LINHA_ANTIGA}"`);
  }
  if (acrescentadas.length !== 1 || acrescentadas[0].slice(1).trim() !== LINHA_NOVA) {
    falhas.push(`${PATCH_REL}: a linha nova tem de ser "${LINHA_NOVA}" (2 votos)`);
  }
}

// 4. Java instalado: outro limite, ou contexto que já não existe
const javaPath = join(appRoot, JAVA_REL);
let javaEstado = 'plugin não instalado — só o patch e a versão foram verificados';
if (existsSync(javaPath)) {
  const java = readFileSync(javaPath, 'utf8');
  const linhas = java.split('\n').map(linha => linha.trim());
  const limite = linhas.filter(linha => /^if \(votes >= \d+\) \{$/.test(linha));

  if (limite.length !== 1) {
    falhas.push(`${JAVA_REL}: esperava uma linha "if (votes >= N) {" e encontrei ${limite.length}`);
  } else if (limite[0] !== LINHA_ANTIGA && limite[0] !== LINHA_NOVA) {
    falhas.push(`${JAVA_REL}: o limite é "${limite[0]}" e não "${LINHA_ANTIGA}" nem "${LINHA_NOVA}"; rever o patch`);
  }

  if (patchTexto) {
    // As linhas de contexto e a removida têm de aparecer seguidas no ficheiro.
    const antigas = patchTexto
      .split('\n')
      .filter(linha => (linha.startsWith(' ') || linha.startsWith('-')) && !linha.startsWith('---'))
      .map(linha => linha.slice(1).trim());
    const existe = antigas.length > 0 && linhas.some(
      (_, inicio) => antigas.every((esperada, i) => linhas[inicio + i] === esperada)
    );
    const jaAplicado = linhas.includes(LINHA_NOVA) && !linhas.includes(LINHA_ANTIGA);

    if (!existe && !jaAplicado) {
      falhas.push(`${JAVA_REL}: o patch já não aplica — as linhas de contexto mudaram no plugin ${PIN}`);
    }
    javaEstado = jaAplicado
      ? 'plugin instalado com o limite 2 (patch aplicado)'
      : 'plugin instalado com o limite 10 (patch por aplicar)';
  }
}

console.log(`GBR KARDEK · etapa 5: ${PLUGIN} fixado em ${PIN} · ${PATCH_REL}`);
console.log(`estado: ${javaEstado}`);

if (falhas.length === 0) {
  console.log('[ OK ] versão fixa, patch com 10 → 2 e linha dos votos no lugar.');
  process.exit(0);
}

console.error(`[FALHA] ${falhas.length} problema(s) na etapa 5:`);
for (const falha of falhas) console.error(`  ${falha}`);
process.exit(1);
