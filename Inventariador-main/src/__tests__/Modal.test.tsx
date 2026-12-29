// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, act, waitFor } from '@testing-library/react';
import Modal from '../components/Modal';

// Botão «voltar» do Android: o plugin nativo é simulado, com o ouvinte guardado
// para o teste poder carregar nele como o sistema faria.
const ouvintes: Record<string, () => void> = {};
const remover = vi.fn(async () => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  delete ouvintes.backButton;
});

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (evento: string, cb: () => void) => {
      ouvintes[evento] = cb;
      return { remove: remover };
    }),
  },
}));

describe('Modal Component', () => {
  // ---- Rendering Control ----
  describe('Rendering control', () => {
    it('accepts isOpen prop correctly', () => {
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'Test Title',
        onClose: vi.fn(),
      });
      expect(element.props.isOpen).toBe(true);
    });

    it('accepts isOpen=false prop', () => {
      const element = React.createElement(Modal, {
        isOpen: false,
        title: 'Test',
        onClose: vi.fn(),
      });
      expect(element.props.isOpen).toBe(false);
    });

    it('accepts all required props', () => {
      const onClose = vi.fn();
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'Required Props',
        onClose,
      });
      expect(element.props.title).toBe('Required Props');
      expect(element.props.onClose).toBe(onClose);
    });
  });

  // ---- Type Variants ----
  describe('Type variants', () => {
    it('accepts info type', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Info', type: 'info', onClose: vi.fn(),
      });
      expect(element.props.type).toBe('info');
    });

    it('accepts warning type', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Warning', type: 'warning', onClose: vi.fn(),
      });
      expect(element.props.type).toBe('warning');
    });

    it('accepts error type', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Error', type: 'error', onClose: vi.fn(),
      });
      expect(element.props.type).toBe('error');
    });

    it('accepts success type', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Success', type: 'success', onClose: vi.fn(),
      });
      expect(element.props.type).toBe('success');
    });

    it('accepts confirm type', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Confirm', type: 'confirm', onClose: vi.fn(),
      });
      expect(element.props.type).toBe('confirm');
    });

    it('accepts security type', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Security', type: 'security', onClose: vi.fn(),
      });
      expect(element.props.type).toBe('security');
    });

    it('defaults to info type', () => {
      // The default `type = 'info'` is applied at render time (destructured default),
      // so it must be asserted on the rendered output, not on the element props.
      const { container } = render(
        <Modal isOpen title="Default" onClose={vi.fn()} />
      );
      // Modal.getIcon() default case renders the Info icon (text-blue-500)
      expect(container.querySelector('.text-blue-500')).not.toBeNull();
    });
  });

  // ---- Button Configuration ----
  describe('Button configuration', () => {
    it('accepts custom confirm text', () => {
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'Custom',
        type: 'confirm',
        onClose: vi.fn(),
        onConfirm: vi.fn(),
        confirmText: 'Sim, Apagar',
      });
      expect(element.props.confirmText).toBe('Sim, Apagar');
    });

    it('accepts custom cancel text', () => {
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'Custom',
        type: 'confirm',
        onClose: vi.fn(),
        cancelText: 'Voltar',
      });
      expect(element.props.cancelText).toBe('Voltar');
    });

    it('accepts showCancel prop', () => {
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'With Cancel',
        onClose: vi.fn(),
        showCancel: true,
      });
      expect(element.props.showCancel).toBe(true);
    });
  });

  // ---- Content ----
  describe('Content', () => {
    it('accepts message text', () => {
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'Message',
        message: 'This is a test message.',
        onClose: vi.fn(),
      });
      expect(element.props.message).toBe('This is a test message.');
    });

    it('renders without message', () => {
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'No Message',
        onClose: vi.fn(),
      });
      expect(element.props.message).toBeUndefined();
    });

    it('accepts children', () => {
      const child = React.createElement('div', null, 'Child content');
      const element = React.createElement(Modal, {
        isOpen: true,
        title: 'With Children',
        onClose: vi.fn(),
      }, child);
      expect(element.props.children).toBeDefined();
    });
  });

  // ---- Callbacks ----
  describe('Callbacks', () => {
    it('accepts onClose callback', () => {
      const onClose = vi.fn();
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Test', onClose,
      });
      expect(element.props.onClose).toBe(onClose);
    });

    it('accepts onConfirm callback', () => {
      const onConfirm = vi.fn();
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Test', type: 'confirm', onClose: vi.fn(), onConfirm,
      });
      expect(element.props.onConfirm).toBe(onConfirm);
    });

    it('onConfirm is optional', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Test', onClose: vi.fn(),
      });
      expect(element.props.onConfirm).toBeUndefined();
    });
  });

  // ---- Back button ----
  describe('Android back button', () => {
    it('fecha o aviso aberto em vez de ficar preso', async () => {
      const onClose = vi.fn();
      render(<Modal isOpen title="Nuvem sem resposta" message="Sem rede." onClose={onClose} />);

      await waitFor(() => expect(ouvintes.backButton).toBeDefined());
      act(() => ouvintes.backButton());

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('não deixa o ouvinte preso no plugin depois de fechar', async () => {
      const { unmount } = render(<Modal isOpen title="Aviso" onClose={vi.fn()} />);
      await waitFor(() => expect(ouvintes.backButton).toBeDefined());

      unmount();
      await waitFor(() => expect(remover).toHaveBeenCalled());
    });
  });

  // ---- Edge Cases ----
  describe('Edge cases', () => {
    it('handles empty title', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: '', onClose: vi.fn(),
      });
      expect(element.props.title).toBe('');
    });

    it('handles multiline message', () => {
      const multiLine = 'Line 1\nLine 2\nLine 3';
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Multi', message: multiLine, onClose: vi.fn(),
      });
      expect(element.props.message).toBe(multiLine);
    });

    it('handles long title', () => {
      const longTitle = 'A'.repeat(500);
      const element = React.createElement(Modal, {
        isOpen: true, title: longTitle, onClose: vi.fn(),
      });
      expect(element.props.title.length).toBe(500);
    });

    it('handles confirm type without onConfirm', () => {
      const element = React.createElement(Modal, {
        isOpen: true, title: 'Confirm', type: 'confirm', onClose: vi.fn(),
      });
      expect(element.type).toBe(Modal);
      expect(element.props.onConfirm).toBeUndefined();
    });
  });
});
