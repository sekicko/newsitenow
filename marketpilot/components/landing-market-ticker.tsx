'use client';

import { Activity } from 'lucide-react';
import { useLandingMarketFeed } from '@/components/landing-market-feed';
import { precisionFromPip, VOLATILITY_SYMBOLS } from '@/lib/market-data';

export function LandingMarketTicker() {
  const { connection, markets, snapshots, feedError } = useLandingMarketFeed();
  const visibleMarkets = markets.length
    ? markets
    : VOLATILITY_SYMBOLS.slice(0, 5).map((market) => ({
      ...market,
      market: 'synthetic_index',
      submarket: '',
      pipSize: 0.01,
      exchangeOpen: true,
      suspended: false,
    }));
  const tickerMarkets = [...visibleMarkets, ...visibleMarkets];

  return (
    <section className="mp-ticker" aria-label="Live supported volatility-index market prices">
      <div className="mp-ticker-label">
        <span className={`mp-ticker-indicator${connection === 'connected' ? ' is-connected' : ''}`} />
        {connection === 'connected' ? 'LIVE MARKETS' : 'MARKET PRICES'}
      </div>
      <div className="mp-ticker-window">
        <div className="mp-ticker-track">
          {tickerMarkets.map((market, index) => {
            const snapshot = snapshots[market.symbol];
            const change = snapshot && snapshot.firstQuote !== 0
              ? ((snapshot.tick.quote - snapshot.firstQuote) / snapshot.firstQuote) * 100
              : null;
            const precision = snapshot ? precisionFromPip(snapshot.tick.pipSize) : 0;
            const formattedPrice = snapshot
              ? snapshot.tick.quote.toFixed(precision)
              : connection === 'connected' ? 'Waiting for tick' : 'Connecting';

            return (
              <span
                className="mp-ticker-item"
                key={`${market.symbol}-${index}`}
                aria-label={`${market.symbol}, ${snapshot ? `price ${formattedPrice}, ${change?.toFixed(2)} percent since first tick` : formattedPrice}`}
              >
                <i className="mp-ticker-icon"><Activity size={13} /></i>
                <span className="mp-ticker-symbol">{market.symbol}</span>
                <span className="mp-ticker-price">{formattedPrice}</span>
                {change !== null && (
                  <span className={`mp-ticker-change${change < 0 ? ' is-negative' : ' is-positive'}`}>
                    {change > 0 ? '+' : ''}{change.toFixed(2)}%
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </div>
      <span className="mp-ticker-disclaimer" title={feedError || 'Movement is measured from the first tick received on this page.'}>
        {feedError ? 'Feed unavailable' : connection === 'connected' ? 'Change since first tick' : connection === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}
      </span>
    </section>
  );
}
