'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const maleFirstNames = [
  'Amani', 'Amos', 'Baraka', 'Brian', 'Daniel', 'David', 'Dennis', 'Eliud',
  'Evans', 'Hassan', 'Ibrahim', 'James', 'John', 'Juma', 'Kamau', 'Kevin',
  'Kipchoge', 'Kipkoech', 'Kiprotich', 'Kiptoo', 'Mark', 'Martin', 'Moses', 'Mwangi',
  'Njoroge', 'Ochieng', 'Okello', 'Omondi', 'Onyango', 'Otieno', 'Peter', 'Sammy',
  'Samuel', 'Wycliffe', 'Yusuf',
];

const femaleFirstNames = [
  'Achieng', 'Aisha', 'Atieno', 'Beatrice', 'Brenda', 'Chebet', 'Chepkemoi', 'Faith',
  'Fatuma', 'Hellen', 'Irene', 'Janet', 'Jemimah', 'Joy', 'Kendi', 'Linet',
  'Lucy', 'Mary', 'Mercy', 'Millicent', 'Mumbi', 'Mwende', 'Naliaka', 'Njeri',
  'Nyambura', 'Purity', 'Rose', 'Wanjiku', 'Wanjiru', 'Zawadi', 'Adhiambo', 'Akinyi',
  'Malaika', 'Neema', 'Wairimu',
];

const surnames = [
  'Abdi', 'Adhiambo', 'Akinyi', 'Barasa', 'Bett', 'Cheruiyot', 'Chepkwony', 'Gathoni',
  'Githinji', 'Hassan', 'Juma', 'Karanja', 'Kariuki', 'Kibet', 'Kimani', 'Kipchoge',
  'Kiptoo', 'Maina', 'Mbugua', 'Muli', 'Mutua', 'Mwangi', 'Ndegwa', 'Njoroge',
  'Odhiambo', 'Ochieng', 'Okello', 'Omondi', 'Onyango', 'Otieno', 'Wanjiru', 'Were',
  'Yusuf', 'Koech', 'Kimutai',
];

function makeNamePool(firstNames: string[]): string[] {
  return Array.from(new Set(firstNames.flatMap((firstName, firstIndex) =>
    surnames
      .map((_, surnameIndex) => surnames[(surnameIndex + firstIndex * 7) % surnames.length])
      .filter((surname) => surname.toLowerCase() !== firstName.toLowerCase())
      .map((surname) => `${firstName} ${surname}`),
  )));
}

const names = [...makeNamePool(maleFirstNames), ...makeNamePool(femaleFirstNames)];

const minimumAmountCents = 5_627;
const maximumAmountCents = 80_237;
const repeatIntervalMs = 4 * 60_000;
const noticeDurationMs = 3_000;

type DemoActivity = {
  type: 'deposit' | 'withdrawal';
  name: string;
  phone: string;
  amount: string;
};

function randomIndex(max: number): number {
  return Math.floor(Math.random() * max);
}

function createDemoActivity(previous?: DemoActivity): DemoActivity {
  let name = names[randomIndex(names.length)];
  while (name === previous?.name) name = names[randomIndex(names.length)];

  let phoneDigits = '';
  do {
    phoneDigits = Math.floor(Math.random() * 100_000_000).toString().padStart(8, '0');
  } while (phoneDigits.slice(0, 2) === phoneDigits.slice(6));
  const amountCents = minimumAmountCents + randomIndex(maximumAmountCents - minimumAmountCents + 1);
  return {
    type: Math.random() < 0.5 ? 'withdrawal' : 'deposit',
    name,
    phone: `+254 7${phoneDigits.slice(0, 2)}••••${phoneDigits.slice(6)}`,
    amount: (amountCents / 100).toFixed(2),
  };
}

export function DemoActivityNotification() {
  const [activity, setActivity] = useState<DemoActivity | null>(null);
  const [topOffset, setTopOffset] = useState(16);
  const activityRef = useRef<DemoActivity | undefined>(undefined);

  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.topbar, .mp-header, .admin-header');
    const updateTopOffset = () => {
      setTopOffset(header
        ? Math.max(16, Math.ceil(header.getBoundingClientRect().bottom + 10))
        : 16);
    };
    updateTopOffset();
    window.addEventListener('resize', updateTopOffset);
    window.addEventListener('scroll', updateTopOffset, { passive: true });
    const resizeObserver = header ? new ResizeObserver(updateTopOffset) : null;
    if (header) resizeObserver?.observe(header);

    let scheduleTimer: number;
    let dismissTimer: number | undefined;

    const showNext = () => {
      if (dismissTimer !== undefined) window.clearTimeout(dismissTimer);
      const nextActivity = createDemoActivity(activityRef.current);
      activityRef.current = nextActivity;
      setActivity(nextActivity);
      dismissTimer = window.setTimeout(() => setActivity(null), noticeDurationMs);
    };

    const scheduleNext = () => {
      scheduleTimer = window.setTimeout(() => {
        showNext();
        scheduleNext();
      }, repeatIntervalMs);
    };

    const handleLogin = () => {
      showNext();
      window.clearTimeout(scheduleTimer);
      scheduleNext();
    };

    showNext();
    scheduleNext();
    window.addEventListener('demo-activity-login', handleLogin);
    return () => {
      window.clearTimeout(scheduleTimer);
      if (dismissTimer !== undefined) window.clearTimeout(dismissTimer);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateTopOffset);
      window.removeEventListener('scroll', updateTopOffset);
      window.removeEventListener('demo-activity-login', handleLogin);
    };
  }, []);

  const dismiss = () => setActivity(null);
  if (!activity) return null;

  const title = activity.type === 'withdrawal' ? 'WITHDRAWAL' : 'DEPOSIT';
  const verb = activity.type === 'withdrawal' ? 'withdrew' : 'deposited';

  return (
    <aside
      className="demo-activity-toast"
      style={{ top: `${topOffset}px` }}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div className="demo-activity-toast__heading">
        <span className="demo-activity-toast__badge">SAMPLE ACTIVITY · SIMULATED</span>
        <button type="button" onClick={dismiss} aria-label="Dismiss sample activity">
          <X size={17} />
        </button>
      </div>
      <strong className="demo-activity-toast__title">{title}</strong>
      <p className="demo-activity-toast__message">
        Sample record: {activity.name} <span className="demo-activity-toast__phone">{activity.phone}</span>{' '}
        {verb} <strong>${activity.amount} USD</strong>.
      </p>
    </aside>
  );
}
