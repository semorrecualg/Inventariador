// ============================================================================
// unidadeNaoEhTenant.test.ts — a unidade é a FILIAL; o tenantid é o CONTRATO.
//
// A ficha do ativo passava o `tenantid` do contrato (ex.: CICOPAL) ao
// `determineAssetTag`, que o comparava com a filial do ativo (ex.: 010101
// CICOPAL GO) e marcava tudo como ADOTADO EXTERNO. O mesmo tipo de troca
// aparecia noutras pontas: a lista da unidade casava o `tenantid` do ativo com
// a unidade selecionada, a lista de unidades para atribuir a usuários propunha
// o contrato quando faltava `_unitid`, o Dashboard rotulava o contrato como
// unidade e a trava do auditor usava o contrato como chave de filial.
//
// Este gate lê os ficheiros e falha se a troca voltar.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');
const semComentarios = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('a unidade é a filial — nunca o tenantid', () => {
  it('a lista da unidade no App não casa o tenantid com a unidade selecionada', () => {
    const app = semComentarios(fonte('App.tsx'));

    expect(app, 'a lista da unidade voltou a comparar o tenantid').not.toMatch(
      /assetTenant\s*===\s*selKey/
    );
    expect(app, 'a lista de unidades voltou a usar o tenantid como fallback').not.toContain(
      'a._unitid || a.tenantid'
    );
    expect(app).toContain('pertenceAUnidade(a, selectedUnit)');
    expect(app).toContain('getAssetUnit(a)');
  });

  it('a ficha entrega a unidade (unit) e não o tenantid ao determineAssetTag', () => {
    const ficha = semComentarios(fonte('components/AssetDetail.tsx'));

    expect(ficha).toContain('unit?: string;');
    expect(ficha).toContain('const unidadeAuditada = unit ||');
    expect(ficha).toMatch(/determineAssetTag\(\s*workingAsset,[^;]*unidadeAuditada\s*\)/);
    expect(ficha).not.toMatch(/determineAssetTag\(\s*workingAsset,[^;]*tenantid\s*\)/);
  });

  it('o Dashboard não rotula o contrato como unidade', () => {
    const dashboard = semComentarios(fonte('components/Dashboard.tsx'));
    expect(dashboard).not.toMatch(/subLabel=\{[^}]*tenantid/);
  });

  it('o escopo do auditor não usa o contrato como chave de unidade', () => {
    const scope = semComentarios(fonte('utils/unitScope.ts'));
    expect(scope).not.toMatch(/tenantid\s*\?\s*\[tenantid\]/);
    expect(scope).not.toMatch(/getUnitScopeKeys\([^)]*tenantid/);
  });
});
