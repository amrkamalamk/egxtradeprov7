
import { GoogleGenAI } from "@google/genai";
import { AnalysisResultData, WatchlistItem, CandleData, ChatMessage, HotPick, NewsItem, OTCStock } from "../types";

// --- Caching Constants ---
const CACHE_DURATIONS = {
  HOT_PICK: 60 * 60 * 1000,   // 60 minutes (Save quota)
  PICKS: 60 * 60 * 1000,      // 60 minutes (Save quota)
  FORECAST: 60 * 60 * 1000,   // 60 minutes
  WATCHLIST: 5 * 60 * 1000,   // 5 minutes (Prevents draining quota on auto-refresh)
  CHART: 15 * 60 * 1000,      // 15 minutes
  OTC: 24 * 60 * 60 * 1000    // 24 Hours
};

// --- Usage Tracking Helper ---
const trackApiUsage = () => {
  try {
    const today = new Date().toDateString();
    const savedDate = localStorage.getItem('egx_quota_date');
    let count = parseInt(localStorage.getItem('egx_quota_count') || '0');

    // Reset if new day
    if (savedDate !== today) {
      count = 0;
      localStorage.setItem('egx_quota_date', today);
    }

    count++;
    localStorage.setItem('egx_quota_count', count.toString());

    // Notify UI
    window.dispatchEvent(new CustomEvent('quota-update', { detail: count }));
  } catch (e) {
    // Ignore storage errors
  }
};

// --- Cache Helpers ---
const getCachedData = (key: string, duration: number) => {
  try {
    const item = localStorage.getItem(key);
    if (!item) return null;
    
    const parsed = JSON.parse(item);
    const age = Date.now() - parsed.timestamp;
    
    if (age < duration) {
      return parsed.data;
    }
    return null;
  } catch (e) {
    return null;
  }
};

const setCachedData = (key: string, data: any) => {
  try {
    const payload = JSON.stringify({
      data,
      timestamp: Date.now()
    });
    localStorage.setItem(key, payload);
  } catch (e) {
    // Ignore storage full errors
  }
};

// --- Simple Queue System ---
class RequestQueue {
  private queue: Array<() => Promise<any>> = [];
  private isProcessing = false;
  private delayMs = 4000; // 4 seconds delay (Strictly under 15 RPM limit)

  add<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const result = await fn();
          // Track usage on success
          trackApiUsage();
          resolve(result);
        } catch (e) {
          console.warn("API Request Warning:", e);
          // We resolve with a safe fallback instead of rejecting to prevent UI crashes
          resolve(null as any); 
        }
      });
      this.process();
    });
  }

  private async process() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    while (this.queue.length > 0) {
      const task = this.queue.shift();
      if (task) {
        await task();
        await new Promise(r => setTimeout(r, this.delayMs));
      }
    }

    this.isProcessing = false;
  }
}

const requestQueue = new RequestQueue();

// --- API INSTANCE HELPER ---
const getAI = () => new GoogleGenAI({ apiKey: process.env.API_KEY });

// Use Standard Flash Model
const MODEL_ID = 'gemini-2.5-flash';

// --- TIME SLOTTING HELPER (FOR SYNC) ---
// Rounds time to nearest 10 minutes using UTC to ensure strict consistency across devices/timezones
const getNowStr = () => {
  const date = new Date();
  const minutes = date.getUTCMinutes();
  const roundedMinutes = Math.floor(minutes / 10) * 10;
  date.setUTCMinutes(roundedMinutes);
  date.setUTCSeconds(0);
  // Return strict ISO string (e.g., 2023-10-27T10:20:00.000Z)
  return date.toISOString(); 
};

// Helper to clean symbol names (remove .CA suffix)
const cleanTicker = (symbol: string) => {
  if (!symbol) return symbol;
  // Aggressively strip suffixes and trim
  return symbol.toUpperCase().replace('.CA', '').replace('.EGS', '').trim();
};

// --- INDIVIDUAL SERVICES ---

export const predictIndexForecast = async (): Promise<AnalysisResultData> => {
  const CACHE_KEY = 'EGX_FORECAST_V17_MERGED'; 
  const cached = getCachedData(CACHE_KEY, CACHE_DURATIONS.FORECAST);
  if (cached) return cached;

  return requestQueue.add(async () => {
    try {
       const ai = getAI();
       const response = await ai.models.generateContent({
         model: MODEL_ID,
         contents: `Date: ${getNowStr()}. Analyze EGX30 index sentiment. Search for "EGX30 price investing.com". Provide brief summary & key levels.`,
         config: { tools: [{ googleSearch: {} }], temperature: 0.0 } // Low temp for consistency
       });
       const result = {
         text: response.text || "Forecast unavailable.",
         sentimentScore: 50,
         timestamp: Date.now()
       };
       setCachedData(CACHE_KEY, result);
       return result;
    } catch (e) {
       return { text: "Market Forecast unavailable.", sentimentScore: 50, timestamp: Date.now() };
    }
  });
};

export const getHotStockPick = async (): Promise<HotPick | null> => {
  const CACHE_KEY = 'EGX_HOTPICK_V17_MERGED';
  const cached = getCachedData(CACHE_KEY, CACHE_DURATIONS.HOT_PICK);
  if (cached) return cached;

  return requestQueue.add(async () => {
      try {
        const ai = getAI();
        const response = await ai.models.generateContent({
            model: MODEL_ID,
            contents: `Date: ${getNowStr()}. USE GOOGLE SEARCH (Source: Investing.com Egypt) to find the single MOST ACTIVE stock on EGX30.
            JSON format: { "symbol": "XYZ", "currentPrice": "10.0", "entry": "9.8", "target": "10.5", "stopLoss": "9.5", "reason": "brief" }
            CRITICAL: Prices MUST be numbers. Remove ".CA" from symbol.
            CALCULATION RULE: Entry = Price * 0.99. Target = Price * 1.02. Stop = Price * 0.97.`,
            config: { tools: [{ googleSearch: {} }], temperature: 0.0 }
        });
        const text = response.text || "{}";
        const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
        const data = JSON.parse(jsonStr);
        
        if (data.symbol && data.currentPrice && data.currentPrice !== "---") {
            data.symbol = cleanTicker(data.symbol);
            setCachedData(CACHE_KEY, data);
            return data;
        }
        return null;
      } catch (e) {
        return {
            symbol: "MARKET",
            currentPrice: "---",
            entry: "---",
            target: "---",
            stopLoss: "---",
            reason: "Market data currently unavailable."
        };
      }
  });
};

// Merged function for "Today's 5 Trading/Scalping Picks"
export const getTradingPicks = async (): Promise<AnalysisResultData> => {
  const CACHE_KEY = 'EGX_TRADING_PICKS_V17_MERGED';
  const cached = getCachedData(CACHE_KEY, CACHE_DURATIONS.PICKS);
  if (cached) return cached;

  return requestQueue.add(async () => {
    try {
        const ai = getAI();
        // Single consolidated prompt for 5 stocks
        const response = await ai.models.generateContent({
            model: MODEL_ID,
            contents: `Date: ${getNowStr()}. Find 5 high-volume/liquid EGX30 stocks suitable for day trading or scalping.
            SOURCE: Search 'Investing.com Egypt' for accurate LAST PRICE.
            
            For each stock:
            1. Get Current Price (P).
            2. Calculate Entry = P * 0.995 (0.5% below).
            3. Calculate Target = Entry * 1.015 (1.5% gain).
            4. Calculate StopLoss = Entry * 0.99 (1% loss).

            JSON Array: [{ 
                "symbol": "Ticker", 
                "price": "10.00", 
                "analysis": "Reason for selection (volatility/volume)", 
                "entry": "9.95", 
                "target": "10.10", 
                "stopLoss": "9.85" 
            }]
            
            CRITICAL RULES: 
            - Return ONLY NUMBERS for prices. 
            - Remove .CA extension. 
            - Use Investing.com price.
            - Do not return text descriptions for prices.`,
            config: { tools: [{ googleSearch: {} }], temperature: 0.0 }
        });

        let cleanText = response.text || "[]";

        try {
            const jsonMatch = cleanText.match(/\[[\s\S]*\]/)?.[0];
            if (jsonMatch) {
                const data = JSON.parse(jsonMatch);
                const cleanedData = data.map((item: any) => ({
                    ...item,
                    symbol: cleanTicker(item.symbol),
                    // Ensure 2 decimal places for consistency
                    price: parseFloat(item.price).toFixed(2),
                    entry: parseFloat(item.entry).toFixed(2),
                    target: parseFloat(item.target).toFixed(2),
                    stopLoss: parseFloat(item.stopLoss).toFixed(2)
                }));
                cleanText = JSON.stringify(cleanedData);
            }
        } catch (e) {
            // Fallback
        }

        const result = {
            text: cleanText,
            timestamp: Date.now(),
            sentimentScore: 50
        };
        if (result.text.includes('[')) {
             setCachedData(CACHE_KEY, result);
        }
        return result;
    } catch (e) {
        return { text: "[]", timestamp: Date.now(), sentimentScore: 50 };
    }
  });
};

export const analyzeChartImage = async (
  base64Image: string, 
  buyPrice?: string, 
  quantity?: string
): Promise<AnalysisResultData> => {
  const positionContext = (buyPrice && quantity) ? `MY POSITION: ${quantity} shares @ ${buyPrice}.` : "";
  const prompt = `Technical analysis of this EGX chart. ${positionContext} Trend, Levels, Verdict (BUY/SELL/WAIT).`;

  return requestQueue.add(async () => {
      try {
        const ai = getAI();
        const cleanBase64 = base64Image.replace(/^data:image\/(png|jpeg|jpg|webp);base64,/, '');
        const response = await ai.models.generateContent({
          model: MODEL_ID,
          contents: {
            parts: [
              { inlineData: { mimeType: 'image/png', data: cleanBase64 } },
              { text: prompt },
            ],
          },
        });
        return {
          text: response.text || "Analysis failed.",
          timestamp: Date.now(),
          sentimentScore: 50
        };
      } catch (e) {
        return {
          text: "Analysis failed. Please try again later.",
          timestamp: Date.now(),
          sentimentScore: 50
        };
      }
  });
};

export const replyToChartAnalysis = async (
  base64Image: string,
  originalAnalysis: string,
  history: ChatMessage[],
  userQuestion: string
): Promise<string> => {
  const cleanBase64 = base64Image.replace(/^data:image\/(png|jpeg|jpg|webp);base64,/, '');
  const prompt = `Context: ${originalAnalysis}. Question: ${userQuestion}`;

  return requestQueue.add(async () => {
      try {
        const ai = getAI();
        const response = await ai.models.generateContent({
          model: MODEL_ID,
          contents: {
            parts: [
              { inlineData: { mimeType: 'image/png', data: cleanBase64 } },
              { text: prompt },
            ],
          },
        });
        return response.text || "Error.";
      } catch (e) {
        return "Unable to reply right now.";
      }
  });
};

export const analyzeStockSymbol = async (symbol: string, includeHistory: boolean = false): Promise<AnalysisResultData> => {
  const prompt = `Date: ${getNowStr()}. Analyze "${symbol}" on EGX30. Search for LATEST price on 'Investing.com Egypt'. Verdict (BUY/SELL/WAIT), Levels.`;
  
  return requestQueue.add(async () => {
      try {
        const ai = getAI();
        const response = await ai.models.generateContent({
          model: MODEL_ID,
          contents: prompt,
          config: { tools: [{ googleSearch: {} }], temperature: 0.0 },
        });
        return {
          text: response.text || "Analysis unavailable.",
          sentimentScore: 75,
          timestamp: Date.now()
        };
      } catch (e) {
        return { text: "Analysis unavailable.", sentimentScore: 50, timestamp: Date.now() };
      }
  });
};

export const fetchIntradayData = async (symbol: string, timeframe: '1m' | '5m' | '1h' | '1d'): Promise<CandleData[]> => {
    const CACHE_KEY = `EGX_CHART_${cleanTicker(symbol)}_${timeframe}_V17`;
    const cached = getCachedData(CACHE_KEY, CACHE_DURATIONS.CHART);
    if (cached) return cached;

    const prompt = `Date: ${getNowStr()}. Generate ${timeframe} candlestick data for "${symbol}" on EGX30 for TODAY.
    Use Investing.com price history.
    JSON format: [{ "time": "HH:MM", "open": 10.5, "high": 10.7, "low": 10.4, "close": 10.6, "volume": 50000 }]
    Return at least 10 candles. Strictly JSON.`;

    return requestQueue.add(async () => {
        try {
            const ai = getAI();
            const response = await ai.models.generateContent({
                model: MODEL_ID,
                contents: prompt,
                config: { tools: [{ googleSearch: {} }], temperature: 0.1 }
            });
            const text = response.text || "[]";
            const jsonMatch = text.match(/\[[\s\S]*\]/)?.[0];
            if (jsonMatch) {
                const data = JSON.parse(jsonMatch);
                setCachedData(CACHE_KEY, data);
                return data;
            }
            return [];
        } catch (e) {
            return [];
        }
    });
};

export const updateWatchlistPrices = async (symbols: string[]): Promise<WatchlistItem[]> => {
    if (symbols.length === 0) return [];
    
    // Check Cache first for each symbol to minimize unnecessary calls
    // Note: Since this function takes an array, we'll just implement simple caching for the whole batch request for simplicity in this context
    const CACHE_KEY = `EGX_WATCHLIST_BATCH_${symbols.sort().join('_')}`;
    const cached = getCachedData(CACHE_KEY, CACHE_DURATIONS.WATCHLIST);
    if (cached) return cached;
    
    const prompt = `Date: ${getNowStr()}. Get LATEST price for these EGX stocks: ${symbols.join(', ')}. 
    Use Investing.com Egypt.
    JSON: [{ "symbol": "XYZ", "price": "10.50", "change": "+1.2%" }]`;

    return requestQueue.add(async () => {
        try {
            const ai = getAI();
            const response = await ai.models.generateContent({
                model: MODEL_ID,
                contents: prompt,
                config: { tools: [{ googleSearch: {} }], temperature: 0.0 }
            });
            const text = response.text || "[]";
            const jsonMatch = text.match(/\[[\s\S]*\]/)?.[0];
            if (jsonMatch) {
                const data = JSON.parse(jsonMatch).map((item: any) => ({
                    ...item,
                    symbol: cleanTicker(item.symbol),
                    lastUpdated: Date.now()
                }));
                setCachedData(CACHE_KEY, data);
                return data;
            }
            return symbols.map(s => ({ symbol: cleanTicker(s), price: '---', change: '0%', lastUpdated: Date.now() }));
        } catch (e) {
            return symbols.map(s => ({ symbol: cleanTicker(s), price: '---', change: '0%', lastUpdated: Date.now() }));
        }
    });
};

export const sendChatMessage = async (history: ChatMessage[], message: string): Promise<string> => {
    return requestQueue.add(async () => {
        try {
            const ai = getAI();
            const prompt = `You are an EGX trading expert. User: ${message}`;
            const response = await ai.models.generateContent({
                model: 'gemini-3-pro-preview', 
                contents: prompt
            });
            return response.text || "I didn't catch that.";
        } catch (e) {
            return "Chat unavailable.";
        }
    });
};

export const fetchMarketNews = async (): Promise<NewsItem[]> => {
    return requestQueue.add(async () => {
        try {
            const ai = getAI();
            const response = await ai.models.generateContent({
                model: MODEL_ID,
                contents: `Date: ${getNowStr()}. Search for top 3 recent news for EGX stock market. JSON: [{ "title": "...", "url": "...", "source": "...", "time": "...", "summary": "..." }]`,
                config: { tools: [{ googleSearch: {} }] }
            });
            const text = response.text || "[]";
            const jsonMatch = text.match(/\[[\s\S]*\]/)?.[0];
            return jsonMatch ? JSON.parse(jsonMatch) : [];
        } catch (e) {
            return [];
        }
    });
};

export const predictNextOpen = async (symbol: string): Promise<AnalysisResultData> => {
    return analyzeStockSymbol(symbol);
};

export const fetchOTCList = async (): Promise<OTCStock[]> => {
    const CACHE_KEY = 'EGX_OTC_LIST_V1';
    const cached = getCachedData(CACHE_KEY, CACHE_DURATIONS.OTC);
    if (cached) return cached;

    return requestQueue.add(async () => {
        try {
            const ai = getAI();
            const response = await ai.models.generateContent({
                model: MODEL_ID,
                contents: `List current companies listed on the Egyptian Exchange (EGX) OTC (Over-the-Counter) Market / Orders Market.
                JSON format: [{ "symbol": "TICKER", "name": "Company Name", "sector": "Sector" }]
                Ensure accuracy for EGX OTC. If unknown, return empty list.`,
                config: { tools: [{ googleSearch: {} }], temperature: 0.0 }
            });
            const text = response.text || "[]";
            const jsonMatch = text.match(/\[[\s\S]*\]/)?.[0];
            if (jsonMatch) {
                const data = JSON.parse(jsonMatch);
                setCachedData(CACHE_KEY, data);
                return data;
            }
            return [];
        } catch (e) {
            return [];
        }
    });
};
