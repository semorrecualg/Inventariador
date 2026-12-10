// src/__tests__/tagService.test.ts
// Regras de Ouro das TAGS de auditoria — conferência física (docs/TELA_INVENTARIO.md § 2.5).
import { describe, it, expect } from 'vitest';
import { Asset, TagInventario } from '../types';
import { determineAssetTag, resolvePersistedTag, getTagMetadata, tagParaSaida } from '../services/tagService';

const asset = (patch: Partial<Asset> = {}): Asset => ({
  id: 'a1',
  etiqueta: '000123',
  descricaodoativo: 'CADEIRA',
  status: 'ATIVO',
  filial: 'MATRIZ',
  endereco: 'CORREDOR A',
  ...patch
} as Asset);

describe('determineAssetTag — Regras de Ouro', () => {
  it('ativo no endereço original é PENDENTE antes da conferência', () => {
    expect(determineAssetTag(asset(), 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.PENDENTE);
  });

  it('ativo conferido no endereço original é CONFERIDO', () => {
    expect(determineAssetTag(asset({ _conferido: true }), 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.CONFERIDO);
  });

  it('conferido só pela coluna de auditoria da base conta como conferido', () => {
    // Mesma noção de utils/conferencia: planilha já conferida traz a coluna,
    // não a flag local.
    expect(determineAssetTag(asset({ AUDITOR_STATUS_CONFERENCIA: 'SIM' }), 'CORREDOR A', 'MATRIZ'))
      .toBe(TagInventario.CONFERIDO);
    expect(determineAssetTag(asset({ AUDITOR_STATUS_CONFERENCIA: 'NAO' }), 'CORREDOR A', 'MATRIZ'))
      .toBe(TagInventario.PENDENTE);
  });

  it('ativo conferido em outro endereço é ADOTADO', () => {
    expect(determineAssetTag(asset({ _conferido: true }), 'CORREDOR B', 'MATRIZ')).toBe(TagInventario.ADOTADO);
  });

  it('reconferido em novo local é RE-ADOTADO', () => {
    const moved = asset({ _conferido: true, _localMaster: 'CORREDOR B' });
    expect(determineAssetTag(moved, 'CORREDOR C', 'MATRIZ')).toBe(TagInventario.RE_ADOTADO);
  });

  it('BAIXADO é permanente: continua BAIXADO mesmo conferido e localizado', () => {
    const baixado = asset({ status: 'BAIXA', databaixa: '01/01/2025', _conferido: true });
    expect(determineAssetTag(baixado, 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.BAIXADO);
  });

  it('ativo com data de baixa é DIVERGÊNCIA crítica (regra de ouro)', () => {
    expect(determineAssetTag(asset({ databaixa: '01/01/2025' }), 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.DIVERGENCIA);
  });

  it('registro de outra empresa ainda NÃO auditado não é ADOTADO EXTERNO', () => {
    // A legenda de adoção é do bem que foi encontrado noutro lugar e copiado.
    // Sem `_localMaster` (ou no endereço da base) não houve «de → para»: o
    // cartão segue a regra normal, mesmo com a `filial` a divergir.
    expect(determineAssetTag(asset(), 'CORREDOR A', 'FILIAL-2')).toBe(TagInventario.PENDENTE);
    expect(determineAssetTag(asset({ _conferido: true }), 'CORREDOR A', 'FILIAL-2'))
      .toBe(TagInventario.CONFERIDO);
  });

  it('registro de outra empresa no MESMO endereço da base não é ADOTADO EXTERNO', () => {
    // Sem «de → para» não houve adoção: o bem está onde a base diz e a tag
    // segue a regra normal — conferido no local é CONFERIDO (inventariado).
    const noLocalDaBase = asset({ _conferido: true, _localMaster: 'CORREDOR A' });
    expect(determineAssetTag(noLocalDaBase, 'CORREDOR A', 'FILIAL-2')).toBe(TagInventario.CONFERIDO);
  });

  it('registro de outra empresa encontrado noutro endereço é ADOTADO EXTERNO', () => {
    const movido = asset({ _conferido: true, _localMaster: 'CORREDOR B' });
    expect(determineAssetTag(movido, 'CORREDOR B', 'FILIAL-2')).toBe(TagInventario.ADOTADO_EXTERNO);
  });

  it('novo item permanece NOVO ITEM mesmo conferido', () => {
    expect(determineAssetTag(asset({ _isNew: true, _conferido: true }), 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.NOVO_ITEM);
  });
});

describe('determineAssetTag — emplaquetamento (FALTA ETIQUETAR × ETIQUETADO)', () => {
  const needsLabel = asset({ _plaquetaMaster: 'ETIQUETAR' });

  it('instrução "ETIQUETAR" na plaqueta mestre é FALTA ETIQUETAR', () => {
    expect(determineAssetTag(needsLabel, 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.FALTA_ETIQUETAR);
  });

  it('conferir o bem NÃO conclui o emplaquetamento', () => {
    expect(determineAssetTag({ ...needsLabel, _conferido: true }, 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.FALTA_ETIQUETAR);
  });

  it('plaqueta física "ETIQUETAR" (base sem _plaquetaMaster) também é FALTA ETIQUETAR', () => {
    expect(determineAssetTag(asset({ etiqueta: 'ETIQUETAR', _conferido: true }), 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.FALTA_ETIQUETAR);
  });

  it('_plaquetado confirma a etiquetagem → ETIQUETADO', () => {
    expect(determineAssetTag({ ...needsLabel, _conferido: true, _plaquetado: true }, 'CORREDOR B', 'MATRIZ')).toBe(TagInventario.ETIQUETADO);
  });

  it('tag ETIQUETADO gravada é preservada mesmo sem o flag', () => {
    expect(determineAssetTag({ ...needsLabel, TAG_INVENTARIO: TagInventario.ETIQUETADO }, 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.ETIQUETADO);
  });

  it('BAIXADO continua a vencer o emplaquetamento', () => {
    expect(determineAssetTag({ ...needsLabel, status: 'BAIXA', _plaquetado: true }, 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.BAIXADO);
  });
});

describe('resolvePersistedTag — tags de decisão são preservadas', () => {
  it('preserva RE-ADOTADO gravado mesmo com _localMaster já atualizado', () => {
    const moved = asset({ _conferido: true, _localMaster: 'CORREDOR B', TAG_INVENTARIO: TagInventario.RE_ADOTADO });
    expect(resolvePersistedTag(moved, 'CORREDOR B', 'MATRIZ')).toBe(TagInventario.RE_ADOTADO);
  });

  it('recalcula quando a tag gravada não é uma decisão (ex.: CONFERIDO)', () => {
    const moved = asset({ _conferido: true, TAG_INVENTARIO: TagInventario.CONFERIDO });
    expect(resolvePersistedTag(moved, 'CORREDOR B', 'MATRIZ')).toBe(TagInventario.ADOTADO);
  });

  it('não preserva ADOTADO EXTERNO gravado quando o ativo está no endereço da base', () => {
    const legado = asset({
      _conferido: true,
      _localMaster: 'CORREDOR A',
      TAG_INVENTARIO: TagInventario.ADOTADO_EXTERNO
    });
    expect(resolvePersistedTag(legado, 'CORREDOR A', 'FILIAL-2')).toBe(TagInventario.CONFERIDO);
  });

  it('preserva ADOTADO EXTERNO gravado quando o ativo está noutro endereço', () => {
    const legado = asset({
      _conferido: true,
      _localMaster: 'CORREDOR B',
      TAG_INVENTARIO: TagInventario.ADOTADO_EXTERNO
    });
    expect(resolvePersistedTag(legado, 'CORREDOR B', 'FILIAL-2')).toBe(TagInventario.ADOTADO_EXTERNO);
  });

  it('preserva ADOTADO DE OUTRA FILIAL nos dois lados do vínculo', () => {
    // Destino (item copiado, `_isNew`) e origem (conferida noutra filial): a
    // tag é decisiva e não pode voltar a CONFERIDO/NOVO ITEM ao reconferir.
    const destino = asset({
      _conferido: true,
      _isNew: true,
      _localMaster: 'CORREDOR A',
      TAG_INVENTARIO: TagInventario.ADOTADO_OUTRA_FILIAL
    });
    const origem = asset({
      _conferido: true,
      _localMaster: 'CORREDOR B',
      TAG_INVENTARIO: TagInventario.ADOTADO_OUTRA_FILIAL
    });
    expect(resolvePersistedTag(destino, 'CORREDOR A', 'MATRIZ')).toBe(TagInventario.ADOTADO_OUTRA_FILIAL);
    expect(resolvePersistedTag(origem, 'CORREDOR B', 'MATRIZ')).toBe(TagInventario.ADOTADO_OUTRA_FILIAL);
  });
});

describe('tagParaSaida — exportação, BOOK e impressão', () => {
  it('legado ADOTADO EXTERNO no endereço da base sai como CONFERIDO', () => {
    const legado = asset({
      _conferido: true,
      _localMaster: 'CORREDOR A',
      TAG_INVENTARIO: TagInventario.ADOTADO_EXTERNO
    });
    expect(tagParaSaida(legado)).toBe(TagInventario.CONFERIDO);
  });

  it('legado ADOTADO EXTERNO sem marca de auditoria sai pela regra normal', () => {
    // Registos marcados antes da correção e nunca lidos: não há prova de que o
    // bem saiu da base, por isso o ficheiro de retorno não repete a legenda.
    const legado = asset({ TAG_INVENTARIO: TagInventario.ADOTADO_EXTERNO });
    expect(tagParaSaida(legado)).toBe(TagInventario.PENDENTE);
  });

  it('legado ADOTADO EXTERNO noutro endereço continua a sair como ADOTADO EXTERNO', () => {
    const legado = asset({
      _conferido: true,
      _localMaster: 'CORREDOR B',
      TAG_INVENTARIO: TagInventario.ADOTADO_EXTERNO
    });
    expect(tagParaSaida(legado)).toBe(TagInventario.ADOTADO_EXTERNO);
  });

  it('as restantes tags saem como foram gravadas', () => {
    expect(tagParaSaida(asset({ TAG_INVENTARIO: TagInventario.BAIXADO }))).toBe(TagInventario.BAIXADO);
    expect(tagParaSaida(asset({ TAG_INVENTARIO: TagInventario.FALTA_ETIQUETAR }))).toBe(TagInventario.FALTA_ETIQUETAR);
    expect(tagParaSaida(asset({ TAG_INVENTARIO: TagInventario.ADOTADO_OUTRA_FILIAL }))).toBe(TagInventario.ADOTADO_OUTRA_FILIAL);
    expect(tagParaSaida(asset())).toBe(TagInventario.PENDENTE);
  });
});

describe('TAG_POLICY — cores de alta visibilidade', () => {
  it('BAIXADO usa vermelho crítico e texto legível', () => {
    const meta = getTagMetadata(TagInventario.BAIXADO);
    expect(meta.color.bg).toContain('red-600');
    expect(meta.color.text).toBe('text-white');
  });

  it('NOVO ITEM usa laranja e CONFERIDO verde esmeralda', () => {
    expect(getTagMetadata(TagInventario.NOVO_ITEM).color.bg).toContain('orange');
    expect(getTagMetadata(TagInventario.CONFERIDO).color.bg).toContain('emerald');
  });

  it('ADOTADO DE OUTRA FILIAL tem etiqueta própria e cor distinta', () => {
    const meta = getTagMetadata(TagInventario.ADOTADO_OUTRA_FILIAL);
    expect(meta.label).toBe('ADOTADO DE OUTRA FILIAL');
    expect(meta.color.bg).toContain('cyan');
  });

  it('FALTA ETIQUETAR é âmbar e ETIQUETADO é violeta (Matriz de Tags)', () => {
    expect(getTagMetadata(TagInventario.FALTA_ETIQUETAR).color.bg).toContain('amber');
    expect(getTagMetadata(TagInventario.ETIQUETADO).color.bg).toContain('violet');
  });
});
