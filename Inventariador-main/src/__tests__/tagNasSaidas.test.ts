// ============================================================================
// tagNasSaidas.test.ts — a tag que sai nos documentos é a mesma do ecrã.
//
// A tag gravada pode estar velha (ex.: `ADOTADO EXTERNO` legado num ativo que
// está no próprio endereço da base). Exportação, BOOK PDF, impressão e o termo
// de aceite têm de ler por `tagParaSaida`, que corrige só esse legado — nunca
// `TAG_INVENTARIO` cru.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');
const semComentarios = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('a tag das saídas passa por `tagParaSaida`', () => {
  it('o termo de aceite (Signature) não lê TAG_INVENTARIO cru', () => {
    const signature = semComentarios(fonte('components/Signature.tsx'));
    expect(signature).toContain('tagParaSaida(a)');
    expect(signature).not.toMatch(/a\.TAG_INVENTARIO\s*\|\|/);
  });

  it('BOOK PDF e impressão usam a regra única', () => {
    expect(fonte('utils/reportGenerator.ts')).toContain('tagParaSaida(a)');
    expect(fonte('components/AssetPrintView.tsx')).toContain('tagParaSaida(asset)');
  });

  it('as exportações de App e Dashboard usam a regra única', () => {
    for (const rel of ['App.tsx', 'components/Dashboard.tsx']) {
      const bloco = semComentarios(fonte(rel));
      expect(bloco, `${rel} deixou de usar tagParaSaida`).toContain(
        "res['AUDITOR_TAG_REGRA_OURO'] = tagParaSaida(a);"
      );
      expect(bloco, `${rel} voltou a exportar TAG_INVENTARIO cru`).not.toMatch(
        /AUDITOR_TAG_REGRA_OURO'\]\s*=\s*\(a\.TAG_INVENTARIO/
      );
    }
  });
});
