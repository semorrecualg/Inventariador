import React, { useCallback, useState } from 'react';
import { ListChecks } from 'lucide-react';
import { localDb } from '../services/localDbService';
import {
  avaliarOrigemNoHistorico,
  formatarRelatorioOrigem
} from '../utils/avaliacaoOrigemHistorico';
import { logger } from '../utils/logger';

/**
 * DIAGNÓSTICO DA ORIGEM DO INVENTARIADO — SÓ LEITURA
 * ============================================================================
 * Lê a base local (Dexie) e conta, nos ativos já conferidos, quantos têm no
 * `_history` a prova do ecrã que os conferiu e quantos ficaram sem prova —
 * os que o mapa de calor conta como INVENTÁRIO por contingência. Não grava,
 * não apaga, não envia: é a mesma avaliação do
 * `scripts/avaliar-origem-historico.mjs`, sem precisar de exportar backup.
 */
export const OrigemHistoricoDiagnostico: React.FC = () => {
  const [aCorrer, setACorrer] = useState(false);
  const [linhas, setLinhas] = useState<string[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const avaliar = useCallback(async () => {
    if (aCorrer) return;
    setACorrer(true);
    setErro(null);
    try {
      // `toArray` é leitura pura; a avaliação só conta.
      const ativos = await localDb.assets.toArray();
      setLinhas(formatarRelatorioOrigem(avaliarOrigemNoHistorico(ativos)));
    } catch (e) {
      logger.error('>>> [Origem] Falha ao avaliar o histórico na base local:', e);
      setLinhas(null);
      setErro('Não foi possível ler a base local. Nada foi alterado.');
    } finally {
      setACorrer(false);
    }
  }, [aCorrer]);

  return (
    <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col space-y-3">
      <div className="flex items-center space-x-3">
        <div className="p-3 bg-sky-950/40 text-sky-400 rounded-full border border-sky-900/30">
          <ListChecks className="w-6 h-6" />
        </div>
        <div className="flex-1">
          <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">
            Origem do Inventariado
          </h3>
          <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
            Só leitura: conta os conferidos com prova do ecrã no histórico. Nenhum registo é alterado.
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={aCorrer}
        onClick={() => { void avaliar(); }}
        className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-700 hover:bg-slate-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-600/30"
      >
        <ListChecks size={14} />
        <span>{aCorrer ? '...' : 'AVALIAR ORIGEM (SÓ LEITURA)'}</span>
      </button>

      {erro && (
        <p className="text-[9px] font-bold uppercase text-rose-300">{erro}</p>
      )}

      {linhas && (
        <div className="space-y-1 max-h-52 overflow-y-auto no-scrollbar" data-testid="origem-historico-relatorio">
          {linhas.map((linha, index) => (
            <p key={`origem-${index}`} className="text-[9px] font-mono text-slate-300 break-words">
              {linha}
            </p>
          ))}
          <p className="text-[9px] font-bold uppercase text-amber-300 pt-1">
            «Sem prova» = conferido antes do carimbo existir; o mapa conta estes como INVENTÁRIO.
          </p>
        </div>
      )}
    </div>
  );
};

export default OrigemHistoricoDiagnostico;
