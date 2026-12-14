# Benchmark de leitura no browser (IndexedDB real)

`bench/leituraBarata.bench.ts` mede com `fake-indexeddb` dentro do Node. Este
runner mede as mesmas seis leituras com o IndexedDB real do Chromium, para
confirmar que o ganho não vem do motor falso.

Os dois runners usam o mesmo módulo: `bench/leituraBarataComum.ts`. O seed, as
leituras antigas, a comparação de resultados e a tabela são os mesmos.

## Correr

```bash
cd Inventariador-main
npm run dev            # servidor do app
```

Abrir no browser `http://localhost:5173/bench/browser/`.

Tamanho por parâmetro: `?rows=50000&logs=30000&reps=3`.

- `window.__benchResultado` guarda `{ ok, texto, resultado }`.
- `ok` é `false` se alguma leitura nova devolver números diferentes da antiga.
- A página mostra a tabela. O seed demora cerca de 1 minuto com 50 000 linhas.

## Medição de 2026-12-14, com o índice da unidade (v18)

50 000 linhas em `local_assets` e em `ativos`, 30 000 eventos, mediana de 3.

| leitura | antes | depois | ganho |
|---|---|---|---|
| `getOperationalUnits` | 454,7 ms | 316,0 ms | 1,44x |
| `getOperationalUnitsWithStats(CICOPAL)` | 487,0 ms | 396,2 ms | 1,23x |
| `getOperationalStats()` | 630,5 ms | 465,2 ms | 1,36x |
| `getOperationalStats(100000 CICOPAL GO)` | 671,0 ms | 115,7 ms | 5,80x |
| `countAtivosByTenant(CICOPAL)` | 797,9 ms | 97,7 ms | 8,17x |
| `linhas da unidade 100000` | 420,3 ms | 64,6 ms | **6,51x** |

A linha da unidade é a única que mudou de código nesta medição: passa a descer
pelo índice `_pCod`/`_pUnid` (v18) em vez de ler as linhas do contrato. As
outras cinco são as leituras do #383 e do #384; os milissegundos absolutos sobem
com a carga da máquina, por isso conta o par antes/depois de cada linha.

Os números das duas leituras foram iguais nas seis linhas. A ordem da lista de
unidades difere de propósito: o contrato vem primeiro, a carga antiga depois.

Uma segunda execução no mesmo dia: 436,9 → 316,0 ms (1,38x), 483,7 → 380,9 ms
(1,27x), 683,2 → 448,9 ms (1,52x), 629,8 → 136,0 ms (4,63x), 739,0 → 102,1 ms
(7,24x) e 461,5 → 64,7 ms (7,14x).

## Medição de 2026-12-14, antes do índice da unidade

50 000 linhas em `local_assets` e em `ativos`, 30 000 eventos, mediana de 3.

| leitura | antes | depois | ganho |
|---|---|---|---|
| `getOperationalUnits` | 387,1 ms | 288,2 ms | 1,34x |
| `getOperationalUnitsWithStats(CICOPAL)` | 423,3 ms | 339,4 ms | 1,25x |
| `getOperationalStats()` | 541,8 ms | 368,5 ms | 1,47x |
| `getOperationalStats(100000 CICOPAL GO)` | 558,1 ms | 105,9 ms | 5,27x |
| `countAtivosByTenant(CICOPAL)` | 665,4 ms | 93,0 ms | 7,15x |
| `linhas da unidade 100000` | 411,9 ms | 326,7 ms | 1,26x |

Os números das duas leituras foram iguais nas seis linhas. A ordem da lista de
unidades difere de propósito: o contrato vem primeiro, a carga antiga depois.

Uma segunda execução no mesmo dia deu a mesma ordem de grandeza: 365,5 → 288,1 ms
(1,27x), 434,7 → 330,8 ms (1,31x), 530,4 → 365,0 ms (1,45x), 549,0 → 104,6 ms
(5,25x), 675,7 → 89,8 ms (7,52x) e 385,8 → 281,6 ms (1,37x).

Limite: é um desktop com Chromium. Não é o WebView do aparelho; os
milissegundos absolutos do aparelho podem ser outros.
