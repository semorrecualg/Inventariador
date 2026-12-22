import React, { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection } from 'geojson';
import {
  Check,
  Crosshair,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  RotateCcw,
  Satellite,
  Target,
  Undo2,
  X
} from 'lucide-react';
import { getCurrentLocation } from '../utils/gpsUtils';
import { apagarCalibracao, guardarCalibracao } from '../utils/calibracaoGps';
import { assinarGpsSatelite, gpsSateliteDisponivel } from '../utils/gpsSatelite';
import { logger } from '../utils/logger';
import {
  LADO_MINIMO_DO_CONTORNO_M,
  LEITURAS_POR_CANTO,
  MINIMO_DE_CANTOS,
  TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS,
  ROTULO_DA_PRECISAO_DO_CANTO,
  aplicarDesvio,
  cantoMediano,
  ladoCurtoDoContorno,
  ladosDoContornoM,
  medirCantoComLimite,
  rotuloDoLado,
  operadorEmMovimento,
  cantosComPrecisaoAcimaDeMetadeDoMenorLado,
  cantosUtilizaveis,
  consolidarLeituras,
  contornoDeCantos,
  desvioAteReferencia,
  desvioDeReferenciaAceitavel,
  estabilidadeDoPino,
  distanciaEntrePontosM,
  juntarLeitura,
  leituraDentroDaNuvem,
  nivelDaPrecisaoDoCanto,
  precisaoDaJanela,
  precisaoDoNivelMarcavel,
  rotuloDoCanto,
  type CantoMarcado,
  type ContornoDoEndereco,
  type DesvioDoPontoDeReferencia,
  type LeituraDoSensor,
  type NivelDePrecisaoDoCanto
} from '../utils/contornoDoEndereco';

interface ContornoDoEnderecoModalProps {
  aberto: boolean;
  /** Filial/unidade do inventário — separa os contornos de duas unidades. */
  unidade: string;
  /** Endereço que vai ser mapeado. */
  endereco: string;
  /** Contorno já gravado, quando o operador volta a mapear. */
  contornoExistente?: ContornoDoEndereco | null;
  /** Correção de um contorno existente: grava e fica na lista de endereços. */
  corrigir?: boolean;
  onFechar: () => void;
  /** Recebe o contorno fechado para gravar e seguir para o inventário. */
  onGravar: (contorno: ContornoDoEndereco) => void | Promise<void>;
}

type BaseDoMapa = 'satelite' | 'ruas';

/** Leitura do sensor já aceite para desenhar o pino ao vivo. */
interface LeituraAoVivo {
  lat: number;
  lng: number;
  accuracy: number;
  em: number;
}

/** Mapa de ruas, sem token: o mesmo estilo público do cartão de calor. */
const ESTILO_RUAS = 'https://tiles.openfreemap.org/styles/positron';

/** Imagens reais da superfície (Esri World Imagery) — o auditor vê o telhado. */
const ESTILO_SATELITE: StyleSpecification = {
  version: 8,
  sources: {
    'esri-imagery': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Esri, Maxar, Earthstar Geographics'
    }
  },
  layers: [{ id: 'esri-imagery', type: 'raster', source: 'esri-imagery' }]
};

/** Centro inicial: Goiânia, onde a operação da GBR KARDEK corre. */
const CENTRO_INICIAL: [number, number] = [-49.2602, -16.6798];

const FONTE_DESENHO = 'contorno-desenho-source';
const FONTE_PRECISAO = 'contorno-precisao-source';
const FONTE_GUIA = 'contorno-guia-source';

const CHAVE_BASE_DO_MAPA = 'gbr_contorno_basemapa_v1';

/** Ritmo da leitura fresca que alimenta o pino ao vivo (ms). */
const RITMO_DA_LEITURA_MS = 1200;

/** Precisão acima da qual o pino não é uma leitura utilizável de canto (m). */
const PRECISAO_MAXIMA_AO_VIVO_M = 150;

/**
 * Leituras seguidas fora da nuvem que trocam a nuvem inteira.
 *
 * Uma leitura isolada 15 m fora do ponto médio é um fix de rede/Wi-Fi e não
 * entra. Mas se todas as leituras seguintes ficam fora, é a nuvem que estava
 * errada (o primeiro fix era mau): a janela recomeça em vez de travar o pino
 * no ponto errado durante todo o mapeamento.
 */
const LEITURAS_FORA_DA_NUVEM_PARA_TROCAR = 3;

export const lerBaseDoMapa = (): BaseDoMapa => {
  if (typeof window === 'undefined' || !window.localStorage) return 'satelite';
  try {
    return window.localStorage.getItem(CHAVE_BASE_DO_MAPA) === 'ruas' ? 'ruas' : 'satelite';
  } catch {
    return 'satelite';
  }
};

const gravarBaseDoMapa = (base: BaseDoMapa): void => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CHAVE_BASE_DO_MAPA, base);
  } catch {
    /* sem armazenamento a escolha vale só nesta sessão */
  }
};

const estiloDaBase = (base: BaseDoMapa): StyleSpecification | string =>
  base === 'satelite' ? ESTILO_SATELITE : ESTILO_RUAS;

const BASES_DO_MAPA: Array<{ base: BaseDoMapa; rotulo: string; aria: string; Icone: typeof Satellite }> = [
  { base: 'satelite', rotulo: 'Satélite', aria: 'Mapa de satélite', Icone: Satellite },
  { base: 'ruas', rotulo: 'Ruas', aria: 'Mapa de ruas', Icone: MapIcon }
];

/** Leitura fresca do sensor já validada para o contorno, ou `null`. */
const leituraDoLocal = (
  local: { lat?: number; lng?: number; accuracy?: number } | null | undefined
): LeituraDoSensor | null => {
  if (!local) return null;
  const lat = Number(local.lat);
  const lng = Number(local.lng);
  const accuracy = Number(local.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  if (!Number.isFinite(accuracy) || accuracy <= 0) return null;
  if (accuracy > PRECISAO_MAXIMA_AO_VIVO_M) return null;
  return { lat, lng, accuracy, em: Date.now() };
};

/** Vibração curta no aparelho: confirma o canto sem obrigar a olhar para o ecrã. */
const vibrar = (): void => {
  try {
    navigator.vibrate?.(40);
  } catch {
    /* aparelho sem vibração */
  }
};

/** Fonte GeoJSON criada uma vez e atualizada depois de cada troca de base. */
const definirFonte = (
  mapa: maplibregl.Map,
  id: string,
  dados: FeatureCollection | Feature
): void => {
  const fonte = mapa.getSource(id) as maplibregl.GeoJSONSource | undefined;
  const data = dados as unknown as maplibregl.GeoJSONSourceSpecification['data'];
  if (fonte) fonte.setData(data);
  else mapa.addSource(id, { type: 'geojson', data });
};

const escreverFonte = (
  mapa: maplibregl.Map,
  id: string,
  camadas: maplibregl.LayerSpecification[]
): void => {
  for (const camada of camadas) {
    if (!mapa.getLayer(camada.id)) mapa.addLayer(camada);
  }
};

/**
 * ROTEIRO DE LEITURA
 * ============================================================================
 * Mostra a ordem e a direção: começa na porta (1), segue para a direita (2),
 * sobe para o fundo (3) e volta pela esquerda (4). As setas mostram o caminho
 * e o número azul mostra o canto que falta marcar.
 */
const RoteiroDeLeitura: React.FC<{ marcados: number }> = ({ marcados }) => {
  // Uma linha só: gasta 26 px de altura e deixa o mapa livre.
  const cantos = [
    { n: 1, x: 10 },
    { n: 2, x: 38 },
    { n: 3, x: 66 },
    { n: 4, x: 94 }
  ];
  return (
    <svg
      viewBox="0 0 104 26"
      className="w-[76px] h-[19px] shrink-0"
      role="img"
      aria-label="Roteiro de leitura: canto 1 porta, canto 2 parede da direita, canto 3 fundo à direita, canto 4 fundo à esquerda"
    >
      <defs>
        <marker
          id="seta-do-roteiro"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="4"
          markerHeight="4"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748B" />
        </marker>
      </defs>
      {/* Setas no sentido do roteiro: 1 → 2 → 3 → 4. */}
      <line x1="20" y1="13" x2="28" y2="13" stroke="#64748B" strokeWidth="1.5" markerEnd="url(#seta-do-roteiro)" />
      <line x1="48" y1="13" x2="56" y2="13" stroke="#64748B" strokeWidth="1.5" markerEnd="url(#seta-do-roteiro)" />
      <line x1="76" y1="13" x2="84" y2="13" stroke="#64748B" strokeWidth="1.5" markerEnd="url(#seta-do-roteiro)" />
      {cantos.map((canto) => {
        const feito = canto.n <= marcados;
        const proximo = canto.n === marcados + 1;
        const preenchimento = feito ? '#10B981' : proximo ? '#2563EB' : '#F1F5F9';
        const corDoTexto = feito || proximo ? '#FFFFFF' : '#334155';
        const corDaBorda = feito ? '#059669' : proximo ? '#1D4ED8' : '#94A3B8';
        return (
          <g key={canto.n}>
            <circle
              cx={canto.x}
              cy="13"
              r="9"
              fill={preenchimento}
              stroke={corDaBorda}
              strokeWidth="1.5"
            />
            <text
              x={canto.x}
              y="13"
              dy="0.35em"
              textAnchor="middle"
              fontSize="10"
              fontWeight="800"
              fill={corDoTexto}
            >
              {canto.n}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

/** Cores do rótulo de precisão no rodapé. */
const COR_DA_PRECISAO: Record<NivelDePrecisaoDoCanto, string> = {
  sem_sinal: 'text-ink-muted',
  excelente: 'text-emerald-600',
  boa: 'text-emerald-600',
  aceitavel: 'text-amber-600',
  fraca: 'text-red-600'
};

/**
 * MARCAR OS CANTOS DO ENDEREÇO — UM SÓ MODO
 * ============================================================================
 * O GPS dentro da sala não desenha paredes, e quatro leituras de ±10 m dentro
 * de um galpão de 50 m² não formam um quadrado. O ecrã agora trabalha com UM
 * pino ao vivo:
 *
 *   1. o pino segue a leitura fresca do sensor e mostra o círculo do erro, a
 *      precisão em metros (excelente ≤ 5 m, boa ≤ 10 m, aceitável ≤ 25 m) e há
 *      quanto tempo está parado, com a melhor precisão já lida;
 *   2. o auditor vai até ao canto, espera o pino estabilizar e toca em
 *      «Marcar canto N»: o GPS marca e o operador confirma. Não há passo
 *      obrigatório de tocar no mapa — dentro da área coberta o operador não se
 *      reconhece no satélite, e esse toque era adivinhação;
 *   3. o canto fica gravado, o aparelho vibra e o roteiro avança para o canto
 *      seguinte, com o pino a seguir o operador;
 *   4. para acertar numa parede, arrasta o pino (ou o canto já marcado) ou toca
 *      no mapa; esse canto passa a ser um ponto de mapa, sem precisão de sensor;
 *   5. «Voltar ao GPS» repõe o pino na leitura do sensor.
 *
 * Não abre um segundo `watchPosition`: a leitura fresca usa a porta única do
 * GPS (`getCurrentLocation(true, { permitirMemoria: false })`).
 */
const ContornoDoEnderecoModal: React.FC<ContornoDoEnderecoModalProps> = ({
  aberto,
  unidade,
  endereco,
  contornoExistente = null,
  corrigir = false,
  onFechar,
  onGravar
}) => {
  const caixaDoMapa = useRef<HTMLDivElement | null>(null);
  const observadorRef = useRef<ResizeObserver | null>(null);
  const mapaRef = useRef<maplibregl.Map | null>(null);
  const marcadoresRef = useRef<maplibregl.Marker[]>([]);
  const rascunhoRef = useRef<maplibregl.Marker | null>(null);
  const vivoRef = useRef<maplibregl.Marker | null>(null);
  const qtdCantosRef = useRef(0);
  const centroDoContornoRef = useRef<{ lat: number; lng: number } | null>(null);
  const colocarNoMapaRef = useRef<(lat: number, lng: number) => void>(() => undefined);

  const [mapaPronto, setMapaPronto] = useState(false);
  const [versaoDoEstilo, setVersaoDoEstilo] = useState(0);
  const [baseMapa, setBaseMapa] = useState<BaseDoMapa>(lerBaseDoMapa);
  const baseAtualRef = useRef<BaseDoMapa>(baseMapa);
  // Abre já com os cantos gravados, sem um instante de ecrã vazio.
  const [cantos, setCantos] = useState<CantoMarcado[]>(() => contornoExistente?.cantos ?? []);
  const [rascunho, setRascunho] = useState<CantoMarcado | null>(null);
  const [aoVivo, setAoVivo] = useState<LeituraAoVivo | null>(null);
  const [seguirGps, setSeguirGps] = useState(true);
  const [aProcurar, setAProcurar] = useState(false);
  /** Medição em curso do canto: índice da leitura (0 a `LEITURAS_POR_CANTO`). */
  const [medindoCanto, setMedindoCanto] = useState<number | null>(null);
  const aMedirRef = useRef(false);
  /** O operador cancelou a medição em curso. */
  const cancelarMedicaoRef = useRef(false);
  /** Há uma leitura ao vivo em curso (impede duas leituras ao mesmo tempo). */
  const aLerRef = useRef(false);
  /** Há uma leitura da medição em curso. */
  const aLerMedicaoRef = useRef(false);
  /** Acorda o pino ao vivo já, em vez de esperar o próximo ciclo. */
  const acordarPinoRef = useRef<(() => void) | null>(null);
  /** Desvio medido com pontos de referência no mapa (m). */
  const [desvio, setDesvio] = useState<DesvioDoPontoDeReferencia | null>(null);
  /** Relógio de 1 s: o rodapé diz há quanto tempo o pino está parado. */
  const [agoraMs, setAgoraMs] = useState(() => Date.now());
  /** O próximo toque no mapa marca o canto visível da imagem (referência). */
  const [aMarcarReferencia, setAMarcarReferencia] = useState(false);
  const leiturasRef = useRef<LeituraDoSensor[]>([]);
  const rejeitadasRef = useRef(0);
  const aoVivoRef = useRef<LeituraAoVivo | null>(null);
  const aMarcarReferenciaRef = useRef(false);
  const marcarReferenciaRef = useRef<(lat: number, lng: number) => void>(() => undefined);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // Cada abertura recomeça do contorno gravado (ou vazio).
  useEffect(() => {
    if (!aberto) return;
    setCantos(contornoExistente?.cantos ?? []);
    setRascunho(null);
    setSeguirGps(true);
    setAoVivo(null);
    leiturasRef.current = [];
    rejeitadasRef.current = 0;
    // O desvio é do lugar: abrir outro endereço recomeça sem correção.
    setDesvio(null);
    // O ecrã abre no pino ao vivo e no botão «Marcar canto 1»: o GPS marca, o
    // operador confirma. A correção do desvio é opcional (botão «Corrigir desvio
    // do GPS») e usa um canto que se vê na imagem, não «o ponto onde estou».
    setAMarcarReferencia(false);
    setMedindoCanto(null);
    aMedirRef.current = false;
    cancelarMedicaoRef.current = false;
    aLerRef.current = false;
    aLerMedicaoRef.current = false;
    setErro(null);
    setAviso(null);
  }, [aberto, endereco, contornoExistente]);

  // O rodapé mostra o tempo parado: sem este relógio o número só mudava quando
  // chegasse uma leitura nova.
  useEffect(() => {
    if (!aberto) return;
    const timer = setInterval(() => setAgoraMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [aberto]);

  useEffect(() => {
    qtdCantosRef.current = cantos.length;
  }, [cantos]);

  useEffect(() => {
    aoVivoRef.current = aoVivo;
  }, [aoVivo]);

  useEffect(() => {
    aMarcarReferenciaRef.current = aMarcarReferencia;
  }, [aMarcarReferencia]);

  // Abrir um contorno já gravado tem de pôr a vista sobre ele: o auditor vai
  // corrigir cantos, não começar do zero no meio da cidade.
  useEffect(() => {
    const lista = contornoExistente?.cantos ?? [];
    centroDoContornoRef.current = lista.length
      ? {
          lat: lista.reduce((soma, canto) => soma + canto.lat, 0) / lista.length,
          lng: lista.reduce((soma, canto) => soma + canto.lng, 0) / lista.length
        }
      : null;
  }, [contornoExistente, aberto]);

  /**
   * PINO AO VIVO — leitura fresca, sem memória e sem segundo watch.
   * O laço para quando o ecrã fecha. Uma leitura falhada não apaga a última:
   * o pino fica onde estava até chegar uma nova.
   */
  useEffect(() => {
    if (!aberto) return;
    let cancelado = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timerDoAcordar: ReturnType<typeof setTimeout> | null = null;

    // Um só ciclo de cada vez: agendar de novo substitui o ciclo pendente.
    const agendar = () => {
      if (cancelado) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void ler(), RITMO_DA_LEITURA_MS);
    };

    /**
     * Voltar a ler agora, sem esperar o ciclo. Se a medição tiver uma leitura
     * em curso, espera que ela acabe: nunca há duas leituras ao mesmo tempo.
     * Com a corrente de satélite não há ciclo a acordar: o próximo fix chega
     * sozinho e é ele que move o pino.
     */
    let aSeguirSatelite = false;
    const acordar = () => {
      if (cancelado || aSeguirSatelite) return;
      if (aMedirRef.current || aLerRef.current || aLerMedicaoRef.current) {
        if (timerDoAcordar) clearTimeout(timerDoAcordar);
        timerDoAcordar = setTimeout(acordar, 200);
        return;
      }
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      void ler();
    };
    acordarPinoRef.current = acordar;

    /**
     * Aplica uma leitura do sensor ao pino ao vivo. É a MESMA conta para o
     * satélite e para o plugin: nuvem, poda, média ponderada e erro declarado.
     */
    const aplicarLeitura = (leitura: LeituraDoSensor) => {
      const nuvem = consolidarLeituras(leiturasRef.current);
      let aceita = true;
      if (operadorEmMovimento(leiturasRef.current, leitura)) {
        // A andar até ao canto o deslocamento é real: a poda recusava estas
        // leituras e congelava o pino atrás do operador. A nuvem recomeça no
        // ponto novo em vez de recusar a leitura.
        leiturasRef.current = [];
        rejeitadasRef.current = 0;
      } else if (!leituraDentroDaNuvem(nuvem, leitura)) {
        // Parado, uma leitura 10 m fora da nuvem é um fix de rede/Wi-Fi: não
        // move o pino, senão ele pulsava sozinho.
        rejeitadasRef.current += 1;
        if (rejeitadasRef.current < LEITURAS_FORA_DA_NUVEM_PARA_TROCAR) {
          aceita = false;
          logger.warn('>>> [CONTORNO] Leitura fora da nuvem descartada.');
        } else {
          leiturasRef.current = [];
          rejeitadasRef.current = 0;
        }
      } else {
        rejeitadasRef.current = 0;
      }
      if (!aceita) return;
      // Média ponderada das últimas leituras: baixa o ruído do pino e o
      // erro indicado sem abrir um segundo watch.
      leiturasRef.current = juntarLeitura(leiturasRef.current, leitura);
      const consolidada = consolidarLeituras(leiturasRef.current) ?? leitura;
      // A média baixa o erro indicado; o ecrã nunca mostra um rigor
      // melhor do que o sensor declarou.
      const declarada = precisaoDaJanela(leiturasRef.current) ?? consolidada.accuracy;
      setAoVivo({
        lat: consolidada.lat,
        lng: consolidada.lng,
        accuracy: Math.max(consolidada.accuracy, declarada),
        em: leitura.em
      });
    };

    const ler = async () => {
      // Durante a medição do canto o pino não lê: só a medição usa o sensor,
      // para as duas leituras não competirem pelo mesmo sinal.
      if (aMedirRef.current || aLerRef.current || aLerMedicaoRef.current) {
        agendar();
        return;
      }
      aLerRef.current = true;
      try {
        const local = await getCurrentLocation(true, {
          permitirMemoria: false,
          // 8 s dão ao sensor tempo de passar da primeira posição (rede/Wi-Fi,
          // 10–15 m) para a posição de satélite, que é a que interessa no canto.
          timeoutMs: 8000
        });
        if (cancelado) return;
        const leitura = leituraDoLocal(local);
        if (leitura) aplicarLeitura(leitura);
        setAProcurar(false);
      } catch (falha) {
        logger.warn('>>> [CONTORNO] Leitura ao vivo falhou; repito no próximo ciclo:', falha);
        if (!cancelado) setAProcurar(false);
      } finally {
        aLerRef.current = false;
        agendar();
      }
    };

    // SATÉLITE PURO: com a ponte do APK o pino ao vivo segue SÓ o
    // `GPS_PROVIDER` e nunca cai no plugin que mistura Wi-Fi e antena. Sem
    // ponte (web, testes, APK antigo) fica o ciclo de leitura de sempre.
    const cancelarDoSatelite = gpsSateliteDisponivel()
      ? assinarGpsSatelite((fix) => {
          if (cancelado || aMedirRef.current || aLerMedicaoRef.current) return;
          const leitura = leituraDoLocal(fix);
          if (!leitura) return;
          aplicarLeitura(leitura);
          setAProcurar(false);
        })
      : null;
    aSeguirSatelite = !!cancelarDoSatelite;

    setAProcurar(true);
    if (!aSeguirSatelite) void ler();

    return () => {
      cancelado = true;
      acordarPinoRef.current = null;
      cancelarDoSatelite?.();
      if (timer) clearTimeout(timer);
      if (timerDoAcordar) clearTimeout(timerDoAcordar);
    };
  }, [aberto]);

  // O pino segue a leitura do sensor enquanto o auditor não o colocar à mão.
  /** Pino do sensor já com o desvio do ponto de referência, quando existe. */
  const lerPinoDoSensor = useCallback(
    (leitura: LeituraAoVivo): CantoMarcado => {
      const ponto = aplicarDesvio({ lat: leitura.lat, lng: leitura.lng }, desvio);
      return {
        lat: ponto.lat,
        lng: ponto.lng,
        accuracy: leitura.accuracy,
        origem: 'gps',
        lidoEm: new Date(leitura.em).toISOString(),
        desvioM: desvio ? Number(desvio.distanciaM.toFixed(1)) : undefined
      };
    },
    [desvio]
  );

  useEffect(() => {
    if (!seguirGps || !aoVivo) return;
    setRascunho(lerPinoDoSensor(aoVivo));
  }, [aoVivo, seguirGps, lerPinoDoSensor]);

  const centrarNoPonto = useCallback((lat: number, lng: number) => {
    const mapa = mapaRef.current;
    if (!mapa || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    try {
      const zoom = Number(mapa.getZoom?.() ?? 18);
      const alvo = Math.max(Number.isFinite(zoom) ? zoom : 18, 18);
      if (typeof mapa.flyTo === 'function') {
        mapa.flyTo({ center: [lng, lat], zoom: alvo, duration: 500 });
      } else {
        mapa.setCenter([lng, lat]);
      }
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao centrar o mapa:', falha);
    }
  }, []);

  /**
   * PONTO DE REFERÊNCIA — corrige um desvio fixo de GPS
   * ==========================================================================
   * Medido em campo: o pino ficou 15 a 18 m do operador e nunca se aproximou,
   * com a app a declarar ±7 m. O que corrige é a diferença entre a leitura e um
   * ponto que o operador VÊ: o canto da laje na imagem. Dentro de uma área
   * coberta o operador não se reconhece no satélite, por isso «toque onde está
   * de pé» não pode ser o pedido. Um toque nesse canto basta; a correção é
   * visível no aviso e reversível com «Sem correção».
   */
  const marcarReferencia = useCallback(
    (lat: number, lng: number) => {
      const atual = aoVivoRef.current;
      if (!atual) {
        setErro('Sem leitura de GPS para calcular o desvio. Espere o sinal e toque outra vez.');
        return;
      }
      const novo = desvioAteReferencia({ lat: atual.lat, lng: atual.lng }, { lat, lng });
      if (!novo) {
        setErro('Ponto de referência inválido. Toque no canto que vê na imagem.');
        return;
      }
      if (!desvioDeReferenciaAceitavel(novo)) {
        // Dedo a escorregar ou mapa arrastado sem querer: um desvio enorme
        // deslocaria todos os cantos. O toque não conta e o modo fica ligado.
        setAMarcarReferencia(true);
        setErro(
          `Toque a ${Math.round(novo.distanciaM)} m do pino — longe demais para um desvio. Toque no canto da laje que vê na imagem.`
        );
        return;
      }
      setDesvio(novo);
      setSeguirGps(true);
      setErro(null);
      setAMarcarReferencia(false);
      // O desvio vale para os cantos E para o ponto dos ativos do mesmo
      // endereço: é o mesmo desvio fixo do aparelho naquele sítio, medido agora
      // (`calibracaoGps`, validade de duas horas).
      guardarCalibracao(endereco, novo);
      setAviso(
        novo.distanciaM < 0.5
          ? 'O pino já estava no canto que tocou: sem desvio a corrigir.'
          : `Desvio de ${Math.round(novo.distanciaM)} m corrigido. Os cantos e os ativos deste endereço usam a mesma correção.`
      );
      centrarNoPonto(lat, lng);
    },
    [centrarNoPonto, endereco]
  );

  useEffect(() => {
    marcarReferenciaRef.current = marcarReferencia;
  }, [marcarReferencia]);

  /** Coloca o pino no mapa (toque) e passa a ser um ponto ajustado à mão. */
  const colocarNoMapa = useCallback((lat: number, lng: number) => {
    setSeguirGps(false);
    setRascunho({
      lat,
      lng,
      origem: 'mapa',
      lidoEm: new Date().toISOString()
    });
    setErro(null);
    setAviso('Pino colocado no mapa. Arraste-o para acertar na parede.');
  }, []);

  useEffect(() => {
    colocarNoMapaRef.current = colocarNoMapa;
  }, [colocarNoMapa]);

  const moverCanto = useCallback((indice: number, lat: number, lng: number) => {
    setCantos((atuais) =>
      atuais.map((canto, i) =>
        i === indice
          ? { lat, lng, origem: 'mapa', lidoEm: new Date().toISOString() }
          : canto
      )
    );
    setAviso(`Canto ${indice + 1} ajustado à mão.`);
  }, []);

  const voltarAoSeguirGps = useCallback(() => {
    setSeguirGps(true);
    setErro(null);
    setAviso(null);
    if (aoVivo) {
      const pino = lerPinoDoSensor(aoVivo);
      setRascunho(pino);
      centrarNoPonto(pino.lat, pino.lng);
    }
  }, [aoVivo, centrarNoPonto, lerPinoDoSensor]);

  /**
   * CANTO MEDIDO NO SÍTIO — leituras novas e a mediana
   * ==========================================================================
   * O pino ao vivo é uma média em movimento: a andar até ao canto, ele fica
   * metros atrás do operador. Por isso o canto marcado com GPS não usa o pino:
   * recolhe `LEITURAS_POR_CANTO` leituras novas com o operador já parado no
   * canto e fica com a mediana de cada eixo. O canto posto no mapa com o dedo
   * entra logo, sem espera — o operador já disse onde está a parede.
   */
  const marcarCanto = async () => {
    if (aMedirRef.current) return;
    // No passo 1 o toque no mapa é o ponto onde o operador está de pé, não um
    // canto: marcar agora gravaria o canto no lugar errado.
    if (aMarcarReferencia) {
      setAviso('Toque no canto da laje que vê na imagem, ou use «Saltar esta correção».');
      return;
    }
    const pino = rascunho ?? (aoVivo ? lerPinoDoSensor(aoVivo) : null);

    if (!pino) {
      setErro('Sem leitura de GPS. Toque no mapa no canto físico e marque.');
      return;
    }

    let ponto = pino;
    if (pino.origem === 'gps') {
      aMedirRef.current = true;
      cancelarMedicaoRef.current = false;
      setMedindoCanto(0);
      setErro(null);
      let resultado: Awaited<ReturnType<typeof medirCantoComLimite>>;
      try {
        resultado = await medirCantoComLimite(
          async (restanteMs) => {
            aLerMedicaoRef.current = true;
            try {
              const local = await getCurrentLocation(true, {
                permitirMemoria: false,
                // A leitura não pode esperar mais do que o tempo que resta.
                timeoutMs: Math.max(2000, Math.min(8000, restanteMs))
              });
              return leituraDoLocal(local);
            } finally {
              aLerMedicaoRef.current = false;
            }
          },
          {
            cancelado: () => cancelarMedicaoRef.current,
            aoLer: (recolhidas) => setMedindoCanto(recolhidas - 1)
          }
        );
      } finally {
        aMedirRef.current = false;
        setMedindoCanto(null);
        // O pino volta a ler já, e não no próximo ciclo de 1,2 s.
        acordarPinoRef.current?.();
      }
      if (resultado.cancelado) {
        setAviso('Medição cancelada. O pino volta a seguir o GPS.');
        return;
      }
      const medido = cantoMediano(resultado.leituras, desvio);
      if (!medido) {
        setErro(
          `Sem leitura fresca em ${
            TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS / 1000
          } s. Espere o sinal, fique parado no canto e marque outra vez, ou toque no mapa.`
        );
        return;
      }
      ponto = medido;
      setRascunho(medido);
    }

    const novos = cantosUtilizaveis([...cantos, ponto]);
    if (novos.length === cantos.length) {
      setAviso(
        cantos.length >= MINIMO_DE_CANTOS
          ? 'O desenho já fecha no primeiro canto. Pode gravar ou marcar outro ponto.'
          : 'Canto repetido. Afaste o pino do canto anterior e marque outra vez.'
      );
      return;
    }

    vibrar();
    setCantos(novos);
    setErro(null);
    setAviso(`Canto ${novos.length} marcado. Siga para o canto ${novos.length + 1} ou grave.`);
    setSeguirGps(true);
    if (aoVivo) {
      const pinoAoVivo = lerPinoDoSensor(aoVivo);
      setRascunho(pinoAoVivo);
      centrarNoPonto(pinoAoVivo.lat, pinoAoVivo.lng);
    } else {
      setRascunho(null);
    }
  };

  /** Cancelar a medição em curso: o ecrã responde já, sem esperar o sensor. */
  const cancelarMedicao = () => {
    cancelarMedicaoRef.current = true;
    aMedirRef.current = false;
    setMedindoCanto(null);
    setErro(null);
    setAviso('Medição cancelada. O pino volta a seguir o GPS.');
    // A leitura da medição ainda pode estar em curso: o pino só começa quando
    // ela acaba, e nunca ao mesmo tempo.
    acordarPinoRef.current?.();
  };

  const desfazerUltimo = () => {
    setCantos((anteriores) => anteriores.slice(0, -1));
    setErro(null);
    setAviso(null);
  };

  const recomecar = () => {
    setCantos([]);
    setErro(null);
    setSeguirGps(true);
    // Recomeçar não volta a pedir referência: o pino ao vivo já está no ecrã.
    setAMarcarReferencia(false);
    setAviso(null);
  };

  /** Segue sem correção: o GPS fica como está e o operador ajusta no mapa. */
  const saltarCorrecao = () => {
    setAMarcarReferencia(false);
    setAviso(
      'Correção saltada: o pino segue a leitura do GPS. Toque no mapa para acertar cada canto à mão.'
    );
  };

  // Mapa: nasce uma vez por abertura e é removido ao fechar.
  useEffect(() => {
    if (!aberto || !caixaDoMapa.current || mapaRef.current) return;
    let cancelado = false;
    try {
      const mapa = new maplibregl.Map({
        container: caixaDoMapa.current,
        style: estiloDaBase(baseAtualRef.current),
        center: CENTRO_INICIAL,
        zoom: 18,
        // Sem rotação nem duplo-toque: o mapa não pode girar nem saltar de
        // zoom por causa de dois toques rápidos em cantos vizinhos.
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        doubleClickZoom: false,
        attributionControl: { compact: true }
      });

      mapa.touchZoomRotate.disableRotation();

      mapa.on('error', (evento) => {
        logger.warn('>>> [CONTORNO] Erro não-fatal do MapLibre:', evento?.error?.message);
      });

      mapa.on('load', () => {
        if (cancelado) return;
        mapaRef.current = mapa;
        setMapaPronto(true);
      });

      // O estilo também recarrega quando o auditor troca satélite ↔ ruas:
      // o desenho dos cantos é reposto depois de cada troca.
      mapa.on('style.load', () => {
        if (!cancelado) setVersaoDoEstilo((versao) => versao + 1);
      });

      // Toque no mapa = colocar/ajustar o pino do canto atual. No modo de
      // ponto de referência, o mesmo toque diz onde o operador está de pé.
      mapa.on('click', (evento) => {
        if (aMarcarReferenciaRef.current) {
          marcarReferenciaRef.current(evento.lngLat.lat, evento.lngLat.lng);
          return;
        }
        colocarNoMapaRef.current(evento.lngLat.lat, evento.lngLat.lng);
      });

      // O raio do contentor pode mudar (rodapé, teclado, rotação): o MapLibre
      // tem de recalcular o tamanho, senão a atribuição e os pinos saem do sítio.
      try {
        const observador = new ResizeObserver(() => {
          try {
            mapa.resize();
          } catch {
            /* mapa já removido */
          }
        });
        observador.observe(caixaDoMapa.current as HTMLElement);
        observadorRef.current = observador;
      } catch {
        /* aparelho sem ResizeObserver */
      }

      // Contorno já gravado: a vista abre sobre ele.
      const centro = centroDoContornoRef.current;
      if (centro) {
        mapa.setCenter([centro.lng, centro.lat]);
        return;
      }

      // A vista abre onde o operador está, para ele reconhecer as paredes.
      // Só recentra se ainda não há canto marcado: mover o mapa depois do
      // primeiro toque deslocaria a referência visual do auditor.
      getCurrentLocation(false)
        .then((local) => {
          if (cancelado || !local || !mapa) return;
          if (qtdCantosRef.current > 0) return;
          const lat = Number(local.lat);
          const lng = Number(local.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            mapa.setCenter([lng, lat]);
          }
        })
        .catch(() => {
          /* sem sensor a vista fica no centro da operação */
        });
    } catch (falha) {
      logger.warn('>>> [CONTORNO] MapLibre indisponível; só o pino do GPS marca cantos:', falha);
      setErro('O mapa não abriu neste aparelho. Use o pino ao vivo para marcar os cantos.');
    }

    return () => {
      cancelado = true;
      observadorRef.current?.disconnect();
      observadorRef.current = null;
      for (const marcador of marcadoresRef.current) marcador.remove();
      marcadoresRef.current = [];
      rascunhoRef.current?.remove();
      rascunhoRef.current = null;
      vivoRef.current?.remove();
      vivoRef.current = null;
      if (mapaRef.current) {
        mapaRef.current.remove();
        mapaRef.current = null;
      }
      setMapaPronto(false);
    };
  }, [aberto]);

  // Troca a base do mapa: satélite (imagem real) ↔ ruas.
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaPronto || !mapa || baseAtualRef.current === baseMapa) return;
    baseAtualRef.current = baseMapa;
    try {
      mapa.setStyle(estiloDaBase(baseMapa));
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao trocar a base do mapa:', falha);
    }
  }, [baseMapa, mapaPronto]);

  const escolherBase = (base: BaseDoMapa) => {
    setBaseMapa(base);
    gravarBaseDoMapa(base);
  };

  // Desenho do contorno fechado + cantos numerados (arrastáveis para corrigir).
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaPronto || !mapa) return;

    const anel: [number, number][] = cantos.map((canto) => [canto.lng, canto.lat]);
    const fechado: [number, number][] =
      anel.length >= MINIMO_DE_CANTOS ? [...anel, anel[0]] : anel;

    const desenho =
      fechado.length >= 3
        ? {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'Polygon' as const,
              coordinates: [fechado]
            }
          }
        : fechado.length === 2
          ? {
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'LineString' as const, coordinates: fechado }
            }
          : null;

    try {
      definirFonte(mapa, FONTE_DESENHO, {
        type: 'FeatureCollection',
        features: desenho ? [desenho] : []
      });
      escreverFonte(mapa, FONTE_DESENHO, [
        {
          id: 'contorno-area',
          type: 'fill',
          source: FONTE_DESENHO,
          paint: { 'fill-color': '#2563EB', 'fill-opacity': 0.18 }
        },
        {
          id: 'contorno-borda',
          type: 'line',
          source: FONTE_DESENHO,
          paint: { 'line-color': '#2563EB', 'line-width': 3 }
        }
      ]);
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao desenhar os cantos:', falha);
    }

    // Pontos numerados em HTML: não dependem das fontes do estilo (o satélite
    // é só imagem) e ficam nítidos em qualquer base.
    for (const marcador of marcadoresRef.current) marcador.remove();
    marcadoresRef.current = [];
    cantos.forEach((canto, indice) => {
      try {
        const elemento = document.createElement('div');
        elemento.textContent = String(indice + 1);
        elemento.dataset.papel = 'canto';
        elemento.dataset.canto = String(indice + 1);
        elemento.title = `Canto ${indice + 1} — arraste para corrigir`;
        elemento.style.cssText =
          'width:26px;height:26px;border-radius:9999px;background:#2563EB;border:2px solid #FFFFFF;' +
          'color:#FFFFFF;font:800 12px/22px system-ui,sans-serif;text-align:center;' +
          'box-shadow:0 1px 6px rgba(0,0,0,0.5);touch-action:none;';
        const marcador = new maplibregl.Marker({
          element: elemento,
          anchor: 'center',
          draggable: true
        })
          .setLngLat([canto.lng, canto.lat])
          .addTo(mapa);
        marcador.on('dragend', () => {
          const posicao = marcador.getLngLat();
          moverCanto(indice, Number(posicao.lat), Number(posicao.lng));
        });
        marcadoresRef.current.push(marcador);
      } catch (falha) {
        logger.warn('>>> [CONTORNO] Falha ao marcar o número do canto:', falha);
      }
    });
  }, [cantos, mapaPronto, versaoDoEstilo, moverCanto]);

  // Pino do canto atual: segue o GPS, ou fica onde o auditor o arrastou.
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaPronto || !mapa) return;

    // Linha-guia do canto anterior até ao pino: mostra a parede que vai nascer.
    try {
      const anterior = cantos[cantos.length - 1];
      const guia =
        anterior && rascunho
          ? {
              type: 'Feature' as const,
              properties: {},
              geometry: {
                type: 'LineString' as const,
                coordinates: [
                  [anterior.lng, anterior.lat],
                  [rascunho.lng, rascunho.lat]
                ]
              }
            }
          : null;
      definirFonte(mapa, FONTE_GUIA, {
        type: 'FeatureCollection',
        features: guia ? [guia] : []
      });
      escreverFonte(mapa, FONTE_GUIA, [
        {
          id: 'contorno-guia',
          type: 'line',
          source: FONTE_GUIA,
          paint: {
            'line-color': '#F59E0B',
            'line-width': 2,
            'line-dasharray': [2, 1.5]
          }
        }
      ]);
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao desenhar a linha-guia:', falha);
    }

    // Círculo do erro: o auditor vê o tamanho da dúvida antes de marcar.
    try {
      const comPrecisao =
        rascunho?.origem === 'gps' &&
        rascunho.accuracy !== undefined &&
        Number.isFinite(Number(rascunho.accuracy)) &&
        Number(rascunho.accuracy) > 0;
      const circulo = comPrecisao
        ? turf.circle([rascunho.lng, rascunho.lat], Number(rascunho.accuracy) / 1000, {
            steps: 64,
            units: 'kilometers',
            properties: {}
          })
        : null;
      definirFonte(mapa, FONTE_PRECISAO, {
        type: 'FeatureCollection',
        features: circulo ? [circulo] : []
      });
      escreverFonte(mapa, FONTE_PRECISAO, [
        {
          id: 'contorno-precisao-area',
          type: 'fill',
          source: FONTE_PRECISAO,
          paint: { 'fill-color': '#2563EB', 'fill-opacity': 0.1 }
        },
        {
          id: 'contorno-precisao-borda',
          type: 'line',
          source: FONTE_PRECISAO,
          paint: { 'line-color': '#60A5FA', 'line-width': 1.5, 'line-opacity': 0.8 }
        }
      ]);
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao desenhar o círculo de precisão:', falha);
    }

    if (!rascunho) {
      rascunhoRef.current?.remove();
      rascunhoRef.current = null;
      return;
    }

    try {
      if (!rascunhoRef.current) {
        const elemento = document.createElement('div');
        elemento.dataset.papel = 'rascunho';
        elemento.title = 'Arraste para acertar no canto';
        elemento.style.cssText =
          'width:34px;height:34px;border-radius:9999px;background:#F59E0B;border:3px solid #FFFFFF;' +
          'color:#0F172A;font:900 13px/28px system-ui,sans-serif;text-align:center;' +
          'box-shadow:0 0 0 6px rgba(245,158,11,0.35),0 2px 8px rgba(0,0,0,0.5);touch-action:none;';
        const marcador = new maplibregl.Marker({
          element: elemento,
          anchor: 'center',
          draggable: true
        })
          .setLngLat([rascunho.lng, rascunho.lat])
          .addTo(mapa);
        marcador.on('dragend', () => {
          const posicao = marcador.getLngLat();
          colocarNoMapaRef.current(Number(posicao.lat), Number(posicao.lng));
        });
        rascunhoRef.current = marcador;
      } else {
        rascunhoRef.current.getElement().textContent = String(cantos.length + 1);
        rascunhoRef.current.setLngLat([rascunho.lng, rascunho.lat]);
      }
      rascunhoRef.current.getElement().textContent = String(cantos.length + 1);
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao desenhar o pino do canto:', falha);
    }
  }, [rascunho, cantos, mapaPronto, versaoDoEstilo]);

  // Ponto real do GPS quando o pino foi ajustado à mão: dá para comparar.
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaPronto || !mapa || !aoVivo || seguirGps) {
      vivoRef.current?.remove();
      vivoRef.current = null;
      return;
    }
    try {
      if (!vivoRef.current) {
        const elemento = document.createElement('div');
        elemento.dataset.papel = 'ao-vivo';
        // É a leitura crua do sensor: com o desvio corrigido, é o ponto que
        // ele ainda mostra antes da correção.
        elemento.title = 'Posição do GPS (sem a correção)';
        elemento.style.cssText =
          'width:14px;height:14px;border-radius:9999px;background:#22D3EE;border:2px solid #FFFFFF;' +
          'box-shadow:0 1px 4px rgba(0,0,0,0.45);pointer-events:none;';
        vivoRef.current = new maplibregl.Marker({ element: elemento, anchor: 'center' })
          .setLngLat([aoVivo.lng, aoVivo.lat])
          .addTo(mapa);
      } else {
        vivoRef.current.setLngLat([aoVivo.lng, aoVivo.lat]);
      }
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao marcar a posição atual do GPS:', falha);
    }
  }, [aoVivo, seguirGps, mapaPronto]);

  if (!aberto) return null;

  const contorno = contornoDeCantos(endereco, unidade, cantos);
  const cruzou = cantos.length >= MINIMO_DE_CANTOS && contorno === null;
  const prontoParaFechar = cantos.length >= 4 && contorno !== null;
  const avisosDePrecisao = cantosComPrecisaoAcimaDeMetadeDoMenorLado(cantos);
  // Um lado abaixo do mínimo é o mesmo canto marcado duas vezes: não se grava.
  const ladoCurto = ladoCurtoDoContorno(cantos);
  // Cada parede em metros, ao lado do desenho: mostra logo qual ficou errada.
  const lados = ladosDoContornoM(cantos);
  const nivel = nivelDaPrecisaoDoCanto(aoVivo?.accuracy);
  const marcavel = precisaoDoNivelMarcavel(nivel);
  // Há quanto tempo o pino está parado e se já vale a pena marcar: é o que o
  // operador precisa de ver, porque o círculo não encolhe até metros lá dentro.
  const estabilidade = estabilidadeDoPino(leiturasRef.current, agoraMs);
  const anterior = cantos[cantos.length - 1];
  const distanciaAnteriorM =
    anterior && rascunho
      ? distanciaEntrePontosM(anterior, rascunho)
      : Number.POSITIVE_INFINITY;
  const distanciaAoPrimeiroM =
    cantos.length >= MINIMO_DE_CANTOS && rascunho
      ? distanciaEntrePontosM(cantos[0], rascunho)
      : Number.POSITIVE_INFINITY;

  const cartao =
    aMarcarReferencia && cantos.length === 0
      ? {
          titulo: 'CORRIGIR DESVIO · GPS',
          destaque: 'TOQUE NO CANTO DA LAJE QUE VÊ',
          dica: 'Toque no canto do telhado que vê na imagem: é o único ponto que você e o mapa vêem ao mesmo tempo. A diferença entre esse canto e o pino passa a corrigir todos os cantos.'
        }
      : cruzou
    ? {
        titulo: 'CANTOS CRUZADOS',
        destaque: 'OS CANTOS CRUZAM AS PAREDES',
        dica: 'Desfaça o último canto e marque na ordem do roteiro: 1 → 2 → 3 → 4.'
      }
    : prontoParaFechar
      ? {
          titulo: 'CONTORNO PRONTO',
          destaque: `${contorno.areaM2} m² · PODE GRAVAR`,
          dica: 'Local com mais cantos? Continue na mesma direção. Senão, grave.'
        }
      : {
          titulo: `CANTO ${cantos.length + 1}`,
          destaque: rotuloDoCanto(cantos.length),
          dica: 'Vá até ao canto físico, na ordem do roteiro (1 → 2 → 3 → 4). Espere o pino estabilizar e toque em «Marcar canto»: o GPS marca, você confirma. Também pode arrastar o pino ou tocar no mapa.'
        };

  const gravar = async () => {
    if (!contorno) {
      setErro(
        `Marque pelo menos ${MINIMO_DE_CANTOS} cantos, na ordem do roteiro (1 → 2 → 3 → 4), sem cruzar paredes.`
      );
      return;
    }
    if (ladoCurto) {
      setErro(
        `Lado ${ladoCurto.indice} com ${ladoCurto.metros.toFixed(1).replace('.', ',')} m — mínimo ${LADO_MINIMO_DO_CONTORNO_M} m. Desfaça o canto repetido e marque outra vez.`
      );
      return;
    }
    try {
      await onGravar(contorno);
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao gravar o contorno:', falha);
      setErro('Não foi possível gravar o contorno neste aparelho.');
    }
  };

  const textoDoPino = rascunho
    ? rascunho.origem === 'gps'
      ? `GPS ±${Math.round(Number(rascunho.accuracy ?? 0))} m · ${ROTULO_DA_PRECISAO_DO_CANTO[nivel]}${
          desvio ? ` · desvio ${Math.round(desvio.distanciaM)} m` : ''
        }`
      : 'Pino no mapa · ajuste à mão'
    : aProcurar
      ? 'A procurar sinal GPS…'
      : 'Sem leitura de GPS · toque no mapa';

  return (
    <div
      id="contorno-do-endereco-modal"
      className="fixed inset-0 z-[600] flex flex-col bg-slate-950/60 backdrop-blur-sm animate-fadeIn"
    >
      <div className="flex-1 min-h-0 flex flex-col bg-bg-main">
        <div className="shrink-0 bg-surface border-b border-border px-3 py-2 flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <p className="text-[8px] font-black text-accent uppercase tracking-widest leading-none">
              {corrigir ? 'Corrigir contorno' : 'Mapear contorno'}
            </p>
            <h2 className="text-[11px] font-black text-ink uppercase tracking-wide leading-tight truncate mt-0.5">
              {endereco}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onFechar}
            className="shrink-0 h-9 w-9 rounded-xl bg-bg-main border border-border flex items-center justify-center text-ink-muted active:scale-95 transition-all"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 relative bg-bg-main">
          {/* Posição e tamanho INLINE: o MapLibre põe `position: relative` no
              próprio contentor (`.maplibregl-map`) e, com a classe sozinha, a
              caixa ficava com 0 de altura — o mapa aparecia mas não recebia o
              toque. Inline vence a folha de estilos do MapLibre. */}
          <div
            ref={caixaDoMapa}
            className="absolute inset-0 h-full w-full"
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
          />

          {/* Faixa fina no topo: roteiro, estado e nada mais. O mapa é o
              objeto de trabalho e fica com o resto do ecrã. */}
          <div className="pointer-events-none absolute top-2 left-2 right-2">
            <div className="pointer-events-auto bg-surface/95 border border-border rounded-xl px-2.5 py-1.5 shadow-md flex items-center gap-2">
              <RoteiroDeLeitura marcados={cantos.length} />
              <div className="flex-1 min-w-0">
                <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest leading-none">
                  {cartao.titulo}
                </p>
                <p className="text-[11px] font-black text-ink uppercase tracking-wide leading-tight truncate mt-0.5">
                  {cartao.destaque}
                </p>
              </div>
            </div>
          </div>

          {/* Comandos do mapa: uma coluna de ícones à direita, fora do rodapé. */}
          <div className="absolute top-1/2 -translate-y-1/2 right-2 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                if (aoVivo) centrarNoPonto(aoVivo.lat, aoVivo.lng);
              }}
              disabled={!aoVivo}
              aria-label="Centrar em mim"
              title="Centrar em mim"
              className="h-10 w-10 rounded-xl border border-border bg-surface/95 shadow-md text-ink flex items-center justify-center active:scale-95 transition-all disabled:opacity-40"
            >
              <LocateFixed size={16} />
            </button>
            <button
              type="button"
              onClick={() => {
                setAMarcarReferencia((ativo) => !ativo);
                setErro(null);
                setAviso(
                  aMarcarReferencia
                    ? null
                    : 'Toque no canto da laje que vê na imagem. A app mede a diferença entre o pino e esse canto e corrige os próximos cantos.'
                );
              }}
              disabled={!aoVivo}
              aria-label="Corrigir desvio do GPS"
              aria-pressed={aMarcarReferencia}
              title="Corrigir desvio do GPS: toque no canto da laje que vê na imagem"
              className={`h-10 w-10 rounded-xl border shadow-md flex items-center justify-center active:scale-95 transition-all disabled:opacity-40 ${
                aMarcarReferencia
                  ? 'bg-[#F59E0B] border-amber-500 text-[#0F172A]'
                  : 'bg-surface/95 border-border text-ink'
              }`}
            >
              <Target size={16} />
            </button>
            <button
              type="button"
              onClick={desfazerUltimo}
              disabled={cantos.length === 0}
              className="h-10 w-10 rounded-xl border border-border bg-surface/95 shadow-md text-ink-muted flex items-center justify-center active:scale-95 transition-all disabled:opacity-40"
              aria-label="Desfazer último canto"
              title="Desfazer último canto"
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              onClick={recomecar}
              disabled={cantos.length === 0}
              className="h-10 w-10 rounded-xl border border-border bg-surface/95 shadow-md text-ink-muted flex items-center justify-center active:scale-95 transition-all disabled:opacity-40"
              aria-label="Recomeçar contorno"
              title="Recomeçar contorno"
            >
              <RotateCcw size={16} />
            </button>
          </div>

          {/* Base do mapa: satélite (imagem real) ou ruas. Fica acima da
              atribuição (canto inferior direito) para não se sobreporem. */}
          <div className="absolute bottom-8 left-2 flex rounded-xl overflow-hidden border border-border shadow-md bg-surface/95">
            {BASES_DO_MAPA.map(({ base, rotulo, aria, Icone }) => (
              <button
                key={base}
                type="button"
                aria-label={aria}
                aria-pressed={baseMapa === base}
                onClick={() => escolherBase(base)}
                className={`px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest flex items-center gap-1 active:scale-95 transition-all ${
                  baseMapa === base ? 'bg-[#2563EB] text-white' : 'text-ink-muted bg-transparent'
                }`}
              >
                <Icone size={12} />
                {rotulo}
              </button>
            ))}
          </div>

          {!seguirGps && aoVivo && (
            <button
              type="button"
              onClick={voltarAoSeguirGps}
              className="absolute bottom-8 right-2 px-2.5 py-1.5 rounded-xl bg-[#22D3EE] text-[#0F172A] border border-border shadow-md text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all"
            >
              Voltar ao GPS
            </button>
          )}
        </div>

        <div className="shrink-0 bg-surface border-t border-border px-3 pt-2 pb-3 space-y-1.5">
          {/* Uma linha de números: cantos, área e precisão do pino. */}
          <div className="flex items-center gap-2 text-[9px] font-mono font-bold uppercase flex-wrap">
            <span className="text-ink-muted">{cantos.length} canto(s) marcado(s)</span>
            {contorno && <span className="text-emerald-600">{contorno.areaM2} m²</span>}
            <span
              className={`${COR_DA_PRECISAO[nivel]} ${
                rascunho?.origem === 'mapa' ? 'text-ink-muted' : ''
              }`}
            >
              {textoDoPino}
            </span>
          </div>

          {estabilidade && rascunho?.origem === 'gps' && (
            <p className="text-[9px] font-mono font-bold uppercase leading-snug">
              <span className="text-ink-muted">Parado {estabilidade.segundosParado} s</span>
              {estabilidade.melhorPrecisao !== null && (
                <span className="text-ink-muted">
                  {' '}· melhor ±{Math.round(estabilidade.melhorPrecisao)} m
                </span>
              )}
              <span className={estabilidade.estavel ? 'text-emerald-600' : 'text-amber-600'}>
                {' '}
                ·{' '}
                {estabilidade.estavel
                  ? 'estável, pode marcar'
                  : marcavel
                    ? 'ainda a melhorar'
                    : 'precisão fraca: espere ou ajuste no mapa'}
              </span>
            </p>
          )}

          {lados.length > 0 && (
            <p
              aria-label="Lados do contorno em metros"
              className="text-[9px] font-mono font-bold uppercase leading-snug flex flex-wrap gap-x-2 gap-y-0.5"
            >
              <span className="text-ink-muted">Lados</span>
              {lados.map((lado) => {
                const curto = lado.metros < LADO_MINIMO_DO_CONTORNO_M;
                return (
                  <span
                    key={lado.indice}
                    className={curto ? 'text-red-600' : 'text-ink'}
                    title={`Lado do canto ${lado.indice} ao canto ${
                      lado.indice >= lados.length ? 1 : lado.indice + 1
                    }`}
                  >
                    {rotuloDoLado(lado.indice, lados.length)} {lado.metros.toFixed(1).replace('.', ',')} m
                  </span>
                );
              })}
            </p>
          )}

          {rascunho &&
            (Number.isFinite(distanciaAnteriorM) ||
              Number.isFinite(distanciaAoPrimeiroM) ||
              (!marcavel && rascunho.origem === 'gps')) && (
              <p className="text-[9px] font-mono font-bold text-ink-muted uppercase truncate">
                {Number.isFinite(distanciaAnteriorM) && (
                  <span>
                    {distanciaAnteriorM < 1000
                      ? `${Math.round(distanciaAnteriorM)} m`
                      : `${(distanciaAnteriorM / 1000).toFixed(1).replace('.', ',')} km`}{' '}
                    do canto anterior
                  </span>
                )}
                {Number.isFinite(distanciaAnteriorM) && Number.isFinite(distanciaAoPrimeiroM) && ' · '}
                {Number.isFinite(distanciaAoPrimeiroM) && (
                  <span>
                    {distanciaAoPrimeiroM < 1
                      ? 'fecha no canto 1'
                      : `${Math.round(distanciaAoPrimeiroM)} m do canto 1`}
                  </span>
                )}
                {!marcavel && rascunho.origem === 'gps' && (
                  <span className="text-red-600"> · espere o sinal ou ajuste no mapa</span>
                )}
              </p>
            )}

          {cruzou && (
            <p className="text-[9px] font-bold text-amber-600 uppercase leading-snug">{cartao.dica}</p>
          )}

          {/* Instrução só antes do primeiro canto: depois disso o roteiro do
              topo já diz onde está o auditor. */}
          {cantos.length === 0 && !cruzou && (
            <p className="text-[9px] font-bold text-ink-muted uppercase leading-snug">{cartao.dica}</p>
          )}

          {corrigir && (
            <p className="text-[9px] font-bold text-amber-600 uppercase leading-snug">
              Contorno atual no mapa. Use «Recomeçar» para marcar tudo de novo; o desenho gravado
              substitui o antigo.
            </p>
          )}

          {avisosDePrecisao.map((avisoDePrecisao) => (
            <p
              key={avisoDePrecisao.indice}
              role="status"
              className="text-[9px] font-bold text-amber-600 uppercase leading-snug"
            >
              Canto {avisoDePrecisao.indice} com GPS ±{Math.round(avisoDePrecisao.accuracy)} m passa de metade do
              menor lado ({avisoDePrecisao.limiteM.toFixed(1).replace('.', ',')} m). Repita a leitura ou
              ajuste o pino sobre o satélite.
            </p>
          ))}

          {aviso && (
            <p aria-live="polite" className="text-[9px] font-bold text-ink-muted uppercase leading-snug">
              {aviso}
            </p>
          )}

          {(desvio || aMarcarReferencia) && (
            <div className="flex items-center gap-2 flex-wrap">
              {aMarcarReferencia && !desvio && (
                <button
                  type="button"
                  onClick={saltarCorrecao}
                  className="text-[9px] font-black text-ink-muted uppercase underline"
                >
                  Saltar esta correção
                </button>
              )}
              {desvio && (
                <>
                  <span className="text-[9px] font-mono font-bold text-emerald-600 uppercase">
                    Desvio de {Math.round(desvio.distanciaM)} m corrigido no mapa
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDesvio(null);
                      // A correção do endereço sai com ela: sensor puro.
                      apagarCalibracao(endereco);
                      setAviso('Correção retirada: o pino volta à leitura do sensor.');
                    }}
                    className="text-[9px] font-black text-ink-muted uppercase underline"
                  >
                    Sem correção
                  </button>
                </>
              )}
              {aMarcarReferencia && (
                <span className="text-[9px] font-bold text-amber-600 uppercase">
                  Toque no canto da laje que vê na imagem.
                </span>
              )}
            </div>
          )}

          {erro && (
            <p role="alert" className="text-[9px] font-bold text-red-600 uppercase leading-snug">
              {erro}
            </p>
          )}

          <button
            type="button"
            onClick={() => void marcarCanto()}
            disabled={!rascunho || medindoCanto !== null || aMarcarReferencia}
            className={`w-full min-h-[58px] rounded-xl text-white font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-all disabled:opacity-50 ${
              marcavel ? 'bg-[#2563EB]' : 'bg-amber-600'
            }`}
          >
            {medindoCanto !== null || (aProcurar && !rascunho) ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <Crosshair size={20} />
            )}
            <span className="text-[13px]">
              {medindoCanto !== null
                ? `A medir canto ${cantos.length + 1} · ${medindoCanto + 1} de ${LEITURAS_POR_CANTO}`
                : `Marcar canto ${cantos.length + 1}`}
            </span>
            {medindoCanto === null && rascunho?.origem === 'gps' && (
              <span className="text-[10px] font-bold opacity-80">
                ±{Math.round(Number(rascunho.accuracy ?? 0))} m
              </span>
            )}
          </button>

          {/* Cancelar: a medição tem 12 s; o operador não fica preso no canto. */}
          {medindoCanto !== null && (
            <button
              type="button"
              onClick={cancelarMedicao}
              className="w-full py-2 rounded-xl border border-border bg-bg-main text-ink font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all"
            >
              Cancelar medição
            </button>
          )}

          {/* Lado curto: o desenho não serve para gravar, e o ecrã diz qual é. */}
          {ladoCurto && (
            <p
              role="status"
              className="text-[9px] font-bold text-red-600 uppercase leading-snug"
            >
              Lado {ladoCurto.indice} com {ladoCurto.metros.toFixed(1).replace('.', ',')} m: mínimo{' '}
              {LADO_MINIMO_DO_CONTORNO_M} m para gravar. Desfaça o canto repetido e marque outra vez.
            </p>
          )}

          {/* Gravar só aparece quando há desenho para gravar: antes disso
              seria uma linha desativada a roubar espaço ao mapa. */}
          {cantos.length >= MINIMO_DE_CANTOS && (
            <button
              type="button"
              onClick={gravar}
              disabled={!contorno || ladoCurto !== null}
              className="w-full py-3 rounded-xl bg-[#2563EB] disabled:bg-slate-300 text-white font-black uppercase text-[11px] tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-accent/20 active:scale-95 transition-all"
            >
              <Check size={16} />
              {corrigir ? 'Gravar contorno corrigido' : 'Gravar contorno e abrir inventário'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ContornoDoEnderecoModal;
