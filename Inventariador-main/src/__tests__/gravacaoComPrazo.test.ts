import { describe, it, expect, vi, afterEach } from 'vitest';
import { comPrazo, GRAVACAO_MAX_MS } from '../utils/gravacaoComPrazo';

afterEach(() => {
  vi.useRealTimers();
});

describe('comPrazo — prazo da gravação de uma leitura', () => {
  it('devolve o desfecho quando a gravação termina a tempo', async () => {
    const r = await comPrazo(Promise.resolve(false), 1000);
    expect(r).toEqual({ estado: 'ok', valor: false });
  });

  it('devolve «prazo» quando a gravação não responde', async () => {
    vi.useFakeTimers();
    const pendente = new Promise<boolean>(() => {});
    const r = comPrazo(pendente, 50);
    vi.advanceTimersByTime(60);
    await expect(r).resolves.toEqual({ estado: 'prazo' });
  });

  it('avisa quando a gravação acaba depois do prazo', async () => {
    vi.useFakeTimers();
    let resolver: (v: boolean) => void = () => {};
    const pendente = new Promise<boolean>(res => { resolver = res; });
    const tarde = vi.fn();
    const r = comPrazo(pendente, 50, tarde);
    vi.advanceTimersByTime(60);
    await expect(r).resolves.toEqual({ estado: 'prazo' });
    expect(tarde).not.toHaveBeenCalled();
    resolver(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(tarde).toHaveBeenCalledWith(true);
  });

  it('deixa subir a falha que chega a tempo', async () => {
    await expect(comPrazo(Promise.reject(new Error('sem base')), 1000)).rejects.toThrow('sem base');
  });

  it('com prazo desligado, espera o desfecho', async () => {
    await expect(comPrazo(Promise.resolve('ok'), 0)).resolves.toEqual({ estado: 'ok', valor: 'ok' });
  });

  it('o prazo por omissão é 8 s', () => {
    expect(GRAVACAO_MAX_MS).toBe(8000);
  });
});
