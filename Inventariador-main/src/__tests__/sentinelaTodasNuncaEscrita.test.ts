// ============================================================================
// sentinelaTodasNuncaEscrita.test.ts — `TODAS` é marcador interno, não filial.
//
// A conta de dono nasceu a gravar `TODAS` como filial no registo local
// (`app_users`) e no login da nuvem. Esse valor viajava para a sessão, para o
// `syncUsersToCloud` e para a barra do app, que dizia «TODAS» em vez da filial
// do CONTRATO DE TRABALHO.
//
// Este gate lê as fontes e falha se a sentinela voltar a ser escrita como
// filial, e fixa as duas correções: a sanitização do dono limpa a filial e o
// login do dono entra sem filial (o contrato é que escolhe).
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));

const arquivosFonte = (dir: string): string[] =>
  readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return nome === '__tests__' ? [] : arquivosFonte(caminho);
    return /\.(ts|tsx)$/.test(nome) ? [caminho] : [];
  });

/** Remove comentários: a sentinela pode ser CITADA em texto, nunca escrita. */
const semComentarios = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// Escritas da sentinela: atribuição a `filial`/`unitId` ou campo de objeto.
// Comparações (`f === 'TODAS'`) e listas de sentinelas não contam.
const ESCRITAS_DA_SENTINELA = [
  /filial\s*=\s*'TODAS'/,
  /filial\s*:\s*'TODAS'/,
  /unitId\s*=\s*'TODAS'/,
  /_unitid\s*=\s*'TODAS'/,
];

describe('a sentinela TODAS nunca é escrita como filial', () => {
  it('nenhum ficheiro de src grava TODAS em filial/unitId', () => {
    const ofensores = arquivosFonte(srcRoot)
      .filter((caminho) => {
        const texto = semComentarios(readFileSync(caminho, 'utf8'));
        return ESCRITAS_DA_SENTINELA.some((re) => re.test(texto));
      })
      .map((caminho) => caminho.slice(srcRoot.length));

    expect(ofensores).toEqual([]);
  });

  it('a sanitização do dono limpa a filial do registo local, sem gravar a sentinela', () => {
    const app = semComentarios(readFileSync(join(srcRoot, 'App.tsx'), 'utf8'));

    expect(app).toMatch(/userList\[adminIndex\]\.filial\s*=\s*''/);
    expect(app).toMatch(/userList\[adminIndex\]\.units\s*=\s*\[\]/);
  });

  it('o login do dono entra sem filial — a filial vem do CONTRATO DE TRABALHO', () => {
    const login = semComentarios(readFileSync(join(srcRoot, 'components/Login.tsx'), 'utf8'));

    expect(login).toMatch(/if \(is_master\) \{[\s\S]*?unitId = '';/);
  });
});
