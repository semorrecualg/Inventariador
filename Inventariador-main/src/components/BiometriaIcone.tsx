import React from 'react';
import { Eye, Fingerprint, ScanFace } from 'lucide-react';
import type { BiometriaKind } from '../utils/biometriaTipo';

/**
 * Ícone do tipo de biometria.
 *
 * O mesmo desenho no cadastro e no desbloqueio: quem vê o rosto no cadastro
 * reconhece o rosto no ecrã de entrada. Sem tipo conhecido mantém-se a
 * impressão digital, que é o símbolo genérico já usado pelo app.
 */
export const BiometriaIcone: React.FC<{
  kind: BiometriaKind;
  size?: number;
  className?: string;
}> = ({ kind, size = 24, className }) => {
  if (kind === 'face') return <ScanFace size={size} className={className} />;
  if (kind === 'iris') return <Eye size={size} className={className} />;
  return <Fingerprint size={size} className={className} />;
};

export default BiometriaIcone;
