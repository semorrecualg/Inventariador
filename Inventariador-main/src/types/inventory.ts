// src/types/inventory.ts
import type { MarcaDeConferencia } from '../utils/conferencia';

export interface CargaExpertRow {
  tenantid: string;         // Índice 0 (Tranca Invisível de Segurança)
  filial: string;           // Índice 1 (Unidade Física Real - Antiga unit_key)
  status: string;           // Índice 2
  etiqueta: string;         // Índice 3
  qt: number;               // Índice 4
  descricaodoativo: string; // Índice 5
  serial: string;           // Índice 6
  dataaqusic: string;       // Índice 7
  cnpj: string;             // Índice 8
  nomefornecedor: string;   // Índice 9
  notafiscal: string;       // Índice 10
  endereco: string;         // Índice 11
  registro: string;         // Índice 12
  subreg: string;           // Índice 13
  databaixa: string;        // Índice 14
  contacontabil: string;    // Índice 15
  primarykey: string;       // Índice 16 (Chave Primária Alfanumérica Absoluta)
  centrodecusto: string;    // Índice 17
  vlraquisic: number;       // Índice 18
  sn1_recno: number | null; // Índice 19
  sn3_recno: number | null; // Índice 20
}

export interface Asset {
  // Identificador opcional do registro e controle nativo (SQLite / Memory)
  id?: string | number;

  // Os 21 campos fiscais e operacionais unificados (Índices da planilha de Carga Expert)
  tenantid: string;         // Índice 0
  filial: string;           // Índice 1
  status: string;           // Índice 2
  etiqueta: string;         // Índice 3
  qt: number;               // Índice 4
  descricaodoativo: string; // Índice 5
  serial: string;           // Índice 6
  dataaqusic: string;       // Índice 7
  cnpj: string;             // Índice 8
  nomefornecedor: string;   // Índice 9
  notafiscal: string;       // Índice 10
  endereco: string;         // Índice 11
  registro: string;         // Índice 12
  subreg: string;           // Índice 13
  databaixa: string;        // Índice 14
  contacontabil: string;    // Índice 15
  primarykey: string;       // Índice 16
  centrodecusto: string;    // Índice 17
  vlraquisic: number;       // Índice 18
  sn1_recno: number | null; // Índice 19
  sn3_recno: number | null; // Índice 20

  // Controle de Auditoria SRE e Sincronização Local-First (Underline / Metadados)
  // Grafias aceitas pela regra: `true`/`false`, `1`/`0` e o texto legado.
  _conferido?: MarcaDeConferencia;
  _photoUrl?: string;
  // @deprecated Legado (somente leitura): a coluna canônica é 'filial' (Índice 1).
  _unitid?: string;
  _is_deleted?: boolean | number;
  _is_synced?: boolean | number;
  _version?: number;
  _auditor?: string;
  _dataLeitura?: string;
  // Carimbo da última recusa da nuvem (ver `utils/syncFalha`). Apagado quando o
  // envio é aceite — é isso que apaga o aviso vermelho do cartão.
  _syncFailAt?: string;
  _syncFailReason?: string;
  _isNew?: boolean;
  _is_divergent_baixa?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  _history?: any[];
  gps_lat?: number | null;
  gps_lng?: number | null;

  _localMaster?: string;
  _origemTransacao?: string;
  /**
   * Tela que CONFERIU o item (200 = inventário, 400 = etiquetar, 600 =
   * conciliação, 800 = impairment). Carimbada na passagem para conferido e
   * preservada nas edições seguintes — é a origem do inventariado
   * (`utils/origemConferencia.ts`).
   */
  _origemConferencia?: string;
  /**
   * VÍNCULO DE OUTRA FILIAL (ver `utils/assetVinculoOutraFilial`): o bem foi
   * localizado noutra filial e copiado para a filial de contrato. Os três
   * campos existem nas duas pontas do vínculo — na origem (este registo, com
   * o código que a cópia recebeu) e no destino (a cópia, com a origem).
   * Na nuvem viajam em `filial_contrato_inventariado` e
   * `codigo_atribuido_destino`; `_inventariadoEmOutraFilial` é derivado da
   * presença da filial de contrato no pull.
   */
  _inventariadoEmOutraFilial?: boolean;
  _filialContratoInventariado?: string;
  _codigoAtribuidoDestino?: string;
  _dataInventarioOutraFilial?: string;
  // Proveniência do ponto do Mapa de Calor (docs/GPS_ANCORA_E_MAPA_DE_CALOR.md).
  // `synthetic` é coordenada de contingência (âncora/admin/sandbox) e NUNCA
  // entra no mapa; `_gps_accuracy` acima de `GPS_ACCURACY.DISCARD` (150 m) é
  // ruído de rede e também não entra. Sem `_gps_source` (registo legado) o
  // ponto pode entrar se for válido e sem precisão declarada.
  latitude?: number | null;
  longitude?: number | null;
  _gps_accuracy?: number | null;
  _gps_source?: 'sensor' | 'synthetic' | string | null;
  _gps_at?: string | null;
  _altitude_metros?: number | null;
  _id_andar?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  _valoresOriginais?: Record<string, any>;
  
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

export interface InventoryAsset {
  tenantid: string;       // Index 0
  filial: string;         // Index 1
  status: string;         // Index 2
  etiqueta: string;       // Index 3
  qt: number;             // Index 4
  descricaodoativo: string;// Index 5
  serial: string;         // Index 6
  dataaqusic: string;     // Index 7
  cnpj: string;           // Index 8
  nomefornecedor: string; // Index 9
  notafiscal: string;     // Index 10
  endereco: string;       // Index 11
  registro: string;       // Index 12
  subreg: string;         // Index 13
  databaixa: string;      // Index 14
  contacontabil: string;  // Index 15
  primarykey: string;     // Index 16
  centrodecusto: string;  // Index 17
  vlraquisic: number;     // Index 18
  sn1_recno: number;      // Index 19
  sn3_recno: number;      // Index 20
}

