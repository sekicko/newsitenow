'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  DerivPublicClient,
  normalizePipSize,
  normalizeSymbols,
  normalizeTick,
  VOLATILITY_SYMBOLS,
  type ConnectionState,
  type DerivMessage,
  type MarketSymbol,
  type MarketTick,
} from '@/lib/market-data';

type MarketSnapshot = {
  tick: MarketTick;
  firstQuote: number;
};

type LandingMarketFeed = {
  connection: ConnectionState;
  markets: MarketSymbol[];
  snapshots: Record<string, MarketSnapshot>;
  ticksBySymbol: Record<string, MarketTick[]>;
  feedError: string;
  chartError: string;
};

const supportedSymbols = new Set<string>(VOLATILITY_SYMBOLS.map(({ symbol }) => symbol));
const LandingMarketFeedContext = createContext<LandingMarketFeed | null>(null);

export function useLandingMarketFeed() {
  const feed = useContext(LandingMarketFeedContext);
  if (!feed) throw new Error('Landing market components must be inside LandingMarketFeedProvider.');
  return feed;
}

export function LandingMarketFeedProvider({ children }: { children: ReactNode }) {
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [markets, setMarkets] = useState<MarketSymbol[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, MarketSnapshot>>({});
  const [ticksBySymbol, setTicksBySymbol] = useState<Record<string, MarketTick[]>>({});
  const [feedError, setFeedError] = useState('');
  const [chartError, setChartError] = useState('');

  useEffect(() => {
    let active = true;
    let client: DerivPublicClient;
    const subscribedSymbols = new Set<string>();

    const handleTick = (value: unknown) => {
      const tick = normalizeTick(value);
      if (!tick || !supportedSymbols.has(tick.symbol)) return;
      setSnapshots((current) => {
        const previous = current[tick.symbol];
        return {
          ...current,
          [tick.symbol]: {
            tick,
            firstQuote: previous?.firstQuote ?? tick.quote,
          },
        };
      });
      setTicksBySymbol((current) => {
        const previous = current[tick.symbol] ?? [];
        const latest = previous.at(-1);
        if (latest?.epoch === tick.epoch && latest.quote === tick.quote) return current;
        return { ...current, [tick.symbol]: [...previous, tick].slice(-120) };
      });
    };

    const loadChartHistory = async (market: MarketSymbol) => {
      try {
        const start = Math.max(0, Math.floor(Date.now() / 1_000) - 100);
        const response = await client.request({
          ticks_history: market.symbol,
          count: 100,
          start,
          end: 'latest',
          style: 'ticks',
          adjust_start_time: 1,
        });
        if (!active) return;

        const history = response.history;
        if (!history || typeof history !== 'object' || Array.isArray(history)) {
          throw new Error('The market provider returned invalid chart history.');
        }
        const { prices, times } = history as { prices?: unknown; times?: unknown };
        if (!Array.isArray(prices) || !Array.isArray(times)) {
          throw new Error('The market provider returned invalid chart history.');
        }

        const pipSize = normalizePipSize(response.pip_size) ?? market.pipSize;
        const historyTicks = prices.flatMap((quote, index) => {
          const epoch = times[index];
          if (
            typeof quote !== 'number' ||
            !Number.isFinite(quote) ||
            typeof epoch !== 'number' ||
            !Number.isInteger(epoch)
          ) return [];
          return [{ symbol: market.symbol, quote, epoch, pipSize }];
        });
        if (!historyTicks.length) {
          throw new Error('No historical market prices are available for this chart.');
        }

        setTicksBySymbol((current) => {
          const byEpoch = new Map<number, MarketTick>();
          for (const tick of historyTicks) byEpoch.set(tick.epoch, tick);
          for (const tick of current[market.symbol] ?? []) byEpoch.set(tick.epoch, tick);
          return {
            ...current,
            [market.symbol]: [...byEpoch.values()]
              .sort((a, b) => a.epoch - b.epoch)
              .slice(-120),
          };
        });
        setChartError('');
      } catch (error) {
        if (active) {
          setChartError(error instanceof Error ? error.message : 'Chart history could not be loaded.');
        }
      }
    };

    const subscribeToMarkets = async () => {
      try {
        const response = await client.request({ active_symbols: 'brief' });
        if (!active) return;
        const available = normalizeSymbols(response.active_symbols)
          .filter((market) => supportedSymbols.has(market.symbol));
        if (!available.length) {
          setMarkets([]);
          setFeedError('No supported markets are available right now.');
          setChartError('No volatility-index markets are available for the chart.');
          return;
        }

        setMarkets(available);
        setFeedError('');
        const chartMarket = available.find((market) => market.symbol === 'R_50');
        if (chartMarket) void loadChartHistory(chartMarket);
        else setChartError('Volatility 50 Index is unavailable.');

        available.forEach((market) => {
          if (subscribedSymbols.has(market.symbol)) return;
          subscribedSymbols.add(market.symbol);
          void client.request({ ticks: market.symbol, subscribe: 1 })
            .then((tickResponse) => {
              if (active) handleTick(tickResponse.tick);
            })
            .catch((error: unknown) => {
              if (!active) return;
              const message = error instanceof Error ? error.message : 'A market price could not be loaded.';
              setFeedError(message);
              if (market.symbol === 'R_50') setChartError(message);
            });
        });
      } catch (error) {
        if (active) {
          const message = error instanceof Error ? error.message : 'Market prices are temporarily unavailable.';
          setFeedError(message);
          setChartError(message);
        }
      }
    };

    client = new DerivPublicClient((nextConnection) => {
      if (!active) return;
      setConnection(nextConnection);
      if (nextConnection !== 'connected') {
        subscribedSymbols.clear();
        setSnapshots({});
      } else {
        void subscribeToMarkets();
      }
    });
    const unsubscribe = client.listen((message: DerivMessage) => {
      if (message.msg_type === 'tick') handleTick(message.tick);
    });

    return () => {
      active = false;
      unsubscribe();
      client.close();
    };
  }, []);

  return (
    <LandingMarketFeedContext.Provider
      value={{ connection, markets, snapshots, ticksBySymbol, feedError, chartError }}
    >
      {children}
    </LandingMarketFeedContext.Provider>
  );
}
