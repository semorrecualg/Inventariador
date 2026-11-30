// src/__tests__/guardaSeloTrocaModo.test.ts
// ============================================================================
// O SELO PODE ENTRAR ENTRE O DIÁLOGO E O CLIQUE — guarda do último passo (#204)
//
// `planBaseModeSwitch` decide na abertura do diálogo: aparelho blindado cai no
// fluxo guiado (`unseal-and-switch`), que remove o selo com auditoria antes de
// gravar o modo. Mas entre abrir «Trocar para Base Oficial?» e o utilizador
// confirmar, a blindagem pode entrar — «Pronto para Campo» noutro ecrã, evento
// de soberania, outra aba. É essa reavaliação que vive no `onConfirm` do
// diálogo e que ficou sem teste no PR #204: aqui fixa-se que a nuvem nunca
// ativa com o aparelho blindado e que o modo não chega a ser gravado.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const fonte = (rel: string) => readFileSync(join(process.cwd(), 'src', rel), 'utf8');

describe('guarda do selo na confirmação da troca de modo', () => {
  const app = fonte('App.tsx');
  const dialogo = app.indexOf('title: `Trocar para ${destino}?`');
  const confirmar = app.indexOf('onConfirm:', dialogo);
  const guarda = app.indexOf('if (isSystemLocked())', dialogo);
  const grava = app.indexOf('handleUpdateDatabaseMode(mode);', dialogo);

  it('reavalia o selo dentro do onConfirm, antes de gravar o modo', () => {
    expect(dialogo).toBeGreaterThan(0);
    expect(confirmar).toBeGreaterThan(dialogo);
    expect(guarda).toBeGreaterThan(confirmar);
    expect(grava).toBeGreaterThan(guarda);
  });

  it('blindado no clique, avisa e não grava o modo', () => {
    const entre = app.slice(guarda, grava);

    expect(entre).toContain('Blindagem ativa — Base Oficial bloqueada');
    expect(entre).toContain('return;');
    // A guarda lê a regra única, não uma comparação à mão da chave.
    expect(entre).not.toContain('localStorage.getItem');
  });
});
