// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  escrever: vi.fn(),
  nativo: vi.fn(() => true)
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mocks.nativo() } }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { writeFile: mocks.escrever },
  Directory: { Documents: 'DOCUMENTS' }
}));

import {
  PASTA_DO_LAUDO,
  base64DoDataUrl,
  gravarLaudoPng
} from '../services/laudoEnderecoExportService';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('entrega do laudo PNG', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.nativo.mockReturnValue(true);
    mocks.escrever.mockResolvedValue(undefined);
  });

  it('tira o prefixo data-url antes de gravar', () => {
    expect(base64DoDataUrl(PNG)).toBe('iVBORw0KGgo=');
    expect(base64DoDataUrl('iVBORw0KGgo=')).toBe('iVBORw0KGgo=');
  });

  it('no APK grava o base64 em Documentos/GBR_KARDEK_DATA', async () => {
    const destino = await gravarLaudoPng(PNG, 'laudo-perimetro-patio-2026-11-29.png');

    expect(destino).toBe('nativo');
    expect(mocks.escrever).toHaveBeenCalledWith({
      path: `${PASTA_DO_LAUDO}/laudo-perimetro-patio-2026-11-29.png`,
      data: 'iVBORw0KGgo=',
      directory: 'DOCUMENTS',
      recursive: true
    });
  });

  it('falha de gravação no aparelho devolve falhou, sem rebentar', async () => {
    mocks.escrever.mockRejectedValue(new Error('sem espaço'));

    await expect(gravarLaudoPng(PNG, 'x.png')).resolves.toBe('falhou');
  });

  it('no browser descarrega pelo link, sem tocar no Filesystem', async () => {
    mocks.nativo.mockReturnValue(false);
    const clique = vi.fn();
    const remover = vi.fn();
    const criar = vi
      .spyOn(document, 'createElement')
      .mockReturnValue({ href: '', download: '', click: clique, remove: remover } as unknown as HTMLElement);
    const anexar = vi
      .spyOn(document.body, 'appendChild')
      .mockImplementation(() => document.body);

    const destino = await gravarLaudoPng(PNG, 'laudo.png');

    expect(destino).toBe('web');
    expect(clique).toHaveBeenCalledTimes(1);
    expect(remover).toHaveBeenCalledTimes(1);
    expect(mocks.escrever).not.toHaveBeenCalled();

    criar.mockRestore();
    anexar.mockRestore();
  });
});
