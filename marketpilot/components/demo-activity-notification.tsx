'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { VOLATILITY_SYMBOLS } from '@/lib/market-data';

const firstNames = [
  'Akinyi', 'Amani', 'Achieng', 'Akinyi', 'Amos', 'Atieno', 'Baraka', 'Brian',
  'Chebet', 'Chepkirui', 'Chinua', 'David', 'Eliud', 'Faith', 'Farida', 'Hassan',
  'Ian', 'Imani', 'James', 'Jelimo', 'Juma', 'Kamau', 'Kendi', 'Kevin',
  'Kipchoge', 'Kiptoo', 'Linet', 'Lucy', 'Malaika', 'Mercy', 'Mumbi', 'Mwende',
  'Naliaka', 'Njeri', 'Njoroge', 'Nyambura', 'Onyango', 'Otieno', 'Peter', 'Wanjiku',
];

const surnames = [
  'Abdi', 'Adhiambo', 'Akinyi', 'Barasa', 'Chebet', 'Cheruiyot', 'Githinji', 'Hassan',
  'Juma', 'Kamau', 'Kariuki', 'Kimani', 'Kipchoge', 'Kiptoo', 'Maina', 'Mwangi',
  'Njoroge', 'Odhiambo', 'Ochieng', 'Okello', 'Otieno', 'Wanjiru', 'Were', 'Yusuf',
];

const names = Array.from(new Set(firstNames.flatMap((firstName, firstIndex) =>
  surnames
    .map((_, surnameIndex) => surnames[(surnameIndex + firstIndex * 7) % surnames.length])
    .filter((surname) => surname.toLowerCase() !== firstName.toLowerCase())
    .map((surname) => `${firstName} ${surname}`),
)));

const intervalMinutes = [5, 7, 9, 12, 15, 12, 9, 6, 3];
const minimumAmountCents = 5_627;
const maximumAmountCents = 80_237;
const noticeDurationMs = 9_000;

type DemoActivity = {
  type: 'deposit' | 'withdrawal';
  name: string;
  amount: string;
  market: string;
};

function randomIndex(max: number): number {
  return Math.floor(Math.random() * max);
}

function createDemoActivity(previous?: DemoActivity): DemoActivity {
  let name = names[randomIndex(names.length)];
  while (name === previous?.name) name = names[randomIndex(names.length)];

  let market = VOLATILITY_SYMBOLS[randomIndex(VOLATILITY_SYMBOLS.length)].name;
  while (market === previous?.market) market = VOLATILITY_SYMBOLS[randomIndex(VOLATILITY_SYMBOLS.length)].name;

  const amountCents = minimumAmountCents + randomIndex(maximumAmountCents - minimumAmountCents + 1);
  return {
    type: Math.random() < 0.5 ? 'withdrawal' : 'deposit',
    name,
    amount: (amountCents / 100).toFixed(2),
    market,
  };
}

export function DemoActivityNotification() {
  const [activity, setActivity] = useState<DemoActivity | null>(null);
  const activityRef = useRef<DemoActivity | undefined>(undefined);

  useEffect(() => {
    let sequenceIndex = 0;
    let scheduleTimer: number;
    let dismissTimer: number | undefined;

    const scheduleNext = () => {
      scheduleTimer = window.setTimeout(() => {
        const nextActivity = createDemoActivity(activityRef.current);
        activityRef.current = nextActivity;
        setActivity(nextActivity);
        dismissTimer = window.setTimeout(() => setActivity(null), noticeDurationMs);

        sequenceIndex = (sequenceIndex + 1) % intervalMinutes.length;
        scheduleNext();
      }, intervalMinutes[sequenceIndex] * 60_000);
    };

    scheduleNext();
    return () => {
      window.clearTimeout(scheduleTimer);
      if (dismissTimer !== undefined) window.clearTimeout(dismissTimer);
    };
  }, []);

  const dismiss = () => setActivity(null);
  if (!activity) return null;

  const title = activity.type === 'withdrawal' ? 'WITHDRAWAL' : 'DEPOSIT';
  const verb = activity.type === 'withdrawal' ? 'withdrew' : 'deposited';

  return (
    <aside className="demo-activity-toast" role="status" aria-live="polite" aria-atomic="true">
      <div className="demo-activity-toast__heading">
        <span className="demo-activity-toast__badge">SAMPLE ACTIVITY · SIMULATED</span>
        <button type="button" onClick={dismiss} aria-label="Dismiss sample activity">
          <X size={17} />
        </button>
      </div>
      <strong className="demo-activity-toast__title">{title}</strong>
      <p className="demo-activity-toast__message">
        Sample record: {activity.name} {verb} <strong>${activity.amount} USD</strong> on {activity.market}.
      </p>
    </aside>
  );
}
