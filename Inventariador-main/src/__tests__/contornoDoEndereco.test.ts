// @vitest-environment jsdom
// src/__tests__/contornoDoEndereco.test.ts
// O GPS dentro da sala não desenha paredes: o contorno passa a vir dos cantos
// que o operador marca. Este teste fixa a geometria, a recusa de desenhos que
// não fecham área e a gravação local que o mapa lê.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CHAVE_DOS_CONTORNOS,
  JANELA_DA_MEDIA_MS,
  MAXIMO_DE_LEITURAS,
  MINIMO_DE_CANTOS,
  ROTULO_DA_PRECISAO_DO_CANTO,
  apagarContorno,
  aplicarDesvio,
  areaDoContornoM2,
  cantosComPrecisaoAcimaDeMetadeDoMenorLado,
  cantoMediano,
  carregarContorno,
  consolidarLeituras,
  contornoDeCantos,
  contornoDoLocal,
  contornoParaFeature,
  contarAtivosNoContorno,
  DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M,
  desvioAteReferencia,
  desvioDeReferenciaAceitavel,
  desvioMediano,
  estabilidadeDoPino,
  DESLOCAMENTO_QUE_RECOMECA_M,
  TOQUES_DE_REFERENCIA,
  distanciaEntrePontosM,
  gravarContorno,
  juntarLeitura,
  LEITURAS_POR_CANTO,
  LADO_MINIMO_DO_CONTORNO_M,
  TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS,
  FALHAS_SEGUIDAS_DA_MEDICAO,
  medirCantoComLimite,
  ladoCurtoDoContorno,
  ladosDoContornoM,
  localIdDoEndereco,
  menorLadoDoContornoM,
  operadorEmMovimento,
  nivelDaPrecisaoDoCanto,
  pontoDentroDoContorno,
  precisaoDoCantoAceitavel,
  precisaoDoNivelMarcavel,
  procurarContorno,
  procurarContornoDaUnidade,
  rotuloDoCanto,
  rotuloDoLado,
  type CantoMarcado
} from '../utils/contornoDoEndereco';
import { aceitarPontosDoContorno } from '../utils/h3InventoryProcessor';

const UNIDADE = '010101 CICOPAL GO';
const ENDERECO = '550670 ADMINISTRATIVO - 1 ANDAR - SL ARQUIVO - CDC 20412';

const canto = (lat: number, lng: number, origem: CantoMarcado['origem'] = 'mapa'): CantoMarcado => ({
  lat,
  lng,
  origem,
  lidoEm: '2026-12-11T13:00:00.000Z'
});

/** Retângulo de ~21 m por ~33 m, na ordem dos ponteiros do relógio. */
const RETANGULO = [
  canto(-16.7051, -49.0912), // porta / frente esquerda
  canto(-16.7051, -49.091), // frente direita
  canto(-16.7054, -49.091), // fundo direita
  canto(-16.7054, -49.0912) // fundo esquerda
];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe('contornoDeCantos — geometria dos cantos marcados', () => {
  it('fecha o anel e devolve o contrato pedido para a área', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    expect(contorno).not.toBeNull();
    if (!contorno) return;

    expect(contorno.local_id.startsWith('END-')).toBe(true);
    expect(contorno.nome).toBe(ENDERECO);
    expect(contorno.unidade).toBe(UNIDADE);
    expect(contorno.mapeado).toBe(true);
    expect(contorno.perimetro?.type).toBe('Polygon');

    // GeoJSON: [longitude, latitude] e o anel fecha no primeiro canto.
    const anel = contorno.perimetro?.coordinates[0] ?? [];
    expect(anel).toHaveLength(RETANGULO.length + 1);
    expect(anel[0]).toEqual([-49.0912, -16.7051]);
    expect(anel[anel.length - 1]).toEqual(anel[0]);

    // ~21 m × ~33 m ≈ 700 m² (a latitude de Goiânia encurta a longitude).
    expect(contorno.areaM2).toBeGreaterThan(600);
    expect(contorno.areaM2).toBeLessThan(850);
  });

  it('recusa menos de 3 cantos: ainda não há área', () => {
    expect(MINIMO_DE_CANTOS).toBe(3);
    expect(contornoDeCantos(ENDERECO, UNIDADE, RETANGULO.slice(0, 2))).toBeNull();
  });

  it('canto repetido e fecho no primeiro canto não contam duas vezes', () => {
    const comRepeticoes = [
      ...RETANGULO,
      canto(-16.7054, -49.0912), // repetição do último
      canto(-16.7051, -49.0912) // volta à porta
    ];
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, comRepeticoes);
    expect(contorno?.cantos).toHaveLength(RETANGULO.length);
  });

  it('descarta coordenada impossível (NaN, zero, fora do planeta)', () => {
    const comLixo = [
      ...RETANGULO,
      { ...canto(0, 0) },
      { ...canto(Number.NaN, -49.09) },
      { ...canto(91, -49.09) }
    ];
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, comLixo);
    expect(contorno?.cantos).toHaveLength(RETANGULO.length);
  });

  it('recusa cantos fora de ordem que cruzam as paredes', () => {
    const cruzado = [
      canto(-16.7051, -49.0912),
      canto(-16.7054, -49.091),
      canto(-16.7051, -49.091),
      canto(-16.7054, -49.0912)
    ];
    expect(contornoDeCantos(ENDERECO, UNIDADE, cruzado)).toBeNull();
  });

  it('o polígono gravado serve de camada no mapa', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    const feature = contornoParaFeature(contorno);
    expect(feature?.geometry.type).toBe('Polygon');
    expect(areaDoContornoM2(contorno)).toBe(contorno?.areaM2);
  });
});

describe('gravação local do contorno', () => {
  it('grava, lê pela unidade e encontra pelo nome do endereço', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    expect(contorno).not.toBeNull();
    if (!contorno) return;

    expect(gravarContorno(UNIDADE, ENDERECO, contorno)).toBe(true);
    expect(window.localStorage.getItem(CHAVE_DOS_CONTORNOS)).toContain('Polygon');

    expect(carregarContorno(UNIDADE, ENDERECO)?.local_id).toBe(contorno.local_id);
    // O mapa recebe só o nome do local: a procura normalizada encontra o desenho.
    expect(procurarContorno(ENDERECO.toLowerCase())?.local_id).toBe(contorno.local_id);
    expect(procurarContorno('OUTRO ENDERECO')).toBeNull();
  });

  it('apagar o contorno obriga a marcar os cantos outra vez', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    if (!contorno) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, ENDERECO, contorno);

    apagarContorno(UNIDADE, ENDERECO);

    expect(carregarContorno(UNIDADE, ENDERECO)).toBeNull();
    expect(procurarContorno(ENDERECO)).toBeNull();
  });

  it('gravar outra vez substitui o mesmo contorno (correção)', () => {
    const primeiro = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    if (!primeiro) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, ENDERECO, primeiro);

    // Desenho maior: um canto move-se 20 m para fora.
    const maior = contornoDeCantos(ENDERECO, UNIDADE, [
      ...RETANGULO.slice(0, 2),
      canto(-16.7056, -49.0908),
      canto(-16.7056, -49.0914)
    ]);
    if (!maior) throw new Error('contorno corrigido não fechou');
    expect(maior.areaM2).toBeGreaterThan(primeiro.areaM2);

    expect(gravarContorno(UNIDADE, ENDERECO, maior)).toBe(true);

    const lido = carregarContorno(UNIDADE, ENDERECO);
    expect(lido?.areaM2).toBe(maior.areaM2);
    expect(lido?.cantos).toHaveLength(4);
    // Um só registo por endereço: corrigir não cria um contorno paralelo.
    expect(window.localStorage.getItem(CHAVE_DOS_CONTORNOS)?.match(/local_id/g)).toHaveLength(1);
  });

  it('não grava um contorno sem área válida', () => {
    const vazio = {
      local_id: localIdDoEndereco(ENDERECO),
      nome: ENDERECO,
      unidade: UNIDADE,
      mapeado: true,
      perimetro: null,
      cantos: [],
      areaM2: 0,
      atualizadoEm: '2026-12-11T13:00:00.000Z'
    };
    expect(gravarContorno(UNIDADE, ENDERECO, vazio)).toBe(false);
  });

  it('lixo no armazenamento local não rebenta a leitura', () => {
    window.localStorage.setItem(CHAVE_DOS_CONTORNOS, '{{{');
    expect(carregarContorno(UNIDADE, ENDERECO)).toBeNull();
  });
});

describe('quem está dentro do contorno do endereço', () => {
  const contorno = () => contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);

  it('o ponto dentro do desenho está dentro; o ponto longe está fora', () => {
    const c = contorno();
    expect(c).not.toBeNull();
    // Dentro do retângulo (~21 m × ~33 m).
    expect(pontoDentroDoContorno(c, { lat: -16.7052, lng: -49.0911, accuracy: 5 })).toBe(true);
    // ~22 m a sul da parede do fundo, com precisão de 5 m.
    expect(pontoDentroDoContorno(c, { lat: -16.7056, lng: -49.0911, accuracy: 5 })).toBe(false);
  });

  it('a precisão declarada não muda a classe: ponto fora continua fora', () => {
    const c = contorno();
    // O mesmo ponto a ~22 m da parede, agora com erro declarado de 30 m.
    expect(pontoDentroDoContorno(c, { lat: -16.7056, lng: -49.0911, accuracy: 30 })).toBe(false);
  });

  it('o erro dos cantos marcados com GPS não alarga o desenho', () => {
    const comCantosGps = RETANGULO.map((c) => ({ ...c, origem: 'gps' as const, accuracy: 20 }));
    const c = contornoDeCantos(ENDERECO, UNIDADE, comCantosGps);
    expect(c).not.toBeNull();
    // Cantos com 20 m de erro e leitura com 5 m: o ponto a ~22 m continua fora.
    expect(pontoDentroDoContorno(c, { lat: -16.7056, lng: -49.0911, accuracy: 5 })).toBe(false);
    // Ponto dentro do desenho conta como dentro, mesmo com precisão enorme.
    expect(pontoDentroDoContorno(c, { lat: -16.7052, lng: -49.0911, accuracy: 500 })).toBe(true);
  });

  it('sem contorno válido ou sem GPS não se afirma «dentro»', () => {
    expect(pontoDentroDoContorno(null, { lat: -16.7052, lng: -49.0911 })).toBe(false);
    expect(pontoDentroDoContorno(contorno(), null)).toBe(false);
    expect(pontoDentroDoContorno(contorno(), { lat: 0, lng: 0 })).toBe(false);
  });

  it('conta os ativos do endereço: dentro, fora e sem GPS em separado', () => {
    const contagem = contarAtivosNoContorno(contorno(), [
      { lat: -16.7052, lng: -49.0911, accuracy: 8 },
      { lat: -16.7053, lng: -49.09115, accuracy: 65 },
      { lat: -16.7056, lng: -49.0911, accuracy: 5 },
      null
    ]);
    expect(contagem).toEqual({ total: 4, dentro: 2, fora: 1, semGps: 1 });
  });

  it('encontra o contorno pela unidade e pelo nome normalizado, sem trocar de filial', () => {
    const c = contorno();
    if (!c) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, ENDERECO, c);

    expect(contornoDoLocal(UNIDADE, ENDERECO.toLowerCase())?.local_id).toBe(c.local_id);
    expect(procurarContornoDaUnidade(UNIDADE, ENDERECO)?.local_id).toBe(c.local_id);
    expect(procurarContornoDaUnidade('010102 OUTRA FILIAL', ENDERECO)).toBeNull();
    expect(contornoDoLocal('010102 OUTRA FILIAL', ENDERECO)).toBeNull();
  });
});

describe('colcha H3 com contorno marcado à mão', () => {
  const ponto = (id: string, enderecoId: string, lat: number, lng: number, accuracy: number) => ({
    id,
    enderecoId,
    enderecoNome: enderecoId,
    lat,
    lng,
    accuracy
  });

  it('o contorno vence o corte de 20 m: dentro entra com 65 m, fora sai com 5 m', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    if (!contorno) throw new Error('contorno de teste não fechou');
    const contornos = new Map([[ENDERECO, contorno]]);
    const todos = [
      ponto('dentro', ENDERECO, -16.7052, -49.0911, 65),
      ponto('fora', ENDERECO, -16.7056, -49.0911, 5)
    ];
    // O que passou o corte de precisão antigo: só o ponto fora (5 m).
    const aceitosPorPrecisao = [todos[1]];

    const aceitos = aceitarPontosDoContorno(aceitosPorPrecisao, todos, contornos);

    expect(aceitos.map((p) => p.id)).toEqual(['dentro']);
  });

  it('sem contorno, o corte de 20 m continua a valer', () => {
    const todos = [
      ponto('boa', 'SEM-CONTORNO', -16.68, -49.25, 10),
      ponto('ruim', 'SEM-CONTORNO', -16.68, -49.2495, 45)
    ];
    const aceitos = aceitarPontosDoContorno([todos[0]], todos, new Map());
    expect(aceitos.map((p) => p.id)).toEqual(['boa']);
  });
});

describe('orientação dos cantos', () => {
  it('diz qual é o canto a marcar a seguir', () => {
    expect(rotuloDoCanto(0)).toBe('PORTA / ENTRADA');
    expect(rotuloDoCanto(2)).toContain('FUNDO');
    expect(rotuloDoCanto(4)).toBe('CANTO 5');
    expect(rotuloDoCanto(9)).toBe('CANTO 10');
  });

  it('voltar ao primeiro canto fecha o anel e não duplica o ponto sobre a porta', () => {
    // Quinto toque a 0,4 m da porta: fecha o contorno em vez de criar canto 5.
    const comFecho = [...RETANGULO, canto(-16.705104, -49.0912)];
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, comFecho);
    expect(contorno?.cantos).toHaveLength(4);
    // O quadrado continua com a área certa (não vira um traço torcido).
    expect(contorno?.areaM2).toBeGreaterThan(600);
  });
});

describe('precisão ao vivo do canto (pino ao vivo)', () => {
  it('classifica a leitura em metros: excelente, boa, aceitável e fraca', () => {
    expect(nivelDaPrecisaoDoCanto(3)).toBe('excelente');
    expect(nivelDaPrecisaoDoCanto(5)).toBe('excelente');
    expect(nivelDaPrecisaoDoCanto(5.1)).toBe('boa');
    expect(nivelDaPrecisaoDoCanto(10)).toBe('boa');
    expect(nivelDaPrecisaoDoCanto(10.1)).toBe('aceitavel');
    expect(nivelDaPrecisaoDoCanto(25)).toBe('aceitavel');
    expect(nivelDaPrecisaoDoCanto(25.1)).toBe('fraca');
    expect(nivelDaPrecisaoDoCanto(60)).toBe('fraca');
    expect(nivelDaPrecisaoDoCanto(null)).toBe('sem_sinal');
    expect(nivelDaPrecisaoDoCanto(undefined)).toBe('sem_sinal');
    expect(nivelDaPrecisaoDoCanto(0)).toBe('sem_sinal');
    expect(nivelDaPrecisaoDoCanto(Number.NaN)).toBe('sem_sinal');
  });

  it('tem rótulo curto e só a leitura fraca pede aviso', () => {
    expect(ROTULO_DA_PRECISAO_DO_CANTO.excelente).toBe('EXCELENTE');
    expect(ROTULO_DA_PRECISAO_DO_CANTO.boa).toBe('BOA');
    expect(ROTULO_DA_PRECISAO_DO_CANTO.aceitavel).toBe('ACEITÁVEL');
    expect(ROTULO_DA_PRECISAO_DO_CANTO.fraca).toBe('FRACA');
    expect(precisaoDoNivelMarcavel('excelente')).toBe(true);
    expect(precisaoDoNivelMarcavel('boa')).toBe(true);
    expect(precisaoDoNivelMarcavel('aceitavel')).toBe(true);
    expect(precisaoDoNivelMarcavel('fraca')).toBe(false);
    expect(precisaoDoNivelMarcavel('sem_sinal')).toBe(false);
  });

  it('mede a distância entre o pino e o canto anterior em metros', () => {
    const a = { lat: -16.7051, lng: -49.0912 };
    const b = { lat: -16.7051, lng: -49.0911 };
    const d = distanciaEntrePontosM(a, b);
    expect(d).toBeGreaterThan(9);
    expect(d).toBeLessThan(12);
    expect(distanciaEntrePontosM(a, a)).toBeCloseTo(0, 5);
    expect(distanciaEntrePontosM(a, { lat: 0, lng: 0 })).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('precisão do canto lido com GPS', () => {
  it('aceita leitura fresca até 25 m e recusa acima disso ou sem precisão', () => {
    expect(precisaoDoCantoAceitavel(8)).toBe(true);
    expect(precisaoDoCantoAceitavel(25)).toBe(true);
    expect(precisaoDoCantoAceitavel(25.1)).toBe(false);
    expect(precisaoDoCantoAceitavel(60)).toBe(false);
    expect(precisaoDoCantoAceitavel(0)).toBe(false);
    expect(precisaoDoCantoAceitavel(Number.NaN)).toBe(false);
    expect(precisaoDoCantoAceitavel(undefined)).toBe(false);
    expect(precisaoDoCantoAceitavel(null)).toBe(false);
  });
});

describe('aviso de precisão acima de metade do menor lado', () => {
  /** Quadrado de ~11 m de lado; metade do lado fica em ~5,5 m. */
  const QUADRADO = RETANGULO;

  it('calcula o menor lado com a aresta de fecho do anel', () => {
    const lado = menorLadoDoContornoM(QUADRADO);
    // O retângulo tem ~21 m na frente e ~33 m no fundo: o menor lado é ~21 m.
    expect(lado).not.toBeNull();
    expect(lado as number).toBeGreaterThan(15);
    expect(lado as number).toBeLessThan(30);
    // Com dois cantos já há um lado; com um canto só não há lado nenhum.
    expect(menorLadoDoContornoM(QUADRADO.slice(0, 2))).not.toBeNull();
    expect(menorLadoDoContornoM(QUADRADO.slice(0, 1))).toBeNull();
  });

  it('avisa só o canto de GPS cuja precisão passa de metade do menor lado', () => {
    const gps = (precisao: number): CantoMarcado => ({
      ...canto(-16.7051, -49.0912, 'gps'),
      accuracy: precisao
    });
    // Canto 1 com ±20 m: menor lado ~21 m, metade ~10,5 m -> avisa.
    const comCantoFraco = [gps(20), ...QUADRADO.slice(1)];
    const avisos = cantosComPrecisaoAcimaDeMetadeDoMenorLado(comCantoFraco);
    expect(avisos).toHaveLength(1);
    expect(avisos[0].indice).toBe(1);
    expect(avisos[0].accuracy).toBe(20);
    expect(avisos[0].limiteM).toBeCloseTo(avisos[0].menorLadoM / 2, 5);
    expect(avisos[0].accuracy).toBeGreaterThan(avisos[0].limiteM);

    // Canto 2 com ±8 m: fica abaixo da metade do menor lado -> não avisa.
    const comCantoBom = [QUADRADO[0], gps(8), ...QUADRADO.slice(2)];
    expect(cantosComPrecisaoAcimaDeMetadeDoMenorLado(comCantoBom)).toHaveLength(0);
  });

  it('não avisa cantos marcados no mapa, que não têm precisão de sensor', () => {
    expect(cantosComPrecisaoAcimaDeMetadeDoMenorLado(QUADRADO)).toHaveLength(0);
  });
});

describe('ecrã de mapear contorno', () => {
  it('abre no satélite, mostra o roteiro e deixa trocar a base do mapa', () => {
    const fonte = readFileSync(
      resolve(process.cwd(), 'src/components/ContornoDoEnderecoModal.tsx'),
      'utf8'
    );
    // Imagem real (Esri) por omissão e botão para trocar para ruas.
    expect(fonte).toContain('World_Imagery/MapServer/tile');
    expect(fonte).toContain("lerBaseDoMapa");
    expect(fonte).toContain("== 'ruas' ? 'ruas' : 'satelite'");
    expect(fonte).toContain("'Mapa de satélite'");
    expect(fonte).toContain("'Mapa de ruas'");
    // Roteiro com números e setas (ordem e direção).
    expect(fonte).toContain('RoteiroDeLeitura');
    expect(fonte).toContain('seta-do-roteiro');
    expect(fonte).toContain('na ordem do roteiro (1 → 2 → 3 → 4)');
    // O GPS marca e o operador confirma: não há passo obrigatório de tocar no mapa.
    expect(fonte).toContain('Espere o pino estabilizar e toque em «Marcar canto»');
    expect(fonte).not.toContain('TOQUE 3 VEZES');
    expect(fonte).not.toContain('onde estás de pé');
    // Modo único: pino ao vivo, botão único «Marcar canto N» e arrastar para corrigir.
    expect(fonte).toContain('Marcar canto ${cantos.length + 1}');
    expect(fonte).not.toContain('Marcar com GPS');
    expect(fonte).toContain('draggable: true');
    expect(fonte).toContain('nivelDaPrecisaoDoCanto');
    expect(fonte).toContain('cantosComPrecisaoAcimaDeMetadeDoMenorLado');
    // Leitura fresca com tempo para o sensor assentar e sem segundo watch.
    expect(fonte).toContain('timeoutMs: Math.max(2000, Math.min(8000, restanteMs))');
    expect(fonte).toContain('consolidarLeituras');
    expect(fonte).not.toContain('watchPosition(');
    // A medição do canto tem limite de tempo e o operador pode cancelar.
    expect(fonte).toContain('medirCantoComLimite');
    expect(fonte).toContain('TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS');
    expect(fonte).toContain('Cancelar medição');
    // O pino ao vivo não lê durante a medição.
    expect(fonte).toContain('aMedirRef.current || aLerRef.current');
  });
});

describe('consolidação das leituras do sensor', () => {
  const leitura = (lat: number, lng: number, accuracy: number, em: number) => ({
    lat,
    lng,
    accuracy,
    em
  });

  it('sem leituras válidas não há pino', () => {
    expect(consolidarLeituras([])).toBeNull();
    expect(consolidarLeituras([leitura(Number.NaN, -49.09, 10, 0)])).toBeNull();
  });

  it('uma só leitura fica como está', () => {
    const so = consolidarLeituras([leitura(-16.7051, -49.0912, 12, 0)]);
    expect(so?.accuracy).toBe(12);
    expect(so?.lat).toBeCloseTo(-16.7051, 8);
  });

  it('média de leituras paradas reduz o erro sem prometer mais do que metade', () => {
    const ruido = [
      leitura(-16.70510, -49.09120, 12, 0),
      leitura(-16.70512, -49.09118, 12, 1000),
      leitura(-16.70508, -49.09122, 12, 2000)
    ];
    const media = consolidarLeituras(ruido);
    expect(media?.accuracy).toBeGreaterThanOrEqual(6);
    expect(media?.accuracy).toBeLessThan(12);
    expect(media?.lat).toBeCloseTo(-16.7051, 5);
    expect(media?.lng).toBeCloseTo(-49.0912, 5);
  });

  it('a leitura com menos erro pesa mais no ponto', () => {
    const media = consolidarLeituras([
      leitura(-16.7051, -49.0912, 30, 0),
      leitura(-16.7061, -49.0922, 3, 1000)
    ]);
    expect(Math.abs((media?.lat ?? 0) + 16.7061)).toBeLessThan(0.00005);
  });

  it('a janela descarta leituras velhas e não reinicia por salto', () => {
    const primeira = leitura(-16.7051, -49.0912, 12, 1000);
    const janela = juntarLeitura([primeira], leitura(-16.7051, -49.09121, 12, 2000));
    expect(janela).toHaveLength(2);

    // 20 m de salto: fica na janela. O teto do conjunto espalhado é a
    // dispersão da média, não um reinício da janela.
    const andou = juntarLeitura(janela, leitura(-16.7053, -49.0912, 12, 3000));
    expect(andou).toHaveLength(3);

    // Muito depois: a leitura antiga já não conta.
    const tarde = juntarLeitura(
      [leitura(-16.7051, -49.0912, 12, 0)],
      leitura(-16.7051, -49.0912, 12, JANELA_DA_MEDIA_MS + 5000)
    );
    expect(tarde).toHaveLength(1);
  });

  it('a janela não cresce além do máximo de leituras', () => {
    let janela: ReturnType<typeof leitura>[] = [];
    for (let i = 0; i < MAXIMO_DE_LEITURAS + 4; i += 1) {
      janela = juntarLeitura(janela, leitura(-16.7051, -49.0912, 12, i * 1000));
    }
    expect(janela).toHaveLength(MAXIMO_DE_LEITURAS);
  });
});

describe('canto medido com leituras novas', () => {
  const leitura = (lat: number, lng: number, accuracy: number, em: number) => ({
    lat,
    lng,
    accuracy,
    em
  });

  it('usa a mediana de cada eixo e ignora a leitura esquisita', () => {
    // Ponto real: -16.7051, -49.0912. A segunda leitura salta ~30 m a norte.
    const leituras = [
      leitura(-16.7051, -49.0912, 8, 0),
      leitura(-16.70537, -49.0912, 9, 1200),
      leitura(-16.70511, -49.09119, 7, 2400),
      leitura(-16.70509, -49.09121, 9, 3600),
      leitura(-16.7051, -49.0912, 8, 4800)
    ];
    const medido = cantoMediano(leituras);

    expect(LEITURAS_POR_CANTO).toBe(5);
    expect(medido?.origem).toBe('gps');
    // A média daria ~-16.70535; a mediana fica no canto real.
    expect(medido?.lat).toBeCloseTo(-16.7051, 6);
    expect(medido?.lng).toBeCloseTo(-49.0912, 6);
    expect(medido?.accuracy).toBe(8);
    expect(cantoMediano([])).toBeNull();
    expect(cantoMediano([leitura(Number.NaN, -49.09, 8, 0)])).toBeNull();
  });

  it('aplica o desvio do ponto de referência e regista-o no canto', () => {
    const medido = cantoMediano([leitura(-16.7051, -49.0912, 8, 0)], {
      dLat: 0.00015,
      dLng: 0,
      distanciaM: 16.7
    });
    expect(medido?.lat).toBeCloseTo(-16.70495, 6);
    expect(medido?.lng).toBeCloseTo(-49.0912, 6);
    expect(medido?.desvioM).toBeCloseTo(16.7, 1);
  });
});

describe('medição do canto com limite de tempo', () => {
  const leitura = (accuracy = 8) => ({ lat: -16.7051, lng: -49.0912, accuracy, em: 0 });

  it('junta as cinco leituras novas e para sozinha', async () => {
    let chamadas = 0;
    const resultado = await medirCantoComLimite(
      async () => {
        chamadas += 1;
        return leitura();
      },
      { agora: () => 0 }
    );
    expect(resultado.leituras).toHaveLength(LEITURAS_POR_CANTO);
    expect(resultado.cancelado).toBe(false);
    expect(resultado.esgotouTempo).toBe(false);
    expect(chamadas).toBe(LEITURAS_POR_CANTO);
  });

  it('para aos 12 s e usa as leituras que tiver', async () => {
    let agoraMs = 0;
    const resultado = await medirCantoComLimite(
      async () => {
        agoraMs += 8000;
        return leitura();
      },
      { agora: () => agoraMs }
    );
    expect(TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS).toBe(12000);
    // Duas leituras de 8 s cabem em 12 s; a terceira já não começa.
    expect(resultado.leituras).toHaveLength(2);
    expect(resultado.esgotouTempo).toBe(true);
  });

  it('desiste ao fim de três falhas seguidas do sensor', async () => {
    let chamadas = 0;
    const resultado = await medirCantoComLimite(
      async () => {
        chamadas += 1;
        return null;
      },
      { agora: () => 0 }
    );
    expect(chamadas).toBe(FALHAS_SEGUIDAS_DA_MEDICAO);
    expect(resultado.leituras).toHaveLength(0);
    expect(resultado.esgotouTempo).toBe(true);
  });

  it('cancelar devolve o que já tinha e não espera o limite', async () => {
    let chamadas = 0;
    const resultado = await medirCantoComLimite(
      async () => {
        chamadas += 1;
        return leitura();
      },
      // O operador cancela enquanto a terceira leitura está em curso.
      { agora: () => 0, cancelado: () => chamadas >= 3 }
    );
    expect(resultado.cancelado).toBe(true);
    // A leitura em curso ao cancelar é deitada fora: fica com as duas anteriores.
    expect(resultado.leituras).toHaveLength(2);
    expect(chamadas).toBe(3);
  });

  it('entrega o tempo que resta a cada leitura', async () => {
    const restantes: number[] = [];
    await medirCantoComLimite(
      async (restanteMs) => {
        restantes.push(restanteMs);
        return leitura();
      },
      { agora: () => 0, leituras: 2 }
    );
    expect(restantes).toEqual([
      TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS,
      TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS
    ]);
  });
});

describe('lado curto do contorno', () => {
  it('lista os lados e não encontra lado curto num retângulo real', () => {
    const lados = ladosDoContornoM(RETANGULO);
    expect(lados).toHaveLength(4);
    for (const lado of lados) expect(lado.metros).toBeGreaterThan(1);
    expect(ladoCurtoDoContorno(RETANGULO)).toBeNull();
    expect(ladosDoContornoM(RETANGULO.slice(0, 1))).toHaveLength(0);
  });

  it('dá o nome de cada lado para o ecrã e fecha no canto 1', () => {
    expect(rotuloDoLado(1, 4)).toBe('1→2');
    expect(rotuloDoLado(3, 4)).toBe('3→4');
    expect(rotuloDoLado(4, 4)).toBe('4→1');
    expect(rotuloDoLado(1, 1)).toBe('1→2');
  });

  it('encontra o lado abaixo de 1 m, que é o mesmo canto marcado duas vezes', () => {
    const comLadoCurto = [
      canto(-16.7051, -49.0912),
      canto(-16.7051, -49.0911),
      canto(-16.7051045, -49.0911)
    ];
    const lado = ladoCurtoDoContorno(comLadoCurto);
    expect(LADO_MINIMO_DO_CONTORNO_M).toBe(1);
    expect(lado?.indice).toBe(2);
    expect(lado?.metros).toBeGreaterThan(0.4);
    expect(lado?.metros).toBeLessThan(0.6);
    // A geometria fecha: a recusa é na gravação, com o lado identificado.
    expect(contornoDeCantos(ENDERECO, UNIDADE, comLadoCurto)).not.toBeNull();
  });
});

describe('poda só com o operador parado', () => {
  const leitura = (lat: number, lng: number, accuracy: number, em: number) => ({
    lat,
    lng,
    accuracy,
    em
  });

  it('reconhece a caminhada em linha reta até ao canto', () => {
    // ~2,2 m por ciclo, sempre para norte: deslocamento igual ao percurso.
    const aCaminhar = [
      leitura(-16.7051, -49.0912, 10, 0),
      leitura(-16.70512, -49.0912, 10, 1200),
      leitura(-16.70514, -49.0912, 10, 2400)
    ];
    expect(operadorEmMovimento(aCaminhar, leitura(-16.70516, -49.0912, 10, 3600))).toBe(true);
  });

  it('o ruído de quem está parado não conta como caminhada', () => {
    // Saltos de 7 a 14 m para lados diferentes: percurso longo, deslocamento nulo.
    const parado = [
      leitura(-16.7051, -49.0912, 12, 0),
      leitura(-16.70507, -49.09126, 12, 1200),
      leitura(-16.70513, -49.09114, 12, 2400)
    ];
    expect(operadorEmMovimento(parado, leitura(-16.7051, -49.0912, 12, 3600))).toBe(false);
    expect(operadorEmMovimento([], leitura(-16.7051, -49.0912, 10, 0))).toBe(false);
  });
});

describe('contornoDoEndereco — desvio do ponto de referência', () => {
  // O caso medido em campo: nuvem de leituras 15 a 18 m deslocada do operador.
  const sensor = { lat: -16.7051, lng: -49.0912 };
  const dePe = { lat: sensor.lat + 0.00015, lng: sensor.lng };

  it('mede o desvio entre a leitura do sensor e o ponto onde o operador está', () => {
    const desvio = desvioAteReferencia(sensor, dePe);
    expect(desvio?.distanciaM).toBeCloseTo(16.7, 0);
    expect(desvio?.dLat).toBeCloseTo(0.00015, 6);
    expect(desvio?.dLng).toBeCloseTo(0, 9);
  });

  it('aplica o desvio à leitura e não mexe na longitude quando o desvio é só de latitude', () => {
    const desvio = desvioAteReferencia(sensor, dePe);
    const ponto = aplicarDesvio(sensor, desvio);
    expect(ponto.lat).toBeCloseTo(dePe.lat, 6);
    expect(ponto.lng).toBeCloseTo(sensor.lng, 9);
  });

  it('a mediana de desvios resiste a um valor esquisito', () => {
    const base = sensor.lat;
    const dezassete = desvioAteReferencia(sensor, dePe);
    const trintaSete = desvioAteReferencia(sensor, { lat: sensor.lat + 0.00033, lng: sensor.lng });
    const mediano = desvioMediano([dezassete, trintaSete, dezassete], base);
    expect(mediano).not.toBeNull();
    // A média daria ~23,6 m; a mediana devolve os 16,7 m dos dois toques bons.
    expect(mediano?.distanciaM).toBeCloseTo(16.7, 0);
    expect(mediano?.dLat).toBeCloseTo(dePe.lat - sensor.lat, 9);
    expect(desvioMediano([], base)).toBeNull();
    expect(desvioMediano([null, undefined], base)).toBeNull();
  });

  it('recusa o desvio grande demais, que seria um toque por engano', () => {
    const perto = desvioAteReferencia(sensor, dePe);
    expect(desvioDeReferenciaAceitavel(perto)).toBe(true);
    expect(DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M).toBe(50);

    // ~200 m ao norte: dedo a escorregar ou mapa arrastado, não um ponto de pé.
    const longe = desvioAteReferencia(sensor, { lat: sensor.lat + 0.0018, lng: sensor.lng });
    expect(longe?.distanciaM).toBeGreaterThan(DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M);
    expect(desvioDeReferenciaAceitavel(longe)).toBe(false);
    expect(desvioDeReferenciaAceitavel(null)).toBe(false);
  });

  it('sem desvio o ponto fica igual e coordenada inválida não gera correção', () => {
    expect(aplicarDesvio(sensor, null)).toEqual(sensor);
    expect(aplicarDesvio(sensor, undefined)).toEqual(sensor);
    expect(desvioAteReferencia(sensor, { lat: 0, lng: 0 })).toBeNull();
    expect(desvioAteReferencia({ lat: Number.NaN, lng: 0 }, dePe)).toBeNull();
  });

  it('a referência é um só toque num canto que o operador vê na imagem', () => {
    expect(TOQUES_DE_REFERENCIA).toBe(1);
  });
});

describe('contornoDoEndereco — estabilidade do pino', () => {
  const ponto = { lat: -16.7051, lng: -49.0912 };
  const leitura = (lat: number, lng: number, accuracy: number, em: number) => ({
    lat,
    lng,
    accuracy,
    em
  });

  it('conta os segundos parado e a melhor precisão da janela', () => {
    const leituras = [
      leitura(ponto.lat, ponto.lng, 14, 0),
      leitura(ponto.lat, ponto.lng, 9, 3000),
      leitura(ponto.lat, ponto.lng, 11, 8000)
    ];
    const estabilidade = estabilidadeDoPino(leituras, 8000);
    expect(estabilidade?.segundosParado).toBe(8);
    expect(estabilidade?.melhorPrecisao).toBe(9);
    expect(estabilidade?.estavel).toBe(true);
  });

  it('recomeça o tempo quando o pino muda de sítio', () => {
    const leituras = [
      leitura(ponto.lat, ponto.lng, 8, 0),
      leitura(ponto.lat, ponto.lng, 8, 6000),
      // ~11 m a norte: o pino mudou de sítio e o tempo parado recomeça aqui.
      leitura(ponto.lat + 0.0001, ponto.lng, 8, 9000)
    ];
    expect(DESLOCAMENTO_QUE_RECOMECA_M).toBeLessThan(11);
    const estabilidade = estabilidadeDoPino(leituras, 9000);
    expect(estabilidade?.segundosParado).toBe(0);
    expect(estabilidade?.estavel).toBe(false);
  });

  it('não fica estável com precisão fraca nem sem leitura', () => {
    const leituras = [
      leitura(ponto.lat, ponto.lng, 40, 0),
      leitura(ponto.lat, ponto.lng, 40, 8000)
    ];
    expect(estabilidadeDoPino(leituras, 8000)?.estavel).toBe(false);
    expect(estabilidadeDoPino([], 8000)).toBeNull();
  });
});
