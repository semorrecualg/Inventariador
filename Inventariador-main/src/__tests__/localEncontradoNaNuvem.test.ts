// ============================================================================
// localEncontradoNaNuvem.test.ts — «LOCAL ONDE FOI ENCONTRADO» viaja com o ativo.
//
// O `_localMaster` (local onde o auditor encontrou o bem) vivia só no aparelho:
// o envio não o levava (coluna `local_master`) e o pull não o trazia. Depois de
// reinstalar ou sincronizar, a ficha abria com «LOCAL ONDE FOI ENCONTRADO»
// vazio e o bloco de adoção repetia o endereço da base como «novo local» —
// como se o bem tivesse sido inventariado no LOCAL DE ORIGEM.
//
// A ponte passa a viver em `utils/assetAddress` (`assetLocalColumns` e
// `localMasterDaNuvem`) e o payload/pull da nuvem chamam-na.
// ============================================================================
// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { assetLocalColumns, localMasterDaNuvem } from '../utils/assetAddress';
import { mapCloudAssetRow } from '../services/supabaseService';

// jsdom não tem `import.meta.url` de ficheiro: a raiz vem do cwd do vitest.
const srcRoot = join(process.cwd(), 'src');
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

/** Código sem comentários: um comentário pode citar o padrão antigo. */
const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('assetLocalColumns — o local encontrado sobe como `local_master`', () => {
  it('leva o local auditado, sem espaços a mais', () => {
    expect(assetLocalColumns({ _localMaster: '  CORREDOR B ' })).toEqual({ local_master: 'CORREDOR B' });
  });

  it('sem local não envia coluna nenhuma (não apaga a da nuvem)', () => {
    expect(assetLocalColumns({ _localMaster: '   ', endereco: 'ALMOX CENTRAL' })).toEqual({});
    expect(assetLocalColumns({})).toEqual({});
    expect(assetLocalColumns(null)).toEqual({});
  });
});

describe('localMasterDaNuvem — o local encontrado desce do pull', () => {
  it('traz `local_master` para `_localMaster`', () => {
    expect(localMasterDaNuvem({ local_master: 'CORREDOR B' })).toEqual({ _localMaster: 'CORREDOR B' });
  });

  it('linha sem a coluna não apaga o local do aparelho', () => {
    expect(localMasterDaNuvem({})).toEqual({});
    expect(localMasterDaNuvem({ local_master: '  ' })).toEqual({});
  });

  it('`mapCloudAssetRow` devolve o local encontrado à ficha', () => {
    const asset = mapCloudAssetRow({
      id: 'AT-1',
      tenantid: 'T',
      filial: 'F',
      endereco: 'ALMOX CENTRAL',
      local_master: 'CORREDOR B'
    });
    expect(asset._localMaster).toBe('CORREDOR B');
  });

  it('linha sem `local_master` não inventa local', () => {
    const asset = mapCloudAssetRow({
      id: 'AT-2',
      tenantid: 'T',
      filial: 'F',
      endereco: 'ALMOX CENTRAL'
    });
    expect(asset._localMaster).toBeUndefined();
  });
});

describe('a ficha não repete o endereço de origem como «novo local»', () => {
  it('o bloco de adoção só aparece com local encontrado diferente da base', () => {
    const bloco = semComentarios(fonte('components/AssetDetail.tsx'));
    expect(bloco, 'a ficha deixou de usar a regra do endereço').toContain(
      'mesmoEnderecoAuditado(workingAsset)'
    );
    // Só o bloco do «novo local»: a derivação da TAG continua a usar o
    // fallback documentado (`determineAssetTag`), e não é isso que a ficha
    // mostra como «Novo Local (Inventariado)».
    expect(bloco, 'o «novo local» voltou a cair no endereço da base').not.toMatch(
      /Novo Local \(Inventariado\)[\s\S]{0,600}?workingAsset\.endereco/
    );
  });

  it('o envio e o pull usam a ponte do local encontrado', () => {
    for (const rel of ['services/syncService.ts', 'services/supabaseService.ts']) {
      const bloco = semComentarios(fonte(rel));
      expect(bloco, `${rel} deixou de enviar o local encontrado`).toContain('assetLocalColumns(');
    }
    const nuvem = semComentarios(fonte('services/supabaseService.ts'));
    expect(nuvem, 'o pull deixou de trazer o local encontrado').toContain('localMasterDaNuvem(');
  });
});
