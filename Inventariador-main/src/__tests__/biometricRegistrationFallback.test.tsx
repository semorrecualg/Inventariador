// @vitest-environment jsdom
// ============================================================================
// biometricRegistrationFallback.test.tsx — Fase 2 do acesso padronizado.
//
// A tela de biometria deixou de ser opcional:
//   • `mode="required"` (aparelho capaz) NÃO tem "Pular" — só o cadastro;
//   • `mode="fallback"` (WebView/hardware sem sensor) explica o motivo e exige
//     uma confirmação explícita ("Continuar sem biometria neste aparelho");
//   • se o suporte cair depois da decisão, a tela degrada para o fallback em
//     vez de prender o utilizador (nunca um beco sem saída).
// ============================================================================
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import BiometricRegistration from '../components/BiometricRegistration';

const mocks = vi.hoisted(() => ({
  isBiometricSupported: vi.fn(),
  registerBiometric: vi.fn(),
  checkNativeBiometry: vi.fn(),
}));

vi.mock('../services/biometricService', () => ({
  isBiometricSupported: mocks.isBiometricSupported,
  registerBiometric: mocks.registerBiometric,
  checkNativeBiometry: mocks.checkNativeBiometry,
}));

const renderScreen = async (
  props: Partial<React.ComponentProps<typeof BiometricRegistration>> = {}
) => {
  const onComplete = vi.fn();
  const onSkip = vi.fn();
  // O `isBiometricSupported().then(setSupported)` do mount resolve dentro do
  // act para a suíte não ficar com avisos de atualização fora de act.
  await act(async () => {
    render(
      <BiometricRegistration
        username="auditor"
        mode="required"
        onComplete={onComplete}
        onSkip={onSkip}
        {...props}
      />
    );
  });
  return { onComplete, onSkip };
};

describe('BiometricRegistration — Fase 2', () => {
  beforeEach(() => {
    mocks.isBiometricSupported.mockReset();
    mocks.registerBiometric.mockReset();
    // Por omissão o aparelho verifica a digital: a tela mostra o tipo real.
    mocks.checkNativeBiometry.mockReset();
    mocks.checkNativeBiometry.mockResolvedValue({
      status: 'available',
      biometryType: 'fingerprintAuthentication',
      platform: 'android',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('no modo obrigatório oferece o cadastro e não deixa pular', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    const { onSkip } = await renderScreen({ mode: 'required' });

    await waitFor(() => expect(screen.getByText('Cadastrar Biometria')).toBeTruthy());
    expect(screen.queryByText('Pular por enquanto')).toBeNull();
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('no fallback explica o motivo e exige confirmação explícita', async () => {
    mocks.isBiometricSupported.mockResolvedValue(false);
    const { onSkip, onComplete } = await renderScreen({
      mode: 'fallback',
      reason: 'webview-without-webauthn',
    });

    await waitFor(() =>
      expect(screen.getByText(/WebView/)).toBeTruthy()
    );
    expect(screen.queryByText('Cadastrar Biometria')).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: /Continuar sem biometria neste aparelho/i })
    );

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledWith('webview-without-webauthn');
    expect(onComplete).not.toHaveBeenCalled();
    expect(mocks.registerBiometric).not.toHaveBeenCalled();
  });

  it('degrada para o fallback quando o suporte desaparece depois da decisão', async () => {
    mocks.isBiometricSupported.mockResolvedValue(false);
    // A política já tinha decidido `credential-required` (aparelho "capaz"):
    // ao degradar, a tela NÃO pode repetir esse motivo — é falta de hardware.
    const { onSkip } = await renderScreen({ mode: 'required', reason: 'credential-required' });

    const continuar = await waitFor(() =>
      screen.getByRole('button', { name: /Continuar sem biometria neste aparelho/i })
    );
    expect(screen.getByText(/não tem autenticador biométrico disponível/)).toBeTruthy();
    expect(screen.queryByText(/Cadastro obrigatório neste aparelho/)).toBeNull();

    fireEvent.click(continuar);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledWith('device-without-authenticator');
  });

  it('no modo obrigatório, a falha do cadastro não prende: há nova tentativa e saída auditada', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    mocks.registerBiometric.mockResolvedValue(false);
    const { onSkip, onComplete } = await renderScreen({ mode: 'required' });

    await waitFor(() => expect(screen.getByText('Cadastrar Biometria')).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByText('Cadastrar Biometria'));
    });

    // A falha mostra a mensagem e as DUAS saídas: repetir ou dispensar.
    await waitFor(() => expect(screen.getByText(/Não foi possível completar o registro biométrico/)).toBeTruthy());
    expect(screen.getByRole('button', { name: /Tentar novamente/i })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Continuar sem biometria neste aparelho/i })
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/i }));
    });
    await waitFor(() => expect(mocks.registerBiometric).toHaveBeenCalledTimes(2));
    // A segunda falha também deixa as duas saídas disponíveis.
    await waitFor(() => expect(screen.getByRole('button', { name: /Tentar novamente/i })).toBeTruthy());

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: /Continuar sem biometria neste aparelho/i })
      );
    });
    expect(onSkip).toHaveBeenCalledWith('registration-failed');
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('mostra o rosto quando o aparelho usa o rosto e não pede inscrição', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    mocks.checkNativeBiometry.mockResolvedValue({
      status: 'available',
      biometryType: 'faceId',
      platform: 'ios',
    });
    await renderScreen({ mode: 'required' });

    const badge = await waitFor(() => screen.getByTestId('biometric-type'));
    expect(badge.textContent).toMatch(/Rosto/);
    expect(badge.textContent).toMatch(/Reconhecimento facial/);
    expect(screen.queryByTestId('biometric-enroll-help')).toBeNull();
    expect(screen.getByText(/já usa o rosto/i)).toBeTruthy();
  });

  it('com digital mostra o tipo e ensina os passos para inscrever o rosto', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    await renderScreen({ mode: 'required' });

    const badge = await waitFor(() => screen.getByTestId('biometric-type'));
    expect(badge.textContent).toMatch(/Digital/);

    const abrir = screen.getByTestId('biometric-enroll-help');
    fireEvent.click(abrir);

    const passos = screen.getByTestId('biometric-enroll-steps');
    expect(passos.textContent).toMatch(/Definições/);
    expect(passos.textContent).toMatch(/Rosto/);
    expect(screen.getByTestId('biometric-enroll-recheck')).toBeTruthy();
  });

  it('verificar de novo reconhece o rosto recém-inscrito', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    await renderScreen({ mode: 'required' });

    fireEvent.click(await waitFor(() => screen.getByTestId('biometric-enroll-help')));

    // O utilizador inscreveu o rosto nas definições e voltou ao app.
    mocks.checkNativeBiometry.mockResolvedValue({
      status: 'available',
      biometryType: 'faceAuthentication',
      platform: 'android',
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('biometric-enroll-recheck'));
    });

    await waitFor(() =>
      expect(screen.getByTestId('biometric-enroll-note').textContent).toMatch(
        /Rosto detetado/i
      )
    );
  });

  it('verificar sem rosto mantém o aviso em vez de fingir sucesso', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    await renderScreen({ mode: 'required' });

    fireEvent.click(await waitFor(() => screen.getByTestId('biometric-enroll-help')));
    await act(async () => {
      fireEvent.click(screen.getByTestId('biometric-enroll-recheck'));
    });

    await waitFor(() =>
      expect(screen.getByTestId('biometric-enroll-note').textContent).toMatch(
        /ainda não aparece/i
      )
    );
  });

  it('o cadastro concluído avisa o App (que libera o gate e audita)', async () => {
    mocks.isBiometricSupported.mockResolvedValue(true);
    mocks.registerBiometric.mockResolvedValue(true);
    const { onComplete } = await renderScreen({ mode: 'required' });

    await waitFor(() => expect(screen.getByText('Cadastrar Biometria')).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByText('Cadastrar Biometria'));
    });

    // O sucesso mostra a confirmação e só depois (2s) liberta o gate.
    await waitFor(() => expect(screen.getByText('REGISTRO CONCLUÍDO!')).toBeTruthy());
    expect(mocks.registerBiometric).toHaveBeenCalledWith('auditor');
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), { timeout: 4000 });
  });
});
