import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { logger } from '../utils/logger';

/**
 * Entrega do laudo do endereço em PNG.
 *
 * - **APK (Capacitor):** grava em `Documentos/GBR_KARDEK_DATA`, a mesma pasta
 *   que os backups e o pacote de segurança (`securityExportService`), de onde
 *   o ficheiro pode ser anexado ao relatório. `Filesystem.writeFile` recebe o
 *   base64 cru (sem o prefixo `data:image/png;base64,`).
 * - **Browser:** descarrega pelo `<a download>`, o mesmo padrão de
 *   `downloadSecurityExport`.
 *
 * O projecto não tem plugin de partilha instalado (`@capacitor/share`); a
 * gravação em Documentos é o caminho nativo que já existe.
 */

export const PASTA_DO_LAUDO = 'GBR_KARDEK_DATA';

export type DestinoDoLaudo = 'nativo' | 'web' | 'falhou';

/** `data:image/png;base64,AAA` → `AAA` (o que o Capacitor grava). */
export const base64DoDataUrl = (dataUrl: string): string =>
  dataUrl.replace(/^data:image\/[a-z+]+;base64,/i, '');

export const gravarLaudoPng = async (
  dataUrl: string,
  nomeDoFicheiro: string
): Promise<DestinoDoLaudo> => {
  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.writeFile({
        path: `${PASTA_DO_LAUDO}/${nomeDoFicheiro}`,
        data: base64DoDataUrl(dataUrl),
        directory: Directory.Documents,
        recursive: true
      });
      logger.info(`[Laudo] PNG gravado em Documentos/${PASTA_DO_LAUDO}/${nomeDoFicheiro}`);
      return 'nativo';
    } catch (error) {
      logger.error('[Laudo] Falha ao gravar o PNG no dispositivo:', error);
      return 'falhou';
    }
  }

  if (typeof document === 'undefined') return 'falhou';
  try {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = nomeDoFicheiro;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return 'web';
  } catch (error) {
    logger.warn('[Laudo] Download do PNG bloqueado pelo browser:', error);
    return 'falhou';
  }
};
