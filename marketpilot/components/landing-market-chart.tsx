'use client';

import { BarChart3 } from 'lucide-react';
import { useLandingMarketFeed } from '@/components/landing-market-feed';
import { precisionFromPip, VOLATILITY_SYMBOLS } from '@/lib/market-data';

const chartWidth = 760;
const chartHeight = 230;

function chartPaths(prices: number[]) {
  if (!prices.length) return null;

  const minimum = Math.min(...prices);
  const maximum = Math.max(...prices);
  const spread = maximum - minimum || Math.max(Math.abs(minimum) * 0.00001, 0.000001);
  const points = prices.map((price, index) => ({
    x: prices.length === 1 ? chartWidth : (index / (prices.length - 1)) * chartWidth,
    y: chartHeight - 25 - ((price - minimum) / spread) * (chartHeight - 50),
  }));
  const line = points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const firstPoint = points[0];
  const lastPoint = points.at(-1);
  if (!lastPoint) return null;

  return {
    line,
    area: `${line} L${lastPoint.x.toFixed(2)} ${chartHeight} L${firstPoint.x.toFixed(2)} ${chartHeight} Z`,
    lastPoint,
  };
}

export function LandingMarketChart() {
  const { connection, snapshots, ticksBySymbol, chartError } = useLandingMarketFeed();
  const symbol = 'R_50';
  const name = VOLATILITY_SYMBOLS.find((market) => market.symbol === symbol)?.name ?? symbol;
  const snapshot = snapshots[symbol];
  const ticks = ticksBySymbol[symbol] ?? [];
  const latestTick = snapshot?.tick ?? ticks.at(-1);
  const precision = precisionFromPip(latestTick?.pipSize ?? 0.01);
  const formattedPrice = latestTick?.quote.toFixed(precision);
  const prices = ticks.slice(-90).map((tick) => tick.quote);
  const paths = chartPaths(prices);
  const isLive = connection === 'connected' && !!snapshot;
  const stateLabel = isLive
    ? 'LIVE'
    : connection === 'connected'
      ? 'CONNECTED'
      : connection === 'reconnecting'
        ? 'RECONNECTING'
        : connection === 'disconnected'
          ? 'OFFLINE'
          : 'CONNECTING';
  const latestPrice = prices.at(-1);
  const firstPrice = prices[0];

  return (
    <>
      <div className="mp-market-title">
        <div className="mp-market-icon"><BarChart3 size={17} /></div>
        <div>
          <strong>{name}</strong>
          <span>{symbol} · {formattedPrice ?? 'Waiting for live price'}</span>
        </div>
        <span className={`mp-market-state${isLive ? ' is-live' : ''}`}><i /> {stateLabel}</span>
      </div>
      <div className="mp-chart-title">
        <div><span>LIVE MARKET CHART</span><strong>{formattedPrice ?? 'Waiting for live price'}</strong></div>
        <span className="mp-chart-range">{stateLabel}</span>
      </div>
      <div className="mp-chart" aria-label={`${name} live price chart`}>
        <div className="mp-chart-grid" />
        <div className="mp-chart-labels" aria-hidden="true">
          <span>{firstPrice?.toFixed(precision) ?? '—'}</span>
          <span>{formattedPrice ?? '—'}</span>
        </div>
        {paths ? (
          <svg className="mp-chart-plot" viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`${name} live price history`}>
            <defs>
              <linearGradient id="mp-live-chart-area" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#5f9bff" stopOpacity=".25" />
                <stop offset="100%" stopColor="#5f9bff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path className="mp-chart-area" d={paths.area} />
            <path
              className={`mp-chart-line${latestPrice !== undefined && firstPrice !== undefined && latestPrice < firstPrice ? ' is-negative' : ''}`}
              d={paths.line}
            />
            <circle className="mp-chart-pulse" cx={paths.lastPoint.x} cy={paths.lastPoint.y} r="5" />
          </svg>
        ) : (
          <div className="mp-chart-empty" role="status">
            {chartError || (connection === 'connected' ? 'Waiting for live market prices…' : 'Connecting to live market data…')}
          </div>
        )}
      </div>
      <div className="mp-chart-legend">
        <span><i /> Live {symbol} prices</span>
        <span>{ticks.length} price updates</span>
      </div>
    </>
  );
}
