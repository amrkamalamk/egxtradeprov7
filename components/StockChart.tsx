
import React, { useEffect, useRef, useState } from 'react';
import { createChart, ColorType, CrosshairMode, LineStyle, IChartApi, MouseEventParams } from 'lightweight-charts';
import { CandleData } from '../types';
import clsx from 'clsx';
import { Activity, Maximize2, BarChart2, ArrowUpCircle, ArrowDownCircle } from 'lucide-react';

interface StockChartProps {
  data: CandleData[];
}

const StockChart: React.FC<StockChartProps> = ({ data }) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const volProfileRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  
  // Default EMA 9 to true for immediate trend context
  const [showEMA9, setShowEMA9] = useState(true);
  const [showEMA20, setShowEMA20] = useState(false);
  const [showEMA200, setShowEMA200] = useState(false);
  const [showVWAP, setShowVWAP] = useState(false);
  const [showSignals, setShowSignals] = useState(false);
  const [showMACD, setShowMACD] = useState(false);
  const [showVolProfile, setShowVolProfile] = useState(false);

  // Order Flow State
  const [orderFlow, setOrderFlow] = useState<{ delta: number; buyVol: number; sellVol: number; pressure: number } | null>(null);

  // Helper to parse AI time string to timestamp
  const processData = (rawData: CandleData[]) => {
    if (!rawData || rawData.length === 0) return [];
    
    // Helper to convert "HH:MM" to unix timestamp for today
    const getTodayTimestamp = (timeStr: string) => {
      const today = new Date();
      const [hours, minutes] = timeStr.split(':').map(Number);
      today.setHours(hours, minutes, 0, 0);
      return Math.floor(today.getTime() / 1000) as any; // Lightweight charts likes seconds
    };

    return rawData.map(d => {
      let time: any = d.time;
      // Check if simple time string "10:30"
      if (typeof d.time === 'string' && d.time.includes(':') && !d.time.includes('-')) {
         time = getTodayTimestamp(d.time);
      } 
      // Check if date string "2023-10-25"
      else if (typeof d.time === 'string' && d.time.includes('-')) {
         // Lightweight charts accepts 'yyyy-mm-dd' string directly for Daily bars
         time = d.time; 
      }

      return {
        time: time,
        open: d.open,
        high: d.high,
        low: d.low,
        close: d.close,
        volume: d.volume || 0
      };
    }).sort((a, b) => {
       // Sort just in case, mostly for intraday timestamps
       if (typeof a.time === 'number' && typeof b.time === 'number') return a.time - b.time;
       return 0;
    });
  };

  // Calculate EMA (Exponential Moving Average)
  const calculateEMA = (data: any[], period: number) => {
    const k = 2 / (period + 1);
    let emaArray = [];
    
    if (data.length > 0) {
        let ema = data[0].close; 
        
        for (let i = 0; i < data.length; i++) {
            if (i === 0) {
                emaArray.push({ time: data[i].time, value: data[i].close });
            } else {
                ema = (data[i].close * k) + (ema * (1 - k));
                emaArray.push({ time: data[i].time, value: ema });
            }
        }
    }
    return emaArray;
  };

  // Calculate MACD (12, 26, 9)
  const calculateMACD = (data: any[]) => {
    const ema12 = calculateEMA(data, 12);
    const ema26 = calculateEMA(data, 26);
    const macdLine = [];
    
    // EMA arrays are aligned with data index
    for (let i = 0; i < data.length; i++) {
      const val12 = ema12[i]?.value || 0;
      const val26 = ema26[i]?.value || 0;
      macdLine.push({ time: data[i].time, value: val12 - val26 });
    }

    // Signal Line is EMA(9) of MACD Line
    const k = 2 / (9 + 1);
    const signalLine = [];
    const histogram = [];
    
    if (macdLine.length > 0) {
        let signal = macdLine[0].value;

        for (let i = 0; i < macdLine.length; i++) {
            if (i === 0) {
                signalLine.push({ time: macdLine[i].time, value: signal });
            } else {
                signal = (macdLine[i].value * k) + (signal * (1 - k));
                signalLine.push({ time: macdLine[i].time, value: signal });
            }
            
            const histValue = macdLine[i].value - signal;
            histogram.push({ 
                time: macdLine[i].time, 
                value: histValue,
                color: histValue >= 0 ? '#22c55e' : '#ef4444'
            });
        }
    }

    return { macdLine, signalLine, histogram };
  };

  // VWAP Calculation
  const calculateVWAP = (processedData: any[]) => {
    let cumTPV = 0;
    let cumVol = 0;
    const result: { time: any, value: number }[] = [];

    for (let i = 0; i < processedData.length; i++) {
      const item = processedData[i];
      if (item.volume) {
        const tp = (item.high + item.low + item.close) / 3;
        cumTPV += tp * item.volume;
        cumVol += item.volume;
        result.push({ time: item.time, value: cumTPV / cumVol });
      }
    }
    return result;
  };

  // Calculate Signals (EMA Crossovers)
  const calculateSignals = (processedData: any[], fastMA: any[], slowMA: any[]) => {
     const signals: { time: any, position: 'aboveBar' | 'belowBar', color: string, shape: 'arrowUp' | 'arrowDown', text: string }[] = [];
     
     for (let i = 1; i < fastMA.length; i++) {
        const currFast = fastMA[i];
        const prevFast = fastMA[i-1];
        
        const currSlow = slowMA.find(d => d.time === currFast.time);
        const prevSlow = slowMA.find(d => d.time === prevFast.time);
        
        if (currSlow && prevSlow) {
           if (prevFast.value <= prevSlow.value && currFast.value > currSlow.value) {
              signals.push({
                 time: currFast.time,
                 position: 'belowBar',
                 color: '#10b981',
                 shape: 'arrowUp',
                 text: 'BUY'
              });
           }
           else if (prevFast.value >= prevSlow.value && currFast.value < currSlow.value) {
              signals.push({
                 time: currFast.time,
                 position: 'aboveBar',
                 color: '#f43f5e',
                 shape: 'arrowDown',
                 text: 'SELL'
              });
           }
        }
     }
     return signals;
  }

  // Calculate Volume Profile
  const calculateVolumeProfile = (processedData: any[]) => {
     if (processedData.length === 0) return { buckets: [], minPrice: 0, step: 0, maxVol: 0 };

     let minPrice = processedData[0].low;
     let maxPrice = processedData[0].high;

     processedData.forEach(d => {
        if (d.low < minPrice) minPrice = d.low;
        if (d.high > maxPrice) maxPrice = d.high;
     });

     const bucketsCount = 24;
     const step = (maxPrice - minPrice) / bucketsCount;
     const buckets = new Array(bucketsCount).fill(0);

     processedData.forEach(d => {
        if (!d.volume) return;
        // Assign volume to the bucket of the close price
        const bucketIndex = Math.min(
           bucketsCount - 1, 
           Math.max(0, Math.floor((d.close - minPrice) / step))
        );
        buckets[bucketIndex] += d.volume;
     });

     return { 
         buckets, 
         minPrice, 
         step,
         maxVol: Math.max(...buckets) 
     };
  };

  // Calculate Order Flow / Pressure
  const calculateOrderFlow = (processedData: any[]) => {
    if (processedData.length === 0) return null;
    
    let buyVol = 0;
    let sellVol = 0;
    let high = -Infinity;
    let low = Infinity;

    processedData.forEach(d => {
        if (d.high > high) high = d.high;
        if (d.low < low) low = d.low;
        
        // Proxy: Close >= Open is Buyer Dominance, Close < Open is Seller Dominance
        if (d.close >= d.open) {
            buyVol += d.volume;
        } else {
            sellVol += d.volume;
        }
    });

    const lastPrice = processedData[processedData.length - 1].close;
    // Position in range (0 to 1)
    const range = high - low;
    const pressure = range === 0 ? 0.5 : (lastPrice - low) / range;

    return {
        delta: buyVol - sellVol,
        buyVol,
        sellVol,
        pressure: pressure * 100 // Percentage
    };
  };

  useEffect(() => {
    if (!chartContainerRef.current || data.length === 0) return;

    const processed = processData(data);
    
    // Calculate Indicators
    const ema9Data = calculateEMA(processed, 9);
    const ema20Data = calculateEMA(processed, 20);
    const ema200Data = calculateEMA(processed, 200);
    const vwapData = calculateVWAP(processed);
    const macdData = calculateMACD(processed);
    
    // Signals
    const signalData = calculateSignals(processed, ema9Data, ema20Data);

    // Volume Profile Data
    const volProfileData = calculateVolumeProfile(processed);
    
    // Order Flow Data
    const flow = calculateOrderFlow(processed);
    setOrderFlow(flow);

    // Initialize Chart
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0f172a' }, // Slate 900
        textColor: '#94a3b8', // Slate 400
      },
      grid: {
        vertLines: { color: '#1e293b' }, // Slate 800
        horzLines: { color: '#1e293b' },
      },
      width: chartContainerRef.current.clientWidth,
      height: 400,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#334155',
      },
      rightPriceScale: {
        borderColor: '#334155',
        visible: true,
      },
      leftPriceScale: {
        borderColor: '#334155',
        visible: showMACD, // Only show left axis if MACD is on
        scaleMargins: {
            top: 0.8,
            bottom: 0,
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          width: 1,
          color: '#475569',
          style: LineStyle.Dashed,
        },
        horzLine: {
          width: 1,
          color: '#475569',
          style: LineStyle.Dashed,
        },
      },
    });

    // Add Candlestick Series
    const candlestickSeries = chart.addCandlestickSeries({
      upColor: '#10b981', // Emerald 500
      downColor: '#f43f5e', // Rose 500
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    });
    candlestickSeries.setData(processed);

    // Add Volume Series (Histogram)
    const volumeSeries = chart.addHistogramSeries({
      color: '#3b82f6', // Blue 500
      priceFormat: {
        type: 'volume',
      },
      priceScaleId: '', // Overlay mode
    });
    volumeSeries.priceScale().applyOptions({
        scaleMargins: {
            top: 0.8, 
            bottom: 0,
        },
    });
    
    const volumeData = processed.map(d => ({
        time: d.time,
        value: d.volume || 0,
        color: (d.close >= d.open) ? 'rgba(16, 185, 129, 0.3)' : 'rgba(244, 63, 94, 0.3)'
    }));
    volumeSeries.setData(volumeData);

    // Add Indicators
    if (showEMA9) {
      const lineSeries = chart.addLineSeries({ color: '#3b82f6', lineWidth: 2, title: 'EMA 9' });
      lineSeries.setData(ema9Data);
    }
    if (showEMA20) {
      const lineSeries = chart.addLineSeries({ color: '#f59e0b', lineWidth: 2, title: 'EMA 20' });
      lineSeries.setData(ema20Data);
    }
    if (showEMA200) {
      const lineSeries = chart.addLineSeries({ color: '#8b5cf6', lineWidth: 2, title: 'EMA 200' });
      lineSeries.setData(ema200Data);
    }
    if (showVWAP) {
      const lineSeries = chart.addLineSeries({ color: '#ec4899', lineWidth: 2, lineStyle: LineStyle.Dashed, title: 'VWAP' });
      lineSeries.setData(vwapData);
    }

    // Add MACD
    if (showMACD) {
       const macdSeries = chart.addLineSeries({ 
           color: '#3b82f6', 
           lineWidth: 1, 
           priceScaleId: 'left',
           title: 'MACD'
       });
       macdSeries.setData(macdData.macdLine);

       const signalSeries = chart.addLineSeries({ 
           color: '#f97316', 
           lineWidth: 1, 
           priceScaleId: 'left',
           title: 'Signal'
       });
       signalSeries.setData(macdData.signalLine);
       
       const histogramSeries = chart.addHistogramSeries({
           priceScaleId: 'left',
           title: 'Hist'
       });
       histogramSeries.setData(macdData.histogram);
    }

    // Add Signals
    if (showSignals) {
        candlestickSeries.setMarkers(signalData as any);
    }

    // --- Volume Profile Renderer ---
    // We use an imperative update approach for the HTML overlay to sync with chart
    const updateVolumeProfile = () => {
       if (!volProfileRef.current || !showVolProfile || volProfileData.buckets.length === 0) {
           if (volProfileRef.current) volProfileRef.current.innerHTML = '';
           return;
       }

       const { buckets, minPrice, step, maxVol } = volProfileData;
       let html = '';
       
       buckets.forEach((vol: number, i: number) => {
           if (vol === 0) return;
           
           const priceLow = minPrice + (i * step);
           const priceHigh = minPrice + ((i + 1) * step);
           
           const coordinateHigh = candlestickSeries.priceToCoordinate(priceHigh);
           const coordinateLow = candlestickSeries.priceToCoordinate(priceLow);
           
           // Lightweight charts returns null if off screen, but we want to draw if visible
           if (coordinateHigh === null && coordinateLow === null) return;

           // Handle edge cases where coordinates might be null (partially off screen)
           // priceToCoordinate returns Y coordinate (inverted: higher price = lower Y value)
           // So coordinateHigh (higher price) is SMALLER than coordinateLow
           
           // Safe coordinate getter
           const safeY = (price: number) => {
               const coord = candlestickSeries.priceToCoordinate(price);
               return coord !== null ? coord : -1000; // Off screen
           };
           
           const top = safeY(priceHigh);
           const bottom = safeY(priceLow);
           const height = Math.abs(bottom - top);
           const widthPercent = (vol / maxVol) * 40; // Max 40% width
           
           // Determine if this is the Point of Control (POC)
           const isPOC = vol === maxVol;
           const color = isPOC ? 'rgba(234, 179, 8, 0.4)' : 'rgba(59, 130, 246, 0.15)';
           const border = isPOC ? '1px solid rgba(234, 179, 8, 0.8)' : 'none';

           if (height > 0 && top > -100 && top < 450) { // Basic bounds check
               html += `
                  <div style="
                    position: absolute;
                    left: 0;
                    top: ${top}px;
                    height: ${height}px;
                    width: ${widthPercent}%;
                    background: ${color};
                    border-right: ${border};
                    z-index: 10;
                    pointer-events: none;
                  "></div>
               `;
           }
       });
       volProfileRef.current.innerHTML = html;
    };

    // Hook into chart updates
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
        updateVolumeProfile();
    });
    
    // Initial draw
    setTimeout(updateVolumeProfile, 100);

    // --- REFINED TOOLTIP LOGIC ---
    chart.subscribeCrosshairMove((param: MouseEventParams) => {
        if (
            param.point === undefined ||
            !param.time ||
            param.point.x < 0 ||
            param.point.x > chartContainerRef.current!.clientWidth ||
            param.point.y < 0 ||
            param.point.y > chartContainerRef.current!.clientHeight
        ) {
            if (tooltipRef.current) {
                tooltipRef.current.style.display = 'none';
            }
        } else {
            if (tooltipRef.current && chartContainerRef.current) {
                tooltipRef.current.style.display = 'block';
                
                const data = param.seriesData.get(candlestickSeries) as any;
                const volData = param.seriesData.get(volumeSeries) as any;
                
                if (data) {
                    const containerWidth = chartContainerRef.current.clientWidth;
                    const containerHeight = chartContainerRef.current.clientHeight;
                    const tooltipWidth = 180; 
                    const tooltipHeight = 140; 
                    const margin = 16;

                    let left = param.point.x + margin;
                    let top = param.point.y + margin;
                    
                    if (left + tooltipWidth > containerWidth) {
                        left = param.point.x - tooltipWidth - margin;
                    }
                    if (top + tooltipHeight > containerHeight) {
                        top = param.point.y - tooltipHeight - margin;
                    }

                    left = Math.max(margin, left);
                    top = Math.max(margin, top);

                    tooltipRef.current.style.left = `${left}px`;
                    tooltipRef.current.style.top = `${top}px`;
                    
                    const volumeVal = volData ? (volData.value >= 1000000 ? (volData.value/1000000).toFixed(2) + 'M' : (volData.value >= 1000 ? (volData.value/1000).toFixed(2) + 'K' : volData.value)) : 'N/A';
                    const isGreen = data.close >= data.open;
                    const color = isGreen ? '#34d399' : '#f43f5e'; 
                    const percentChange = ((data.close - data.open) / data.open) * 100;
                    
                    let dateStr = '';
                    if (typeof data.time === 'number') {
                        const d = new Date(data.time * 1000);
                        dateStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    } else {
                        dateStr = String(data.time);
                    }

                    tooltipRef.current.innerHTML = `
                        <div class="flex flex-col gap-2">
                            <div class="flex items-center justify-between border-b border-slate-700 pb-1 mb-1">
                                <span class="text-slate-300 font-bold text-sm">${dateStr}</span>
                                <span class="text-xs font-mono font-bold" style="color: ${color}">
                                    ${percentChange > 0 ? '+' : ''}${percentChange.toFixed(2)}%
                                </span>
                            </div>
                            <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs font-mono">
                                <span class="text-slate-500">Open</span>
                                <span class="text-slate-200 text-right">${data.open.toFixed(2)}</span>
                                
                                <span class="text-slate-500">High</span>
                                <span class="text-emerald-400 text-right">${data.high.toFixed(2)}</span>
                                
                                <span class="text-slate-500">Low</span>
                                <span class="text-rose-400 text-right">${data.low.toFixed(2)}</span>
                                
                                <span class="text-slate-500">Close</span>
                                <span class="text-right font-bold" style="color: ${color}">${data.close.toFixed(2)}</span>
                            </div>
                            <div class="flex items-center justify-between pt-1 border-t border-slate-700/50">
                                <span class="text-[10px] text-slate-500 uppercase tracking-wider">Vol</span>
                                <span class="text-blue-400 font-mono text-xs font-bold">${volumeVal}</span>
                            </div>
                        </div>
                    `;
                }
            }
        }
    });

    chart.timeScale().fitContent();
    chartRef.current = chart;

    const handleResize = () => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth });
        updateVolumeProfile();
      }
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, [data, showEMA9, showEMA20, showEMA200, showVWAP, showSignals, showMACD, showVolProfile]);

  const ToggleButton = ({ label, color, active, onClick }: any) => (
    <button
      onClick={onClick}
      className={clsx(
        "text-[10px] px-2 py-1 rounded-md border transition-all flex items-center gap-1.5",
        active 
          ? "bg-slate-800 text-white border-slate-600" 
          : "bg-transparent text-slate-500 border-transparent hover:bg-slate-800/50"
      )}
    >
      <div className={clsx("w-2 h-2 rounded-full", active ? "opacity-100" : "opacity-30")} style={{ backgroundColor: color }}></div>
      {label}
    </button>
  );

  return (
    <div className="w-full bg-slate-900/50 rounded-xl p-4 border border-slate-700/50 relative">
      <div className="flex flex-wrap justify-between items-center mb-4 gap-4">
        <h3 className="text-xs font-medium text-slate-400 uppercase tracking-wider flex items-center gap-2">
          <Activity className="w-4 h-4" />
          Pro Chart
        </h3>
        
        <div className="flex flex-wrap items-center gap-1 bg-slate-900 p-1 rounded-lg border border-slate-800">
          <ToggleButton label="EMA 9" color="#3b82f6" active={showEMA9} onClick={() => setShowEMA9(!showEMA9)} />
          <ToggleButton label="EMA 20" color="#f59e0b" active={showEMA20} onClick={() => setShowEMA20(!showEMA20)} />
          <ToggleButton label="EMA 200" color="#8b5cf6" active={showEMA200} onClick={() => setShowEMA200(!showEMA200)} />
          <ToggleButton label="VWAP" color="#ec4899" active={showVWAP} onClick={() => setShowVWAP(!showVWAP)} />
          <ToggleButton label="MACD" color="#22c55e" active={showMACD} onClick={() => setShowMACD(!showMACD)} />
          
          <button
             onClick={() => setShowVolProfile(!showVolProfile)}
             className={clsx(
               "text-[10px] px-2 py-1 rounded-md border transition-all ml-1 flex items-center gap-1",
               showVolProfile ? "bg-blue-600/20 text-blue-400 border-blue-600/50" : "text-slate-500 border-transparent hover:bg-slate-800"
             )}
          >
             <BarChart2 className="w-2.5 h-2.5" /> Vol Profile
          </button>

          <button
             onClick={() => setShowSignals(!showSignals)}
             className={clsx(
               "text-[10px] px-2 py-1 rounded-md border transition-all ml-1",
               showSignals ? "bg-blue-600/20 text-blue-400 border-blue-600/50" : "text-slate-500 border-transparent hover:bg-slate-800"
             )}
          >
             Signals
          </button>
        </div>
      </div>

      <div className="relative">
        <div ref={chartContainerRef} className="w-full h-[400px] relative group cursor-crosshair z-0" />
        {/* Volume Profile Overlay */}
        <div ref={volProfileRef} className="absolute inset-0 pointer-events-none z-10 overflow-hidden" />
        
        {/* Order Flow / Pressure Widget */}
        {orderFlow && (
            <div className="absolute top-4 left-4 z-20 pointer-events-none flex flex-col gap-2 animate-in fade-in">
                <div className="bg-slate-900/80 backdrop-blur-sm border border-slate-700/50 rounded-lg p-2 shadow-lg">
                    <div className="text-[9px] text-slate-500 uppercase tracking-wider mb-1">Vol Delta</div>
                    <div className={clsx(
                        "text-sm font-mono font-bold flex items-center gap-1",
                        orderFlow.delta > 0 ? "text-emerald-400" : "text-rose-400"
                    )}>
                        {orderFlow.delta > 0 ? <ArrowUpCircle className="w-3 h-3" /> : <ArrowDownCircle className="w-3 h-3" />}
                        {Math.abs(orderFlow.delta).toLocaleString()}
                    </div>
                </div>
                <div className="bg-slate-900/80 backdrop-blur-sm border border-slate-700/50 rounded-lg p-2 shadow-lg">
                    <div className="text-[9px] text-slate-500 uppercase tracking-wider mb-1">Pressure</div>
                    <div className="w-16 h-1.5 bg-slate-800 rounded-full overflow-hidden mb-1">
                        <div 
                            className={clsx("h-full transition-all", orderFlow.pressure > 50 ? "bg-emerald-500" : "bg-rose-500")}
                            style={{ width: `${orderFlow.pressure}%` }}
                        />
                    </div>
                    <div className="text-[10px] text-slate-300 text-right font-mono">
                        {orderFlow.pressure.toFixed(0)}% {orderFlow.pressure > 50 ? 'Bull' : 'Bear'}
                    </div>
                </div>
            </div>
        )}
      </div>
      
      {/* Tooltip Element */}
      <div 
        ref={tooltipRef}
        className="absolute hidden bg-slate-800/95 border border-slate-600/50 rounded-lg p-3 shadow-2xl z-50 pointer-events-none backdrop-blur-md min-w-[180px] select-none transition-opacity duration-75"
        style={{ top: 0, left: 0 }}
      >
        {/* Content injected by JS */}
      </div>

      <div className="mt-2 flex justify-between items-center text-[10px] text-slate-500">
         <span>TradingView Lightweight Charts™</span>
         <span className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
           <Maximize2 className="w-3 h-3" /> Double-tap to fit
         </span>
      </div>
    </div>
  );
};

export default StockChart;
