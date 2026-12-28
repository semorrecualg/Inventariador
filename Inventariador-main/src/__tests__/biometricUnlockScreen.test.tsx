// @vitest-environment jsdom
// ============================================================================
// biometricUnlockScreen.test.tsx — desbloqueio biométrico como primeira etapa.
//
// A tela abre com o último utilizador do aparelho e dispara o prompt SEM toque
// (sem teclado, sem botão). Recusa/cancelamento não prendem: «Tentar novamente»
// repete o prompt e «Usar senha» devolve o controlo ao formulário.
// ============================================================================
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { BiometricUnlock } from '../components/BiometricUnlock';

const renderUnlock = async (
  props: Partial<React.ComponentProps<typeof BiometricUnlock>> = {}
) => {
  const authenticate = vi.fn().mockResolvedValue(true);
  const onUnlocked = vi.fn();
  const onUsePassword = vi.fn();
  const onUseAnotherAccount = vi.fn();

  await act(async () => {
    render(
      <BiometricUnlock
        username="auditor"
        authenticate={authenticate}
        onUnlocked={onUnlocked}
        onUsePassword={onUsePassword}
        onUseAnotherAccount={onUseAnotherAccount}
        {...props}
      />
    );
  });

  return { authenticate, onUnlocked, onUsePassword, onUseAnotherAccount };
};

describe('BiometricUnlock — primeira etapa no mobile', () => {
  afterEach(() => {
    cleanup();
  });

  it('abre com o último utilizador e dispara o prompt automaticamente', async () => {
    const { authenticate, onUnlocked } = await renderUnlock();

    expect(screen.getByTestId('biometric-unlock-user').textContent).toBe('auditor');
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(authenticate).toHaveBeenCalledWith('auditor');
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  it('recusa não prende: avisa, permite repetir e oferece a senha', async () => {
    const authenticate = vi.fn().mockResolvedValue(false);
    const { onUnlocked, onUsePassword } = await renderUnlock({ authenticate });

    await waitFor(() =>
      expect(screen.getByTestId('biometric-unlock-status').textContent).toMatch(/não confirmada/i)
    );
    // Uma única tentativa automática — nada de prompts em loop.
    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(onUnlocked).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('biometric-unlock-password'));
    expect(onUsePassword).toHaveBeenCalledTimes(1);

    authenticate.mockResolvedValue(true);
    fireEvent.click(screen.getByTestId('biometric-unlock-retry'));
    await waitFor(() => expect(authenticate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  it('a senha está sempre disponível, mesmo antes de qualquer falha', async () => {
    const { onUsePassword } = await renderUnlock({
      authenticate: vi.fn(() => new Promise<boolean>(() => {}))
    });

    fireEvent.click(screen.getByTestId('biometric-unlock-password'));
    expect(onUsePassword).toHaveBeenCalledTimes(1);
  });

  it('oferece «Entrar com outra conta» sem passar pela senha do anterior', async () => {
    const { onUseAnotherAccount, onUsePassword, authenticate } = await renderUnlock();

    fireEvent.click(screen.getByTestId('biometric-unlock-other-account'));
    expect(onUseAnotherAccount).toHaveBeenCalledTimes(1);
    // Caminho distinto do «Usar senha»: não pré-preenche o utilizador anterior.
    expect(onUsePassword).not.toHaveBeenCalled();
    // Sem novo prompt biométrico: quem entra é outra pessoa.
    expect(authenticate).toHaveBeenCalledTimes(1);
  });

  it('mostra o rosto e pede o olhar quando o aparelho usa o rosto', async () => {
    // Prompt ainda aberto: é durante o pedido que o gesto é mostrado.
    await renderUnlock({
      biometryType: 'faceId',
      authenticate: vi.fn(() => new Promise<boolean>(() => {}))
    });

    expect(screen.getByTestId('biometric-unlock-type').textContent).toMatch(/Rosto/);
    expect(screen.getByTestId('biometric-unlock-type').textContent).toMatch(
      /Reconhecimento facial/
    );
    expect(screen.getByText(/Olhe para o ecrã/i)).toBeTruthy();
  });

  it('mostra a digital e pede o toque quando o aparelho usa a digital', async () => {
    await renderUnlock({
      biometryType: 'fingerprintAuthentication',
      authenticate: vi.fn(() => new Promise<boolean>(() => {}))
    });

    expect(screen.getByTestId('biometric-unlock-type').textContent).toMatch(/Digital/);
    expect(screen.getByText(/Toque no sensor/i)).toBeTruthy();
  });

  it('sem tipo conhecido usa o texto genérico', async () => {
    await renderUnlock({ authenticate: vi.fn(() => new Promise<boolean>(() => {})) });

    expect(screen.getByTestId('biometric-unlock-type').textContent).toMatch(/Biometria/);
    expect(screen.getByText(/Confirme no aparelho/i)).toBeTruthy();
  });

  it('falha do plugin cai na recusa em vez de rebentar a tela', async () => {
    const authenticate = vi.fn().mockRejectedValue(new Error('plugin indisponível'));
    const { onUnlocked } = await renderUnlock({ authenticate });

    await waitFor(() =>
      expect(screen.getByTestId('biometric-unlock-status').textContent).toMatch(/não confirmada/i)
    );
    expect(onUnlocked).not.toHaveBeenCalled();
  });
});
