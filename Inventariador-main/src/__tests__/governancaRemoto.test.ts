import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';

const require = createRequire(import.meta.url);
const { atualizarReferenciaRemota, compararComRemoto, descreverComparacao } = require(
  '../../scripts/verify-governance.cjs',
) as {
  atualizarReferenciaRemota: (git: GitFake) => boolean;
  compararComRemoto: (
    git: GitFake,
    opts?: { offline?: boolean },
  ) => { verificado: boolean; motivo?: string; ahead?: number; behind?: number };
  descreverComparacao: (
    comparacao: { verificado: boolean; motivo?: string; ahead?: number; behind?: number } | null,
    ciMode: boolean,
  ) => { status: 'ok' | 'warn' | 'fail'; message: string };
};

type GitFake = (...args: string[]) => string | null;

/**
 * Falso `git`: responde só aos comandos que o verificador usa.
 * `falhas` diz quais devem falhar (devolver null, como o execFileSync do script).
 */
function gitFalso(opts: {
  fetchOk?: boolean;
  refOk?: boolean;
  behind?: number | null;
  ahead?: number | null;
  chamadas?: string[][];
}): GitFake {
  const { fetchOk = true, refOk = true, behind = 0, ahead = 0, chamadas } = opts;
  return (...args: string[]) => {
    chamadas?.push(args);
    if (args[0] === 'fetch') return fetchOk ? '' : null;
    if (args[0] === 'rev-parse') return refOk ? '0'.repeat(40) : null;
    if (args[0] === 'rev-list') {
      if (args[2] === 'HEAD..origin/main') return behind === null ? null : String(behind);
      return ahead === null ? null : String(ahead);
    }
    return null;
  };
}

describe('governança · comparação com origin/main', () => {
  it('atualiza origin/main antes de comparar', () => {
    const chamadas: string[][] = [];
    const res = compararComRemoto(gitFalso({ chamadas }));
    expect(res).toEqual({ verificado: true, behind: 0, ahead: 0 });
    expect(chamadas[0]).toEqual([
      'fetch',
      '--quiet',
      '--no-tags',
      'origin',
      '+refs/heads/main:refs/remotes/origin/main',
    ]);
  });

  it('devolve os números quando a referência ficou atualizada', () => {
    expect(compararComRemoto(gitFalso({ ahead: 2, behind: 1 }))).toEqual({
      verificado: true,
      behind: 1,
      ahead: 2,
    });
  });

  it('não inventa número quando o git fetch falha', () => {
    const res = compararComRemoto(gitFalso({ fetchOk: false }));
    expect(res).toEqual({ verificado: false, motivo: 'fetch' });
    const linha = descreverComparacao(res, true);
    expect(linha.status).toBe('warn');
    expect(linha.message).toContain('não verificado');
    expect(linha.message).toContain('git fetch falhou');
    expect(linha.message).not.toMatch(/\d+ commit\(s\)/);
  });

  it('não inventa número quando origin/main continua ausente', () => {
    const res = compararComRemoto(gitFalso({ refOk: false }));
    expect(res).toEqual({ verificado: false, motivo: 'fetch' });
    expect(descreverComparacao(res, false).message).toContain('não verificado');
  });

  it('não inventa número quando o rev-list falha', () => {
    expect(compararComRemoto(gitFalso({ ahead: null }))).toEqual({ verificado: false });
    expect(compararComRemoto(gitFalso({ behind: null }))).toEqual({ verificado: false });
  });

  it('em --offline não faz fetch e não confirma a referência', () => {
    const chamadas: string[][] = [];
    const res = compararComRemoto(gitFalso({ chamadas }), { offline: true });
    expect(res).toEqual({ verificado: false, motivo: 'offline' });
    expect(chamadas).toEqual([]);
  });

  it('a linha de relatório em --offline diz não verificado pelo modo offline', () => {
    const res = compararComRemoto(gitFalso({}), { offline: true });
    const linha = descreverComparacao(res, true);
    expect(linha.status).toBe('warn');
    expect(linha.message).toContain('não verificado');
    expect(linha.message).toContain('modo --offline não faz git fetch');
    expect(linha.message).not.toMatch(/\d+ commit\(s\)/);
  });

  it('atualizarReferenciaRemota só confirma com fetch e referência válidos', () => {
    expect(atualizarReferenciaRemota(gitFalso({}))).toBe(true);
    expect(atualizarReferenciaRemota(gitFalso({ fetchOk: false }))).toBe(false);
    expect(atualizarReferenciaRemota(gitFalso({ refOk: false }))).toBe(false);
  });
});

describe('governança · linha de relatório da comparação', () => {
  it('diz sincronizado quando HEAD e origin/main coincidem', () => {
    expect(descreverComparacao({ verificado: true, ahead: 0, behind: 0 }, true)).toEqual({
      status: 'ok',
      message: 'sincronizado com origin/main',
    });
  });

  it('avisa de commits à frente só com referência verificada', () => {
    const linha = descreverComparacao({ verificado: true, ahead: 3, behind: 0 }, true);
    expect(linha.status).toBe('warn');
    expect(linha.message).toContain('3 commit(s) locais à frente de origin/main');
  });

  it('trata atrás de origin/main como aviso no modo --ci e falha fora dele', () => {
    expect(descreverComparacao({ verificado: true, ahead: 0, behind: 1 }, true).status).toBe('warn');
    expect(descreverComparacao({ verificado: true, ahead: 0, behind: 1 }, false).status).toBe('fail');
  });

  it('trata comparação ausente como não verificada', () => {
    const linha = descreverComparacao(null, true);
    expect(linha.status).toBe('warn');
    expect(linha.message).toContain('não verificado');
  });
});
