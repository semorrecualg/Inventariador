// trilhaSobreviveAoReset.test.ts — o «Redefinir Acesso» não leva a trilha
//
// O diálogo de «Redefinir Acesso Local» promete que «os dados de auditoria
// salvos no SQLite permanecerão intactos», mas o código apagava
// `localDb.auditLogs` — a única prova do «LOCAL ONDE FOI ENCONTRADO» de cada
// conferência quando a carga apaga o campo no ativo. Esta prova fixa a promessa.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const fonte = readFileSync(
  resolve(__dirname, '../components/Login.tsx'),
  'utf8'
);

describe('«Redefinir Acesso Local» — a trilha de auditoria fica', () => {
  it('o Login não apaga `localDb.auditLogs`', () => {
    expect(fonte).not.toContain('auditLogs.clear()');
  });

  it('continua a limpar a configuração de unidades e a sessão persistida', () => {
    expect(fonte).toContain('localDb.unitConfigs.clear()');
    expect(fonte).toContain('resetLocalAccessStorage()');
  });
});
