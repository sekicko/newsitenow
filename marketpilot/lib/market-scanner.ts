import { getLastDigit, getMarketPilotTickDigit, type MarketTick } from '@/lib/market-data';
import type { WalletAccount } from '@/lib/wallets';

export type MarketSignalScore = {
  digit: number;
  dominantDigitWins: boolean | null;
  percentage: number;
  samples: number;
};

export function scoreMarketSignal(
  ticks: MarketTick[],
  contractType: string,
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
    return samples
      ? { digit: 0, dominantDigitWins: null, percentage: (matches / samples) * 100, samples }
      : null;
  }

  const supportedDigitContract = [
    'DIGITOVER',
    'DIGITUNDER',
    'DIGITEVEN',
    'DIGITODD',
    'DIGITMATCH',
    'DIGITDIFF',
  ].includes(contractType);
  if (!supportedDigitContract || !ticks.length) return null;

  const digitCounts = Array.from({ length: 10 }, () => 0);
  for (const tick of ticks) {
    const lastDigit = accountType === 'real'
      ? getMarketPilotTickDigit(tick)
      : getLastDigit(tick);
    digitCounts[lastDigit] += 1;
  }
  const highestCount = Math.max(...digitCounts);
  const mostFrequentDigits = digitCounts.flatMap((count, digit) => count === highestCount ? [digit] : []);
  const mostFrequentDigit = mostFrequentDigits[0];

  if (contractType === 'DIGITEVEN' || contractType === 'DIGITODD') {
    const matches = digitCounts.reduce((total, count, digit) => (
      total + ((contractType === 'DIGITEVEN' ? digit % 2 === 0 : digit % 2 === 1) ? count : 0)
    ), 0);
    return {
      digit: mostFrequentDigit,
      dominantDigitWins: mostFrequentDigits.some((digit) => (
        contractType === 'DIGITEVEN' ? digit % 2 === 0 : digit % 2 === 1
      )),
      percentage: (matches / ticks.length) * 100,
      samples: ticks.length,
    };
  }

  const barrierCandidates = contractType === 'DIGITOVER'
    ? [1, 2, 3]
    : contractType === 'DIGITUNDER'
      ? [6, 7, 8]
      : contractType === 'DIGITMATCH'
        ? mostFrequentDigits
        : contractType === 'DIGITDIFF'
          ? Array.from({ length: 10 }, (_, digit) => digit)
          : [];
  if (!barrierCandidates.length) return null;

  const scoredBarriers = barrierCandidates.map((digit) => {
    const matches = digitCounts.reduce((total, count, observedDigit) => {
      const wins = contractType === 'DIGITOVER'
        ? observedDigit > digit
        : contractType === 'DIGITUNDER'
          ? observedDigit < digit
          : contractType === 'DIGITMATCH'
            ? observedDigit === digit
            : observedDigit !== digit;
      return total + (wins ? count : 0);
    }, 0);
    return {
      digit,
      percentage: (matches / ticks.length) * 100,
      includesMostFrequentDigit: contractType === 'DIGITOVER'
        ? mostFrequentDigits.some((value) => value > digit)
        : contractType === 'DIGITUNDER'
          ? mostFrequentDigits.some((value) => value < digit)
          : contractType === 'DIGITMATCH'
            ? mostFrequentDigits.includes(digit)
            : contractType === 'DIGITDIFF'
              ? mostFrequentDigits.some((value) => value !== digit)
              : false,
    };
  });
  const winningDigitBarriers = scoredBarriers.filter((barrier) => barrier.includesMostFrequentDigit);
  const bestBarrier = [...(winningDigitBarriers.length ? winningDigitBarriers : scoredBarriers)]
    .sort((left, right) => right.percentage - left.percentage || left.digit - right.digit)[0];

  return {
    digit: bestBarrier.digit,
    dominantDigitWins: bestBarrier.includesMostFrequentDigit,
    percentage: bestBarrier.percentage,
    samples: ticks.length,
  };
}
