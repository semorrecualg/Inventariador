// ============================================================================
// reenvioLocaisEncontrados.test.ts — os locais já guardados no aparelho sobem
// de uma só vez para `assets.local_master`.
//
// Depois de a coluna `local_master` existir, os ativos já sincronizados antes
// dela continuam com `_is_synced = 1` e a fila só envia `_is_synced = 0`: o
// local encontrado fica no Dexie e a nuvem mostra «---» em tudo.
//
// A regra do reenvio vive em `utils/reenvioLocais` (quem entra, quando a
// marcação é desfeita e o que dizer); `services/syncService` marca, chama a
// fila normal e conta o que sobrou; `components/SyncManager` liga o botão.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  chaveDaLinha,
  cicloTentouEnviar,
  classificarReenvioLocal,
  contarMotivosDoReenvio,
  deveReenviarLocal,
  feedbackDoReenvioDeLocais,
  localJaReenviado,
  MARCA_LOCAL_REENVIADO,
  tenantDaLinha,
  type LinhaDeReenvio,
  type ResultadoReenvioLocais
} from '../utils/reenvioLocais';

const srcRoot = join(process.cwd(), 'src');
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

/** Código sem comentários: um comentário pode citar o padrão antigo. */
const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const SESSAO = { tenantid: 'CICOPAL', filial: '010101' };

const ativo = (extra: Partial<LinhaDeReenvio> = {}): LinhaDeReenvio => ({
  primarykey: 'AT-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  _localMaster: 'CORREDOR B',
  _is_synced: 1,
  latitude: 41.1234,
  longitude: -8.5678,
  status: 'CONFERIDO',
  ...extra
});

describe('deveReenviarLocal — quem entra no reenvio', () => {
  it('entra o ativo do contrato/filial da sessão que tem local encontrado, GPS e status inventariado', () => {
    expect(deveReenviarLocal(ativo(), SESSAO)).toBe(true);
  });

  it('sem local não há nada a afirmar (não se inventa um local)', () => {
    expect(deveReenviarLocal(ativo({ _localMaster: undefined }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ _localMaster: '   ' }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ _localMaster: null }), SESSAO)).toBe(false);
  });

  it('sem posição GPS não sobe (coordenadas vãs rejeitadas)', () => {
    expect(deveReenviarLocal(ativo({ latitude: undefined, longitude: undefined }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ latitude: '', longitude: '' }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ latitude: 0, longitude: 0 }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ latitude: 0, longitude: 1 }), SESSAO)).toBe(true);
  });

  it('sem status inventariado não sobe (apenas estados não inventariados)', () => {
    expect(deveReenviarLocal(ativo({ status: 'PENDENTE' }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ status: 'BAIXADO' }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ status: 'DIVERGÊNCIA' }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ status: 'FALTA ETIQUETAR' }), SESSAO)).toBe(false);
  });

  it('os status inventariados reconhecidos pelo app entram', () => {
    expect(deveReenviarLocal(ativo({ status: 'CONFERIDO' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'ADOTADO' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'RE_ADOTADO' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'ADOTADO EXTERNO' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'NOVO ITEM' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'ETIQUETADO' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'conferido' }), SESSAO)).toBe(true);
    expect(deveReenviarLocal(ativo({ status: 'CONFERIDO_TRANSFERIDO' }), SESSAO)).toBe(true);
  });

  it('outro contrato fica de fora; sessão sem contrato não deixa passar ninguém', () => {
    expect(deveReenviarLocal(ativo({ tenantid: 'OUTRO' }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo(), { tenantid: '', filial: '010101' })).toBe(false);
  });

  it('aceita as grafias legadas do contrato e da filial que o pull antigo deixou', () => {
    const legado = { primarykey: 'AT-2', _tenantid: 'cicopal', _unitid: '010101 CICOPAL GO', _localMaster: 'X', latitude: 41.1, longitude: -8.5, status: 'CONFERIDO' };
    expect(deveReenviarLocal(legado, SESSAO)).toBe(true);
  });

  it('ativo de outra filial fica de fora', () => {
    expect(deveReenviarLocal(ativo({ filial: '020202' }), SESSAO)).toBe(false);
  });

  it('apagado neste aparelho não sobe (a exclusão vence a edição pendente)', () => {
    expect(deveReenviarLocal(ativo({ _is_deleted: true }), SESSAO)).toBe(false);
    expect(deveReenviarLocal(ativo({ _is_deleted: 1 }), SESSAO)).toBe(false);
  });

  it('sem chave não há linha para casar no ON CONFLICT', () => {
    expect(deveReenviarLocal(ativo({ primarykey: '', id: '' }), SESSAO)).toBe(false);
  });
});

describe('localJaReenviado — o que já subiu não volta a subir', () => {
  it('carimbo + `_is_synced = 1` significa reenviado', () => {
    expect(localJaReenviado(ativo({ [MARCA_LOCAL_REENVIADO]: '2026-12-12T22:00:00.000Z' }))).toBe(true);
  });

  it('sem carimbo não está reenviado (o local nunca subiu)', () => {
    expect(localJaReenviado(ativo())).toBe(false);
    expect(localJaReenviado(ativo({ [MARCA_LOCAL_REENVIADO]: '   ' }))).toBe(false);
  });

  it('ativo editado (`_is_synced = 0`) entra outra vez, mesmo com carimbo', () => {
    expect(localJaReenviado(ativo({ _is_synced: 0, [MARCA_LOCAL_REENVIADO]: '2026-12-12T22:00:00.000Z' }))).toBe(false);
  });

  it('linha vazia não é dada como reenviada', () => {
    expect(localJaReenviado(null)).toBe(false);
  });
});

describe('chaveDaLinha / tenantDaLinha — as chaves da linha', () => {
  it('a chave é o `primarykey`, com `id` como recuo', () => {
    expect(chaveDaLinha({ primarykey: ' AT-9 ' })).toBe('AT-9');
    expect(chaveDaLinha({ id: 'AT-8' })).toBe('AT-8');
    expect(chaveDaLinha({ primarykey: 'AT-1', id: 'AT-8' })).toBe('AT-1');
  });

  it('o contrato aceita `tenantid`, `_tenantid` e `tenantId`', () => {
    expect(tenantDaLinha({ tenantid: ' cicopal ' })).toBe('CICOPAL');
    expect(tenantDaLinha({ _tenantid: 'CICOPAL' })).toBe('CICOPAL');
    expect(tenantDaLinha({ tenantId: 'CICOPAL' })).toBe('CICOPAL');
    expect(tenantDaLinha(null)).toBe('');
  });
});

describe('cicloTentouEnviar — quando a marcação é desfeita', () => {
  it('sem pedido nenhum ao ciclo, a marcação volta atrás', () => {
    expect(cicloTentouEnviar({ processedCount: 0, failedCount: 0 })).toBe(false);
    expect(cicloTentouEnviar({})).toBe(false);
  });

  it('um envio aceite ou uma recusa por registo contam como tentativa', () => {
    expect(cicloTentouEnviar({ processedCount: 1, failedCount: 0 })).toBe(true);
    expect(cicloTentouEnviar({ processedCount: 0, failedCount: 3 })).toBe(true);
  });
});

describe('feedbackDoReenvioDeLocais — o que o operador lê', () => {
  const resultado = (extra: Partial<ResultadoReenvioLocais> = {}): ResultadoReenvioLocais => ({
    alvos: 10,
    restantes: 0,
    devolvidos: 0,
    ...extra
  });

  it('tudo subiu: sucesso com o número de ativos', () => {
    const feedback = feedbackDoReenvioDeLocais(resultado());
    expect(feedback.type).toBe('success');
    expect(feedback.message).toContain('10 ativo(s)');
  });

  it('parte subiu e parte ficou pendente: aviso com os dois números', () => {
    const feedback = feedbackDoReenvioDeLocais(resultado({ restantes: 4 }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('6 de 10');
    expect(feedback.message).toContain('4 continuam pendentes');
  });

  it('o ciclo não correu: nada subiu e a marcação foi desfeita', () => {
    const feedback = feedbackDoReenvioDeLocais(
      resultado({ restantes: 0, devolvidos: 10, erro: 'Sistema blindado (Pronto para Campo).' })
    );
    expect(feedback.type).toBe('error');
    expect(feedback.message).toContain('Sistema blindado');
    expect(feedback.message).toContain('voltaram a «sincronizado»');
  });

  it('nenhum ativo com local no aparelho: não se promete envio', () => {
    const feedback = feedbackDoReenvioDeLocais(resultado({ alvos: 0 }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('Nenhum ativo');
  });

  it('segundo toque sem nada novo: diz que já subiu, em vez de repetir o envio', () => {
    const feedback = feedbackDoReenvioDeLocais(resultado({ alvos: 0, jaEnviados: 73 }));
    expect(feedback.type).toBe('success');
    expect(feedback.title).toBe('Reenvio já feito');
    expect(feedback.message).toContain('73 ativo(s)');
    expect(feedback.message).toContain('já subiram');
  });

  it('nada subiu e nada foi desfeito: os pendentes continuam e o motivo aparece', () => {
    const feedback = feedbackDoReenvioDeLocais(resultado({ restantes: 10, erro: 'Dispositivo em modo Offline' }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('10 ativo(s)');
    expect(feedback.message).toContain('Offline');
  });
});

describe('ligação real — serviço e botão usam a mesma regra', () => {
  it('`syncService` marca, chama a fila normal e conta os pendentes', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    expect(codigo).toContain('export const reenviarLocaisEncontrados');
    expect(codigo).toContain('deveReenviarLocal(');
    expect(codigo).toContain('processDataSyncQueue()');
    expect(codigo).toContain('contarPendentesDoReenvio(');
  });

  it('a leitura do reenvio separa quem já subiu e o serviço carimba o envio confirmado', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    const de = codigo.indexOf('export const prepararMarcacaoDoReenvio');
    expect(de).toBeGreaterThan(-1);
    const ate = codigo.indexOf('export const reenviarLocaisEncontrados', de);
    expect(codigo.slice(de, ate)).toContain('localJaReenviado(');
    expect(codigo).toContain('marcarReenvioConcluido(alvos)');
  });

  it('`SyncManager` liga o botão ao reenvio e ao feedback', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    expect(codigo).toContain('reenviarLocaisEncontrados');
    expect(codigo).toContain('feedbackDoReenvioDeLocais');
    expect(codigo).toContain('handleReenviarLocais');
  });
});

describe('classificarReenvioLocal — porque é que o ativo fica de fora', () => {
  it('entra quando tem local, GPS e status inventariado', () => {
    expect(classificarReenvioLocal(ativo(), SESSAO)).toBe('entra');
  });

  it('sem local é «semLocal»: não se inventa um local a afirmar', () => {
    expect(classificarReenvioLocal(ativo({ _localMaster: undefined }), SESSAO)).toBe('semLocal');
    expect(classificarReenvioLocal(ativo({ _localMaster: '   ' }), SESSAO)).toBe('semLocal');
    expect(classificarReenvioLocal(null, SESSAO)).toBe('semLocal');
  });

  it('com local mas sem GPS é «semGps»: a posição vai buscar-se ao campo', () => {
    expect(
      classificarReenvioLocal(ativo({ latitude: undefined, longitude: undefined }), SESSAO)
    ).toBe('semGps');
    expect(classificarReenvioLocal(ativo({ latitude: 0, longitude: 0 }), SESSAO)).toBe('semGps');
    expect(
      classificarReenvioLocal(ativo({ latitude: Number.NaN, longitude: -8.5 }), SESSAO)
    ).toBe('semGps');
    expect(classificarReenvioLocal(ativo({ latitude: null, longitude: null }), SESSAO)).toBe(
      'semGps'
    );
    expect(classificarReenvioLocal(ativo({ latitude: '', longitude: '' }), SESSAO)).toBe('semGps');
  });

  it('fora de faixa é «semGps»: a validação é a mesma do resto do app', () => {
    expect(classificarReenvioLocal(ativo({ latitude: 91, longitude: -8.5 }), SESSAO)).toBe(
      'semGps'
    );
    expect(classificarReenvioLocal(ativo({ latitude: -91, longitude: -8.5 }), SESSAO)).toBe(
      'semGps'
    );
    expect(classificarReenvioLocal(ativo({ latitude: -8.5, longitude: 181 }), SESSAO)).toBe(
      'semGps'
    );
    expect(classificarReenvioLocal(ativo({ latitude: -8.5, longitude: -181 }), SESSAO)).toBe(
      'semGps'
    );
    // Os extremos das faixas ainda são posições reais (não são ruído):
    expect(classificarReenvioLocal(ativo({ latitude: 90, longitude: 180 }), SESSAO)).toBe('entra');
    expect(classificarReenvioLocal(ativo({ latitude: -90, longitude: -180 }), SESSAO)).toBe(
      'entra'
    );
  });

  it('a regra usa `isValidCoordinate`, a mesma do resto do app', () => {
    const codigo = semComentarios(fonte('utils/reenvioLocais.ts'));
    expect(codigo).toContain("from './gpsCore'");
    expect(codigo).toContain('isValidCoordinate(linha.latitude, linha.longitude)');
  });

  it('com local e GPS mas sem status inventariado é «semStatus»', () => {
    expect(classificarReenvioLocal(ativo({ status: 'PENDENTE' }), SESSAO)).toBe('semStatus');
    expect(classificarReenvioLocal(ativo({ status: 'FALTA ETIQUETAR' }), SESSAO)).toBe('semStatus');
  });

  it('sem GPS e sem status conta uma só vez, como «semGps»', () => {
    expect(
      classificarReenvioLocal(ativo({ latitude: null, longitude: null, status: 'PENDENTE' }), SESSAO)
    ).toBe('semGps');
  });

  it('exclusão, outro contrato, outra filial e sem chave são «outro»', () => {
    expect(classificarReenvioLocal(ativo({ _is_deleted: true }), SESSAO)).toBe('outro');
    expect(classificarReenvioLocal(ativo({ tenantid: 'OUTRO' }), SESSAO)).toBe('outro');
    expect(classificarReenvioLocal(ativo({ filial: '020202' }), SESSAO)).toBe('outro');
    expect(classificarReenvioLocal(ativo({ primarykey: '', id: '' }), SESSAO)).toBe('outro');
    expect(classificarReenvioLocal(ativo(), { tenantid: '', filial: '010101' })).toBe('outro');
  });
});

describe('contarMotivosDoReenvio — os números do diagnóstico', () => {
  it('conta cada motivo, sem depender da ordem', () => {
    expect(
      contarMotivosDoReenvio(['entra', 'semGps', 'semGps', 'semStatus', 'outro', 'semLocal'])
    ).toEqual({ entra: 1, semLocal: 1, semGps: 2, semStatus: 1, outro: 1 });
  });

  it('sem motivos, tudo a zero', () => {
    expect(contarMotivosDoReenvio([])).toEqual({
      entra: 0,
      semLocal: 0,
      semGps: 0,
      semStatus: 0,
      outro: 0
    });
  });
});

describe('feedback com os bloqueados — o motivo aparece no aviso', () => {
  const resumo = (extra: Partial<ResultadoReenvioLocais> = {}): ResultadoReenvioLocais => ({
    alvos: 10,
    restantes: 0,
    devolvidos: 0,
    ...extra
  });

  it('o parcial diz quantos ficam por falta de GPS e de status', () => {
    const feedback = feedbackDoReenvioDeLocais(resumo({ restantes: 4, semGps: 3, semStatus: 1 }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('6 de 10');
    expect(feedback.message).toContain('3 sem GPS gravado');
    expect(feedback.message).toContain('1 sem status inventariado');
  });

  it('nada a reenviar mas com locais presos: os números explicam o porquê', () => {
    const feedback = feedbackDoReenvioDeLocais(resumo({ alvos: 0, semStatus: 5 }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('Nenhum ativo');
    expect(feedback.message).toContain('5 sem status inventariado');
  });

  it('sem bloqueados não se promete um motivo que não existe', () => {
    const feedback = feedbackDoReenvioDeLocais(resumo());
    expect(feedback.message).not.toContain('sem GPS gravado');
    expect(feedback.message).not.toContain('sem status inventariado');
  });
});

describe('uma só passagem — ler, contar e marcar sem efeitos escondidos', () => {
  const corpoDe = (inicio: string, fim: string): string => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    const de = codigo.indexOf(inicio);
    expect(de, `${inicio} desapareceu do serviço`).toBeGreaterThan(-1);
    const ate = codigo.indexOf(fim, de);
    expect(ate, `não achei ${fim}`).toBeGreaterThan(de);
    return codigo.slice(de, ate);
  };

  it('a leitura classifica e conta, e não escreve nem chama a fila', () => {
    const leitura = corpoDe(
      'export const prepararMarcacaoDoReenvio',
      'export const reenviarLocaisEncontrados'
    );
    expect(leitura).toContain('classificarReenvioLocal(');
    expect(leitura).toContain('preparacao.resumo[motivo] += 1');
    expect(leitura).not.toContain('.modify(');
    expect(leitura).not.toContain('bulkPut(');
    expect(leitura).not.toContain('processDataSyncQueue');
  });

  it('o reenvio escreve de forma explícita, sem contar dentro de um predicado', () => {
    // O corpo acaba na contagem do reenvio da área, que vem logo a seguir: o
    // mesmo padrão com o seu próprio `db.local_assets` não entra nesta contagem.
    const reenvio = corpoDe(
      'export const reenviarLocaisEncontrados',
      'export const contarAreasGravadasNoAparelho'
    );
    expect(reenvio).toContain('await prepararMarcacaoDoReenvio(sessao)');
    // A escrita passa pelo mesmo lote pequeno da área: nada de um `bulkPut` único.
    expect(reenvio).toContain('marcarPendentesEmLotes(paraMarcar, aoProgresso)');
    expect(reenvio).not.toContain('bulkPut(');
    expect(reenvio).toContain('semGps: diagnostico.semGps');
    expect(reenvio).toContain('semStatus: diagnostico.semStatus');
    // A contagem saiu do `filter`: o reenvio já não classifica linha a linha.
    expect(reenvio).not.toContain('classificarReenvioLocal(');
    expect(reenvio).not.toContain('diagnostico[motivo]');
    // Uma referência: o desfazer indexado por `_is_synced`.
    expect((reenvio.match(/db\.local_assets/g) || []).length).toBe(1);
  });
});
