import { getLastDigit, getMarketPilotTickDigit, type MarketTick } from '@/lib/market-data';
import type { WalletAccount } from '@/lib/wallets';

export type MarketSignalScore = {
  percentage: number;
  samples: number;
};

export function scoreMarketSignal(
  ticks: MarketTick[],
  contractType: string,
  digit: number,
  accountType: WalletAccount,
): MarketSignalScore | null {
  if (contractType === 'CALL' || contractType === 'PUT') {
    let matches = 0;
    let samples = 0;
    for (let index = 1; index < ticks.length; index += 1) {
      const change = ticks[index].quote - ticks[index - 1].quote;
      if (change === 0) continue;
      samples += 1;
      if ((contractType === 'CALL' && change > 0) || (contractType === 'PUT' && change < 0)) {
        matches += 1;
      }
    }
    return samples ? { percentage: (matches / samples) * 100, samples } : null;
  }

  if (![
    'DIGITOVER',
    'DIGITUNDER',
    'DIGITEVEN',
    'DIGITODD',
    'DIGITMATCH',
    'DIGITDIFF',
  ].includes(contractType)) return null;

  let matches = 0;
  for (const tick of ticks) {
    const lastDigit = accountType === 'real'
      ? getMarketPilotTickDigit(tick)
      : getLastDigit(tick);
    const matched = contractType === 'DIGITOVER'
      ? lastDigit > digit
      : contractType === 'DIGITUNDER'
        ? lastDigit < digit
        : contractType === 'DIGITEVEN'
          ? lastDigit % 2 === 0
          : contractType === 'DIGITODD'
            ? lastDigit % 2 === 1
            : contractType === 'DIGITMATCH'
              ? lastDigit === digit
              : lastDigit !== digit;
    if (matched) matches += 1;
  }
  return ticks.length
    ? { percentage: (matches / ticks.length) * 100, samples: ticks.length }
    : null;
}
