// @vitest-environment jsdom
// src/__tests__/scanFeedbackNativo.test.ts
//
// «VIBRAR» ficava mudo no APK: a `navigator.vibrate` da WebView existe mas
// descarta a chamada sem um toque de confiança do utilizador, e o operador
// aponta a câmara sem tocar no ecrã. O toque tem de ir pelo Haptics nativo — e
// um APK antigo, sem o plugin, não pode ficar mudo por isso.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true }
}));

vi.mock('@capacitor/haptics', () => ({
  Haptics: { vibrate: vi.fn(), impact: vi.fn() },
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM' }
}));

import { Haptics } from '@capacitor/haptics';
import { playScanFeedback } from '../utils/scanFeedback';
import { ScanFeedbackMode } from '../types';

const vibrate = vi.fn();

beforeEach(() => {
  vi.mocked(Haptics.vibrate).mockReset();
  vi.mocked(Haptics.vibrate).mockResolvedValue(undefined);
  vi.mocked(Haptics.impact).mockReset();
  vi.mocked(Haptics.impact).mockResolvedValue(undefined);
  vibrate.mockReset();
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
});

describe('scanFeedback — no APK o toque vai pelo Haptics nativo', () => {
  it('«lido» vibra 100 ms pelo Haptics, sem tocar na API da WebView', async () => {
    playScanFeedback(ScanFeedbackMode.VIBRATE);

    await vi.waitFor(() => expect(Haptics.vibrate).toHaveBeenCalledWith({ duration: 100 }));
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('um APK sem o plugin cai na Vibration API em vez de ficar mudo', async () => {
    vi.mocked(Haptics.vibrate).mockRejectedValue(new Error('not implemented'));
    vi.mocked(Haptics.impact).mockRejectedValue(new Error('not implemented'));

    playScanFeedback(ScanFeedbackMode.VIBRATE);

    await vi.waitFor(() => expect(vibrate).toHaveBeenCalledWith(100));
  });
});
