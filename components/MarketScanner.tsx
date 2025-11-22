
import React, { useState, useEffect, useRef } from 'react';
import { Loader2, Target, RefreshCw, Clock, LineChart, AlertTriangle, Bell, Calculator } from 'lucide-react';
import { getTradingPicks } from '../services/geminiService';
import { AnalysisResultData, PriceAlert, AlertType } from '../types';
import clsx from 'clsx';

interface MarketScannerProps {
  alerts: PriceAlert[];
  onAddAlert: (symbol: string, price: number, condition: 'above' | 'below', type: AlertType) => void;
  onRemoveAlert: (id: string) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onViewChart?: (symbol: string) => void;
}

const MarketScanner: React.FC<MarketScannerProps> = ({ alerts, onAddAlert, onRemoveAlert, onRefresh, isRefreshing = false, onViewChart }) => {
  const [data, setData] = useState<AnalysisResultData | null>(null);
  const [loading, setLoading] = useState(true);
  const refreshInterval = useRef<any>(null);

  const fetchPicks = async () => {
    setLoading(true);
    try {
      const result = await getTradingPicks();
      setData(result);
    } catch (e) {
      console.error("Trading picks error", e);
    } finally {
      setLoading(false);
    }
  };

  const refreshAll = () => {
    fetchPicks();
    if (onRefresh) onRefresh();
  };

  useEffect(() => {
    refreshAll();
    refreshInterval.current = setInterval(() => {
      refreshAll();
    }, 300000); // 5 minutes

    return () => {
      if (refreshInterval.current) clearInterval(refreshInterval.current);
    };
  }, []);

  const handleToggleAlert = (symbol: string, targetPriceStr: string, currentPriceStr: string, type: AlertType) => {
    const targetPrice = parseFloat(targetPriceStr);
    const currentPrice = parseFloat(currentPriceStr);

    if (isNaN(targetPrice)) return;

    let condition: 'above' | 'below' = 'above';
    
    if (type === 'ENTRY') {
      condition = !isNaN(currentPrice) && targetPrice < currentPrice ? 'below' : 'below';
    } else if (type === 'EXIT') {
      condition = 'above';
    } else if (type === 'STOP_LOSS') {
      condition = 'below';
    }

    const existingAlert = alerts.find(a => 
       a.symbol === symbol && 
       Math.abs(a.targetPrice - targetPrice) < 0.01 && 
       a.condition === condition
    );

    if (existingAlert) {
       onRemoveAlert(existingAlert.id);
    } else {
       onAddAlert(symbol, targetPrice, condition, type);
    }
  };

  const isAlertActive = (symbol: string, priceStr: string) => {
      const targetPrice = parseFloat(priceStr);
      if (isNaN(targetPrice)) return false;
      return alerts.some(a => a.symbol === symbol && Math.abs(a.targetPrice - targetPrice) < 0.01);
  };

  const parseJsonData = (result: AnalysisResultData | null) => {
    if (!result) return [];
    const jsonMatch = result.text.match(/\[[\s\S]*\]/)?.[0];
    if (jsonMatch) {
       try {
         return JSON.parse(jsonMatch);
       } catch (e) { return []; }
    }
    return [];
  };

  const calculateRR = (entryStr: string, targetStr: string, stopStr: string) => {
      const entry = parseFloat(entryStr);
      const target = parseFloat(targetStr);
      const stop = parseFloat(stopStr);
      
      if (isNaN(entry) || isNaN(target) || isNaN(stop)) return null;
      
      const profit = Math.abs(target - entry);
      const risk = Math.abs(entry - stop);
      
      if (risk === 0) return 0;
      return (profit / risk).toFixed(1);
  };

  const renderTradingPicks = () => {
    if (loading) {
      return (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="h-64 bg-slate-800/30 rounded-xl animate-pulse"></div>
          ))}
        </div>
      );
    }

    const items = parseJsonData(data);

    if (items.length === 0) {
        return (
            <div className="mb-8">
                <div className="bg-slate-800/30 border border-slate-700/50 rounded-xl p-8 flex flex-col items-center justify-center text-slate-500 text-sm gap-3">
                    <AlertTriangle className="w-8 h-8 opacity-20" />
                    <span>No trading picks found or API busy.</span>
                    <button onClick={fetchPicks} className="text-blue-400 text-xs hover:underline flex items-center gap-1">
                       <RefreshCw className="w-3 h-3" /> Retry Scan
                    </button>
                </div>
            </div>
        );
    }

    return (
      <div className="mb-8 animate-in fade-in slide-in-from-bottom-4">
         <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {items.map((item: any, idx: number) => {
                const rrRatio = calculateRR(item.entry, item.target, item.stopLoss);
                
                return (
                <div key={idx} className="bg-slate-800/50 border border-slate-700 rounded-xl p-6 flex flex-col hover:bg-slate-800 transition-all group shadow-lg relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:opacity-10 transition-opacity">
                        <Target className="w-24 h-24 text-blue-500" />
                    </div>
                    
                    <div className="flex justify-between items-start mb-4 relative z-10">
                        <div>
                            <h3 className="text-2xl font-bold text-white group-hover:text-blue-400 transition-colors">{item.symbol}</h3>
                            <div className="flex items-center gap-2">
                                <span className="text-xs text-slate-500 uppercase tracking-wider">Last Close:</span>
                                <span className="text-sm font-mono text-slate-300">{item.price || "N/A"}</span>
                            </div>
                        </div>
                        <div className="flex flex-col items-end gap-2">
                            {onViewChart && (
                                <button 
                                    onClick={() => onViewChart(item.symbol)}
                                    className="bg-blue-600 hover:bg-blue-500 text-white p-1.5 rounded-lg shadow-lg shadow-blue-600/20 transition-all"
                                    title="View Chart"
                                >
                                    <LineChart className="w-4 h-4" />
                                </button>
                            )}
                            {rrRatio && (
                                <div className="flex items-center gap-1 bg-slate-900/80 px-2 py-1 rounded-md border border-slate-700/50" title="Risk/Reward Ratio">
                                    <Calculator className="w-3 h-3 text-slate-400" />
                                    <span className={clsx(
                                        "text-xs font-mono font-bold",
                                        parseFloat(rrRatio) >= 2 ? "text-emerald-400" : "text-amber-400"
                                    )}>1:{rrRatio}</span>
                                </div>
                            )}
                        </div>
                    </div>
                    
                    {item.analysis && (
                      <div className="flex-grow space-y-4 mb-6 relative z-10">
                          <div className="bg-slate-900/50 p-3 rounded-lg border border-slate-700/30">
                              <p className="text-xs text-slate-300 leading-relaxed line-clamp-3">{item.analysis}</p>
                          </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 relative z-10 mt-auto">
                        {/* ENTRY */}
                        <div className="bg-slate-900/80 p-3 rounded-lg border border-slate-700/50 text-center relative">
                            <div className="text-[9px] uppercase text-slate-500 font-bold mb-1">Entry</div>
                            <div className="text-emerald-400 font-mono font-bold text-sm">{item.entry}</div>
                            <button 
                                onClick={() => handleToggleAlert(item.symbol, item.entry, item.price, 'ENTRY')}
                                className={clsx(
                                    "mt-2 mx-auto p-1.5 rounded-full transition-all flex items-center justify-center",
                                    isAlertActive(item.symbol, item.entry) 
                                    ? "text-emerald-500 bg-emerald-500/20" 
                                    : "text-slate-500 hover:text-emerald-400 hover:bg-emerald-400/10"
                                )}
                            >
                                {isAlertActive(item.symbol, item.entry) ? <Bell className="w-3 h-3 fill-current" /> : <Bell className="w-3 h-3" />}
                            </button>
                        </div>

                        {/* EXIT */}
                        <div className="bg-slate-900/80 p-3 rounded-lg border border-slate-700/50 text-center relative overflow-hidden">
                            <div className="absolute top-0 left-0 w-full h-0.5 bg-blue-500"></div>
                            <div className="text-[9px] uppercase text-slate-500 font-bold mb-1">Target</div>
                            <div className="text-blue-400 font-mono font-bold text-sm">{item.target}</div>
                            <button 
                                onClick={() => handleToggleAlert(item.symbol, item.target, item.price, 'EXIT')}
                                className={clsx(
                                    "mt-2 mx-auto p-1.5 rounded-full transition-all flex items-center justify-center",
                                    isAlertActive(item.symbol, item.target) 
                                    ? "text-blue-500 bg-blue-500/20" 
                                    : "text-slate-500 hover:text-blue-400 hover:bg-blue-400/10"
                                )}
                            >
                                {isAlertActive(item.symbol, item.target) ? <Bell className="w-3 h-3 fill-current" /> : <Bell className="w-3 h-3" />}
                            </button>
                        </div>

                        {/* STOP LOSS */}
                        <div className="bg-slate-900/80 p-3 rounded-lg border border-slate-700/50 text-center relative">
                            <div className="text-[9px] uppercase text-slate-500 font-bold mb-1">Stop</div>
                            <div className="text-rose-400 font-mono font-bold text-sm">{item.stopLoss}</div>
                            <button 
                                onClick={() => handleToggleAlert(item.symbol, item.stopLoss, item.price, 'STOP_LOSS')}
                                className={clsx(
                                    "mt-2 mx-auto p-1.5 rounded-full transition-all flex items-center justify-center",
                                    isAlertActive(item.symbol, item.stopLoss) 
                                    ? "text-rose-500 bg-rose-500/20" 
                                    : "text-slate-500 hover:text-rose-400 hover:bg-rose-400/10"
                                )}
                            >
                                {isAlertActive(item.symbol, item.stopLoss) ? <Bell className="w-3 h-3 fill-current" /> : <Bell className="w-3 h-3" />}
                            </button>
                        </div>
                    </div>
                </div>
            )})}
         </div>
      </div>
    );
  };

  const isAnyLoading = loading || isRefreshing;

  return (
    <div className="w-full">
       <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-2xl font-bold text-white">Live Market Pulse</h2>
            <p className="text-sm text-slate-400 flex items-center gap-2">
               <Clock className="w-3 h-3" /> 
               Auto-refreshes every 5 mins
            </p>
          </div>
          <button 
            onClick={refreshAll} 
            disabled={isAnyLoading}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-3 py-2 rounded-lg text-sm transition-colors border border-slate-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RefreshCw className={clsx("w-4 h-4", isAnyLoading && "animate-spin")} />
            Refresh Now
          </button>
      </div>

      <div className="flex items-center gap-2 mb-4 text-blue-400 font-bold uppercase tracking-wider text-sm">
         <Target className="w-4 h-4" /> Today's 5 Trading/Scalping Picks
      </div>
      {renderTradingPicks()}

    </div>
  );
};

export default MarketScanner;
