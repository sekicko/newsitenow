'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import Image from 'next/image';
import { useBrandName } from '@/components/brand-provider';
import {
  Activity,
  BarChart3,
  BadgeDollarSign,
  ChevronDown,
  Clock3,
  History,
  Home,
  LifeBuoy,
  LogOut,
  Menu,
  Moon,
  RotateCcw,
  Settings,
  Sun,
  UserRound,
  Wallet,
  X,
} from 'lucide-react';
import { AuthControls } from '@/components/auth/auth-controls';
import { PriceChart } from '@/components/price-chart';
import { AccountSettings } from '@/components/settings/account-settings';
import { ReferralPage } from '@/components/referrals/referral-page';
import { useMarketData } from '@/hooks/use-market-data';
import {
  CONTRACT_LABELS,
  CONTRACT_TYPES,
  VOLATILITY_SYMBOLS,
  findDurationExpiryTick,
  getLastDigit,
  getMarketPilotTickDigit,
  parseContractDuration,
  precisionFromPip,
  normalizeContracts,
  type AvailableContract,
  type MarketTick,
  type PracticeKind,
  type TradeDurationUnit,
} from '@/lib/market-data';
import { scoreMarketSignal } from '@/lib/market-scanner';
import { adaptBrandError } from '@/lib/brand-name';
import { getSimulatedContractPayout, type PracticeTrade } from '@/lib/practice';
import { getSupabaseBrowserClient } from '@/lib/supabase/browser';
import type { User } from '@supabase/supabase-js';
import type { WalletAccount, WalletBalances } from '@/lib/wallets';

function userFacingError(error: unknown, fallback: string, brandName: string): string {
  const message = error instanceof Error ? error.message : fallback;
  return adaptBrandError(message, brandName);
}

const kindLabels: Record<PracticeKind, string> = {
  'over-under': 'Over / Under',
  'even-odd': 'Even / Odd',
  'matches-differs': 'Matches / Differs',
  'rise-fall': 'Rise / Fall',
};
const aiContractChoices = (Object.entries(CONTRACT_TYPES) as [PracticeKind, string[]][])
  .flatMap(([kind, types]) => types.map((type) => ({
    kind,
    type,
    label: CONTRACT_LABELS[type],
  })));

type DashboardPage = 'hub' | 'cashier' | 'history' | 'referrals' | 'settings' | 'support';
type MobileNavigationTab = 'home' | 'trade' | 'wallet' | 'support' | 'profile';
const sidebarItems = [
  { page: 'hub', label: 'Home', icon: Home },
  { page: 'cashier', label: 'Wallet', icon: Wallet },
  { page: 'history', label: 'Trade History', icon: History },
  { page: 'support', label: 'Support', icon: LifeBuoy },
  { page: 'referrals', label: 'Refer & Earn', icon: BadgeDollarSign },
  { page: 'settings', label: 'Profile', icon: UserRound },
] as const satisfies readonly { page: DashboardPage; label: string; icon: typeof Activity }[];

const contractDefaults: Record<PracticeKind, string> = {
  'over-under': 'DIGITOVER',
  'even-odd': 'DIGITEVEN',
  'matches-differs': 'DIGITMATCH',
  'rise-fall': 'CALL',
};

type PracticeQuote = { askPrice: number; payout: number };
type TradeHistoryView = 'all' | 'open' | 'closed';
type AiContractChoice = { kind: PracticeKind; type: string; label: string };
type AiTradeSession = {
  id: string;
  accountType: WalletAccount;
  symbol: string;
  contractType: string;
  barrier: number | null;
  baseStake: number;
  currentStake: number;
  takeProfit: number;
  stopLoss: number;
  multiplier: number;
  realizedProfit: number;
  lastTradeId: string | null;
  lastTickSerial: number;
  pending: boolean;
};
type AiLimitNotification = { outcome: 'take-profit' | 'stop-loss'; netProfit: number };
type TradeNotification = {
  id: string;
  outcome: 'won' | 'lost';
  amount: number;
  marketName: string;
  contractLabel: string;
};
type DigitExitHighlight = {
  tradeId: string;
  symbol: string;
  digit: number;
  outcome: 'win' | 'loss';
};
type AiMarketSignal = {
  symbol: string;
  name: string;
  contractType: string;
  digit: number;
  dominantDigitWins: boolean | null;
  percentage: number;
  samples: number;
};
type AiScanRow = {
  symbol: string;
  name: string;
  status: 'waiting' | 'scanning' | 'complete' | 'unavailable';
  percentage: number | null;
  samples: number;
  detail: string;
};

type CashierTransaction = {
  id: string;
  accountType: WalletAccount;
  type: 'deposit' | 'withdrawal';
  status: 'completed' | 'pending' | 'declined' | 'failed';
  amount: number;
  welcomeBonus?: number;
  createdAt: string;
};

function storedNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function loadCashierTransactions(userId: string): Promise<CashierTransaction[]> {
  const { data, error } = await getSupabaseBrowserClient()
    .from('marketpilot_transactions')
    .select('id,transaction_type,status,amount_usd,welcome_bonus_usd,created_at')
    .eq('user_id', userId)
    .eq('account_type', 'real')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;

  return (data ?? []).flatMap((row) => {
    const amount = storedNumber(row.amount_usd);
    const welcomeBonus = storedNumber(row.welcome_bonus_usd);
    if (
      typeof row.id !== 'string' ||
      (row.transaction_type !== 'deposit' && row.transaction_type !== 'withdrawal') ||
      (row.status !== 'completed' && row.status !== 'pending' && row.status !== 'declined' && row.status !== 'failed') ||
      amount === null ||
      typeof row.created_at !== 'string'
    ) return [];
    return [{
      id: row.id,
      accountType: 'real',
      type: row.transaction_type,
      status: row.status,
      amount,
      welcomeBonus: welcomeBonus !== null && welcomeBonus > 0 ? welcomeBonus : undefined,
      createdAt: row.created_at,
    }];
  });
}

function parseStoredTrade(value: unknown, entrySerial: number): PracticeTrade | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    (row.account_type !== 'real' && row.account_type !== 'demo') ||
    typeof row.symbol !== 'string' ||
    typeof row.contract_type !== 'string' ||
    !Object.prototype.hasOwnProperty.call(CONTRACT_LABELS, row.contract_type) ||
    (row.status !== 'open' && row.status !== 'won' && row.status !== 'lost')
  ) return null;

  const duration = storedNumber(row.duration);
  const stake = storedNumber(row.stake);
  const quotedPayout = storedNumber(row.quoted_payout);
  const entryPrice = storedNumber(row.entry_price);
  const entryPipSize = storedNumber(row.entry_pip_size);
  const entryDigit = storedNumber(row.entry_digit);
  const entryEpoch = storedNumber(row.entry_epoch);
  const elapsed = storedNumber(row.elapsed);
  const outcomeSource = row.outcome_source ?? 'market_data';
  if (
    duration === null ||
    stake === null ||
    quotedPayout === null ||
    entryPrice === null ||
    entryPipSize === null ||
    entryDigit === null ||
    entryEpoch === null ||
    elapsed === null ||
    (outcomeSource !== 'market_data' && outcomeSource !== 'local_simulation') ||
    (outcomeSource === 'local_simulation' && row.account_type !== 'real') ||
    (row.duration_unit !== 't' && row.duration_unit !== 's' && row.duration_unit !== 'm') ||
    (row.duration_unit !== 't' &&
      (!['CALL', 'PUT'].includes(row.contract_type) || !Number.isInteger(duration) || duration > 60))
  ) return null;

  const barrier = row.barrier === null ? null : storedNumber(row.barrier);
  const exitPrice = row.exit_price === null ? null : storedNumber(row.exit_price);
  const exitPipSize = row.exit_pip_size === null ? null : storedNumber(row.exit_pip_size);
  const exitDigit = row.exit_digit === null ? null : storedNumber(row.exit_digit);
  const exitEpoch = row.exit_epoch === null ? null : storedNumber(row.exit_epoch);
  const payout = storedNumber(row.payout);
  const profit = row.profit === null ? null : storedNumber(row.profit);
  if (
    (row.barrier !== null && barrier === null) ||
    (row.exit_price !== null && exitPrice === null) ||
    (row.exit_pip_size !== null && exitPipSize === null) ||
    (row.exit_digit !== null && exitDigit === null) ||
    (row.exit_epoch !== null && exitEpoch === null) ||
    payout === null ||
    (row.profit !== null && profit === null)
  ) return null;

  const contractLabel = CONTRACT_LABELS[row.contract_type];
  return {
    id: row.id,
    accountType: row.account_type,
    symbol: row.symbol,
    contractType: row.contract_type,
    contractLabel: `${contractLabel}${barrier === null ? '' : ` ${barrier}`}`,
    barrier,
    duration,
    durationUnit: row.duration_unit,
    stake,
    quotedPayout,
    entryPrice,
    entryPipSize,
    entryDigit,
    entryEpoch,
    entrySerial,
    elapsed: Math.min(elapsed, duration),
    status: row.status === 'open' ? 'Open' : row.status === 'won' ? 'Won' : 'Lost',
    ...(exitPrice === null ? {} : { exitPrice }),
    ...(exitPipSize === null ? {} : { exitPipSize }),
    ...(exitDigit === null ? {} : { exitDigit }),
    ...(exitEpoch === null ? {} : { exitEpoch }),
    payout,
    ...(profit === null ? {} : { profit }),
  };
}

function localTime(epoch: number): string {
  return new Date(epoch * 1_000).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

type SettlementResult = {
  balance: number;
  status: 'won' | 'lost';
  payout: number;
  profit: number;
};

function parseSettlementResult(value: unknown): SettlementResult | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const balance = storedNumber(row.balance);
  const payout = storedNumber(row.payout);
  const profit = storedNumber(row.profit);
  if (
    balance === null ||
    payout === null ||
    profit === null ||
    (row.status !== 'won' && row.status !== 'lost') ||
    (row.outcomeSource !== 'market_data' && row.outcomeSource !== 'local_simulation')
  ) return null;
  return {
    balance,
    status: row.status,
    payout,
    profit,
  };
}

function parsePersistedSettlement(value: unknown, balance: number, entrySerial: number): SettlementResult | null {
  const trade = parseStoredTrade(value, entrySerial);
  if (
    !trade ||
    trade.status === 'Open' ||
    trade.exitPrice === undefined ||
    trade.exitPipSize === undefined ||
    trade.exitDigit === undefined ||
    trade.exitEpoch === undefined ||
    trade.payout === undefined ||
    trade.profit === undefined ||
    balance < 0
  ) return null;

  return {
    balance,
    status: trade.status === 'Won' ? 'won' : 'lost',
    payout: trade.payout,
    profit: trade.profit,
  };
}

function supportsTickDuration(contract: AvailableContract): boolean {
  return contract.expiry_type === 'tick' &&
    parseContractDuration(contract.min_contract_duration)?.unit === 't' &&
    parseContractDuration(contract.max_contract_duration)?.unit === 't';
}

function marketLabel(market: string): string {
  return market.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

type TradeHistoryPanelProps = {
  id?: string;
  activeWallet: WalletAccount;
  activeTradeView: TradeHistoryView;
  historyError: string;
  walletTrades: PracticeTrade[];
  visibleTrades: PracticeTrade[];
  totalProfit: number;
  onTradeViewChange: (view: TradeHistoryView) => void;
};

function TradeHistoryPanel({
  id = 'history',
  activeWallet,
  activeTradeView,
  historyError,
  walletTrades,
  visibleTrades,
  totalProfit,
  onTradeViewChange,
}: TradeHistoryPanelProps) {
  const openTrades = walletTrades.filter((trade) => trade.status === 'Open');
  const settledTrades = walletTrades.filter((trade) => trade.status !== 'Open');

  return (
    <section className="panel history-panel" id={id}>
      <div className="section-heading history-heading">
        <div>
          <p className="eyebrow">YOUR SESSION</p>
          <h2>Trade history · {activeWallet === 'real' ? 'Real' : 'Starter'}</h2>
        </div>
        <div className="history-summary">
          <span>{walletTrades.length} trades</span>
          <strong className={totalProfit > 0 ? 'positive' : totalProfit < 0 ? 'negative' : ''}>
            {totalProfit > 0 ? '+' : ''}{totalProfit.toFixed(2)} USD
          </strong>
        </div>
      </div>
      <div className="history-tabs">
        {(['all', 'open', 'closed'] as const).map((view) => (
          <button
            key={view}
            type="button"
            className={activeTradeView === view ? 'selected' : ''}
            onClick={() => onTradeViewChange(view)}
          >
            {view === 'all' ? 'All trades' : view === 'open' ? 'Open' : 'Settled'}
            <span>{view === 'all' ? walletTrades.length : view === 'open' ? openTrades.length : settledTrades.length}</span>
          </button>
        ))}
      </div>
      {historyError && <p className="trade-action-error" role="status">{historyError}</p>}
      {visibleTrades.length ? (
        <div className="trade-list" role="region" aria-label="Trade history list" tabIndex={0}>
          {visibleTrades.map((trade) => <TradeRow key={trade.id} trade={trade} currency="USD" />)}
        </div>
      ) : (
        <div className="empty-history">
          <span className="empty-icon"><BarChart3 size={17} /></span>
          <span>No trades yet</span>
          <small>Your completed and open trades will appear here.</small>
        </div>
      )}
    </section>
  );
}

export function MarketPilotDashboard() {
  const brandName = useBrandName();
  const market = useMarketData();
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const [kind, setKind] = useState<PracticeKind>('over-under');
  const [contractType, setContractType] = useState(contractDefaults['over-under']);
  const [digit, setDigit] = useState('3');
  const [duration, setDuration] = useState('5');
  const [riseFallDurationUnit, setRiseFallDurationUnit] = useState<'s' | 'm'>('s');
  const [stake, setStake] = useState('1');
  const [quote, setQuote] = useState<PracticeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [alternativeQuote, setAlternativeQuote] = useState<PracticeQuote | null>(null);
  const [alternativeQuoteLoading, setAlternativeQuoteLoading] = useState(false);
  const [alternativeQuoteError, setAlternativeQuoteError] = useState('');
  const [walletBalances, setWalletBalances] = useState<WalletBalances | null>(null);
  const [activeWallet, setActiveWallet] = useState<WalletAccount>('real');
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [tradeActionError, setTradeActionError] = useState('');
  const [cashierError, setCashierError] = useState('');
  const [cashierMessage, setCashierMessage] = useState('');
  const [cashierResetting, setCashierResetting] = useState(false);
  const [cashierTransactions, setCashierTransactions] = useState<CashierTransaction[]>([]);
  const [cashierTransactionsOwner, setCashierTransactionsOwner] = useState<string | null>(null);
  const [cashierTransactionsLoading, setCashierTransactionsLoading] = useState(false);
  const [cashierDepositSuccess, setCashierDepositSuccess] = useState<{
    transactionId: string;
    amount: number;
    welcomeBonus: number;
  } | null>(null);
  const [cashierDepositConfirmation, setCashierDepositConfirmation] = useState<'pending' | 'failed' | null>(null);
  const [cashierTrackedDepositId, setCashierTrackedDepositId] = useState<string | null>(null);
  const [cashierDepositCheckError, setCashierDepositCheckError] = useState('');
  const [cashierKesPerUsd, setCashierKesPerUsd] = useState<number | null>(null);
  const [cashierPaymentMode, setCashierPaymentMode] = useState<'deposit' | 'withdrawal' | null>(null);
  const [cashierPaymentAmount, setCashierPaymentAmount] = useState('10');
  const [cashierPaymentPhone, setCashierPaymentPhone] = useState('');
  const [cashierPaymentPhoneLoading, setCashierPaymentPhoneLoading] = useState(false);
  const [cashierPaymentBusy, setCashierPaymentBusy] = useState(false);
  const [cashierMarketTrends, setCashierMarketTrends] = useState<Record<string, number[]>>({});
  const [sidebarError, setSidebarError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [openingTrade, setOpeningTrade] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiContractType, setAiContractType] = useState('DIGITOVER');
  const [aiPredictionDigit, setAiPredictionDigit] = useState('3');
  const [aiScanRunning, setAiScanRunning] = useState(false);
  const [aiScanProgress, setAiScanProgress] = useState(0);
  const [aiScanRows, setAiScanRows] = useState<AiScanRow[]>([]);
  const [aiSignal, setAiSignal] = useState<AiMarketSignal | null>(null);
  const [aiScanMessage, setAiScanMessage] = useState('');
  const [loadedSignalMessage, setLoadedSignalMessage] = useState('');
  const [aiStake, setAiStake] = useState('1');
  const [aiTakeProfit, setAiTakeProfit] = useState('5');
  const [aiStopLoss, setAiStopLoss] = useState('5');
  const [aiMultiplier, setAiMultiplier] = useState('2');
  const [aiTradeSession, setAiTradeSession] = useState<AiTradeSession | null>(null);
  const [aiTradeMessage, setAiTradeMessage] = useState('');
  const [aiLimitNotification, setAiLimitNotification] = useState<AiLimitNotification | null>(null);
  const [tradeNotifications, setTradeNotifications] = useState<TradeNotification[]>([]);
  const [trades, setTrades] = useState<PracticeTrade[]>([]);
  const [digitExitHighlight, setDigitExitHighlight] = useState<DigitExitHighlight | null>(null);
  const [activeTradeView, setActiveTradeView] = useState<TradeHistoryView>('all');
  const [marketMenuOpen, setMarketMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState<DashboardPage>('hub');
  const [mobileNavigationTab, setMobileNavigationTab] = useState<MobileNavigationTab>('home');
  useEffect(() => {
    if (currentPage === 'cashier') setMobileNavigationTab('wallet');
    else if (currentPage === 'support') setMobileNavigationTab('support');
    else if (currentPage === 'settings') setMobileNavigationTab('profile');
    else if (currentPage === 'hub' && mobileNavigationTab !== 'trade') setMobileNavigationTab('home');
  }, [currentPage, mobileNavigationTab]);
  const tradeCounter = useRef(0);
  const openingTradeRef = useRef(false);
  const aiTradeSessionRef = useRef<AiTradeSession | null>(null);
  const aiScanIdRef = useRef(0);
  const recentSignalSymbolsRef = useRef<string[]>([]);
  const tradeNotificationTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const notifiedTradeIdsRef = useRef(new Set<string>());
  const settlingTradeIdsRef = useRef(new Set<string>());
  const settlementExitTicksRef = useRef(new Map<string, MarketTick>());
  const cashierStatusChecksRef = useRef(new Set<string>());
  const cashierBalanceRefreshesRef = useRef(new Set<string>());
  const cashierStatusBatchRef = useRef(0);
  const digitExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearDigitExitHighlight = useCallback(() => {
    if (digitExitTimerRef.current !== null) clearTimeout(digitExitTimerRef.current);
    digitExitTimerRef.current = null;
    setDigitExitHighlight(null);
  }, []);
  const changeActiveWallet = useCallback((wallet: WalletAccount) => {
    aiScanIdRef.current += 1;
    setAiScanRunning(false);
    setActiveWallet(wallet);
    setAiSignal(null);
    setAiScanRows([]);
    setAiScanProgress(0);
    setAiScanMessage('');
    setTradeActionError('');
    setCashierError('');
    setCashierMessage('');
    setActiveTradeView('all');
    clearDigitExitHighlight();
  }, [clearDigitExitHighlight]);
  const showDigitExitHighlight = useCallback((highlight: DigitExitHighlight) => {
    if (digitExitTimerRef.current !== null) clearTimeout(digitExitTimerRef.current);
    setDigitExitHighlight(highlight);
    digitExitTimerRef.current = setTimeout(() => {
      setDigitExitHighlight((current) => current?.tradeId === highlight.tradeId ? null : current);
      digitExitTimerRef.current = null;
    }, 2_000);
  }, []);
  const authUserIdRef = useRef(authUser?.id);
  authUserIdRef.current = authUser?.id;
  const tickSerialRef = useRef(market.tickSerial);
  tickSerialRef.current = market.tickSerial;
  const marketSelectorRef = useRef<HTMLDivElement>(null);
  const marketSelectorButtonRef = useRef<HTMLButtonElement>(null);
  const marketOptionsRef = useRef<HTMLDivElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const mobileMenuCloseRef = useRef<HTMLButtonElement>(null);
  const onAuthUserChange = useCallback((user: User | null) => setAuthUser(user), []);
  const stopAiTrading = useCallback((message = 'Auto trading stopped.') => {
    if (!aiTradeSessionRef.current) return;
    aiTradeSessionRef.current = null;
    setAiTradeSession(null);
    setAiTradeMessage(message);
  }, []);

  useEffect(() => {
    const session = aiTradeSessionRef.current;
    if (!session) return;
    if (session.accountType !== activeWallet || session.symbol !== market.selectedSymbol) {
      stopAiTrading('Auto trading stopped because the wallet or market changed.');
    } else if (!authUser) {
      stopAiTrading('Auto trading stopped because the account signed out.');
    }
  }, [activeWallet, authUser, market.selectedSymbol, stopAiTrading]);

  useEffect(() => {
    setCashierDepositSuccess(null);
    setCashierDepositConfirmation(null);
    setCashierTrackedDepositId(null);
    setCashierDepositCheckError('');
  }, [authUser?.id]);

  useEffect(() => {
    if (!cashierTrackedDepositId || cashierTransactionsOwner !== authUser?.id) return;
    const transaction = cashierTransactions.find((item) => item.id === cashierTrackedDepositId);
    if (!transaction || transaction.type !== 'deposit') return;

    if (transaction.status === 'completed') {
      setCashierDepositConfirmation(null);
      setCashierDepositSuccess({
        transactionId: transaction.id,
        amount: transaction.amount,
        welcomeBonus: transaction.welcomeBonus ?? 0,
      });
      setCashierDepositCheckError('');
    } else if (transaction.status === 'failed' || transaction.status === 'declined') {
      setCashierDepositSuccess(null);
      setCashierDepositConfirmation('failed');
    }
  }, [authUser?.id, cashierTrackedDepositId, cashierTransactions, cashierTransactionsOwner]);

  useEffect(() => {
    if (!authUser?.id || !cashierTrackedDepositId || cashierTransactionsOwner !== authUser.id) return;
    const transaction = cashierTransactions.find((item) => item.id === cashierTrackedDepositId);
    if (
      transaction?.type !== 'deposit' ||
      transaction.status !== 'completed' ||
      cashierBalanceRefreshesRef.current.has(transaction.id)
    ) return;

    const userId = authUser.id;
    cashierBalanceRefreshesRef.current.add(transaction.id);
    let active = true;
    const refreshBalance = async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient()
          .from('marketpilot_wallets')
          .select('balance')
          .eq('user_id', userId)
          .eq('account_type', 'real')
          .maybeSingle();
        if (!active) return;
        if (error) throw error;
        const balance = data ? storedNumber(data.balance) : null;
        if (balance === null || balance < 0) throw new Error('Real wallet balance returned an invalid value.');
        setWalletBalances((current) => current ? { ...current, real: balance } : current);
      } catch (error) {
        cashierBalanceRefreshesRef.current.delete(transaction.id);
        if (active && authUserIdRef.current === userId) {
          setCashierError(userFacingError(error, 'Real wallet balance could not be refreshed.', brandName));
        }
      }
    };
    void refreshBalance();

    return () => {
      active = false;
    };
  }, [authUser?.id, cashierTrackedDepositId, cashierTransactions, cashierTransactionsOwner]);

  useEffect(() => {
    if (
      cashierPaymentMode !== 'deposit' ||
      (!cashierDepositSuccess && cashierDepositConfirmation !== 'failed')
    ) return;
    const timeoutId = window.setTimeout(() => {
      setCashierPaymentMode(null);
      setCashierDepositSuccess(null);
      setCashierDepositConfirmation(null);
      setCashierTrackedDepositId(null);
    }, 3_000);
    return () => window.clearTimeout(timeoutId);
  }, [cashierDepositConfirmation, cashierDepositSuccess, cashierPaymentMode]);

  const selectedMarket = market.symbols.find((item) => item.symbol === market.selectedSymbol);
  const latestLiveTick = [...market.liveTicks].reverse().find((tick) => tick.symbol === market.selectedSymbol) ?? null;
  const latestHistoricalTick = market.chartTicks.at(-1) ?? null;
  const currentTick = latestLiveTick ?? latestHistoricalTick;
  const precision = precisionFromPip(currentTick?.pipSize ?? selectedMarket?.pipSize ?? 0.01);
  const formattedPrice = currentTick
    ? `${currentTick.quote.toFixed(precision)}${activeWallet === 'real' ? getMarketPilotTickDigit(currentTick) : ''}`
    : null;
  const pricePrefix = formattedPrice?.slice(0, -1) ?? '';
  const priceLastDigit = formattedPrice?.at(-1);
  const contractTypes = CONTRACT_TYPES[kind];
  const tickContracts = useMemo(
    () => market.contracts.filter(supportsTickDuration),
    [market.contracts],
  );
  const selectableContracts = useMemo(
    () => kind === 'rise-fall'
      ? market.contracts.filter((contract) => contract.contract_type === 'CALL' || contract.contract_type === 'PUT')
      : tickContracts,
    [kind, market.contracts, tickContracts],
  );
  const availableChoices = useMemo(
    () => contractTypes.filter((type) => selectableContracts.some((contract) => contract.contract_type === type)),
    [contractTypes, selectableContracts],
  );
  const selectedContractType = availableChoices.includes(contractType)
    ? contractType
    : availableChoices[0] ?? contractType;
  const contractInfo = selectableContracts.find((contract) => contract.contract_type === selectedContractType);
  const durationUnit: TradeDurationUnit = kind === 'rise-fall' ? riseFallDurationUnit : 't';
  const durationLimits = kind === 'rise-fall'
    ? { min: 1, max: 60, unit: riseFallDurationUnit }
    : { min: 1, max: 15, unit: 't' };
  const digitValue = Number(digit);
  const digitIsValid = digit.trim() !== '' && Number.isInteger(digitValue) && digitValue >= 0 && digitValue <= 9;
  const digitError = digit.trim() === '' || digitIsValid
    ? ''
    : 'Digit must be between 0 and 9.';
  const durationValue = Number(duration);
  const durationUnitLabel = durationUnit === 't' ? 'ticks' : durationUnit === 's' ? 'seconds' : 'minutes';
  const durationError = duration.trim() === ''
    ? ''
    : !Number.isInteger(durationValue)
      ? `Duration must be a whole number of ${durationUnitLabel}.`
      : durationValue < durationLimits.min || durationValue > durationLimits.max
        ? `Duration for ${kindLabels[kind]} must be between ${durationLimits.min} and ${durationLimits.max} ${durationUnitLabel}.`
        : '';
  const durationIsValid = duration.trim() !== '' && durationError === '';
  const stakeValue = Number(stake);
  const stakeIsValid = stake.trim() !== '' && Number.isFinite(stakeValue) && stakeValue > 0;
  const aiDigitValue = Number(aiPredictionDigit);
  const aiStakeValue = Number(aiStake);
  const aiTakeProfitValue = Number(aiTakeProfit);
  const aiStopLossValue = Number(aiStopLoss);
  const aiMultiplierValue = Number(aiMultiplier);
  const aiHasDigitBarrier = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(aiContractType);
  const aiDigitMinimum = aiContractType === 'DIGITOVER' ? 1 : aiContractType === 'DIGITUNDER' ? 6 : 0;
  const aiDigitMaximum = aiContractType === 'DIGITOVER' ? 3 : aiContractType === 'DIGITUNDER' ? 8 : 9;
  const aiDigitIsValid = aiPredictionDigit.trim() !== '' &&
    Number.isInteger(aiDigitValue) &&
    aiDigitValue >= aiDigitMinimum &&
    aiDigitValue <= aiDigitMaximum;
  const aiStakeIsValid = aiStake.trim() !== '' &&
    Number.isFinite(aiStakeValue) &&
    aiStakeValue >= 0.35 &&
    Math.round(aiStakeValue * 100) === aiStakeValue * 100;
  const aiRiskLimitsAreValid = aiTakeProfit.trim() !== '' &&
    Number.isFinite(aiTakeProfitValue) &&
    aiTakeProfitValue > 0 &&
    aiStopLoss.trim() !== '' &&
    Number.isFinite(aiStopLossValue) &&
    aiStopLossValue > 0 &&
    aiStakeIsValid &&
    aiMultiplier.trim() !== '' &&
    Number.isFinite(aiMultiplierValue) &&
    aiMultiplierValue >= 1.01;
  const safeDuration = durationIsValid ? durationValue : durationLimits.min;
  const alternativeContractType = contractTypes.find((type) => type !== selectedContractType) ?? null;
  const alternativeDurationLimits = durationLimits;
  const alternativeSafeDuration = safeDuration;
  const marketOpen = !!selectedMarket?.exchangeOpen && !selectedMarket.suspended;
  const activeWalletBalance = walletBalances?.[activeWallet] ?? 0;
  const activeDigit = currentTick
    ? activeWallet === 'real'
      ? getMarketPilotTickDigit(currentTick)
      : getLastDigit(currentTick)
    : null;
  const activeDigitTrade = trades.find((trade) =>
    trade.status === 'Open' &&
    trade.symbol === market.selectedSymbol &&
    trade.contractType.startsWith('DIGIT'),
  );
  const selectedDigitExitHighlight = digitExitHighlight?.symbol === market.selectedSymbol
    ? digitExitHighlight
    : null;
  const digitExitDescription = selectedDigitExitHighlight
    ? ` The ${selectedDigitExitHighlight.outcome} trade exit digit ${selectedDigitExitHighlight.digit} is highlighted temporarily.`
    : '';
  const pointerDigit = activeDigitTrade ? activeDigit : selectedDigitExitHighlight?.digit ?? activeDigit;
  const digitPercentages = useMemo(() => {
    const ticksBeforeLatest = market.chartTicks.slice(0, -1).slice(-1_000);
    const counts = Array.from({ length: 10 }, () => 0);
    for (const tick of ticksBeforeLatest) {
      const lastDigit = activeWallet === 'real'
        ? getMarketPilotTickDigit(tick)
        : getLastDigit(tick);
      counts[lastDigit] += 1;
    }
    return counts.map((count) => ticksBeforeLatest.length
      ? (count / ticksBeforeLatest.length) * 100
      : null);
  }, [activeWallet, market.chartTicks]);
  const knownDigitPercentages = digitPercentages.filter((percentage): percentage is number => percentage !== null);
  const highestDigitPercentage = knownDigitPercentages.length ? Math.max(...knownDigitPercentages) : null;
  const lowestDigitPercentage = knownDigitPercentages.length ? Math.min(...knownDigitPercentages) : null;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!authUser?.id) return;
    const supabase = getSupabaseBrowserClient();
    let requestInFlight = false;
    const recordActivity = async () => {
      if (document.visibilityState !== 'visible' || requestInFlight) return;
      requestInFlight = true;
      try {
        const { error } = await supabase.rpc('marketpilot_record_activity');
        if (error) console.error('User activity heartbeat failed.', error.message);
      } catch (error) {
        console.error('User activity heartbeat failed.', error);
      } finally {
        requestInFlight = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void recordActivity();
    };

    void recordActivity();
    const intervalId = window.setInterval(() => void recordActivity(), 30_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onVisibilityChange);
    };
  }, [authUser?.id]);

  useEffect(() => {
    if (market.connectionState !== 'connected') return;
    const latestTrends = market.tickEvents.reduce<Record<string, number[]>>((current, { tick }) => {
      const prices = current[tick.symbol] ?? [];
      current[tick.symbol] = [...prices, tick.quote].slice(-30);
      return current;
    }, {});
    if (!Object.keys(latestTrends).length) return;
    setCashierMarketTrends((current) => ({ ...current, ...latestTrends }));
  }, [market.connectionState, market.tickEvents]);

  useEffect(() => () => {
    if (digitExitTimerRef.current !== null) clearTimeout(digitExitTimerRef.current);
    tradeNotificationTimersRef.current.forEach((timer) => clearTimeout(timer));
    tradeNotificationTimersRef.current.clear();
  }, []);

  useEffect(() => {
    let active = true;
    aiScanIdRef.current += 1;
    setAiScanRunning(false);
    setAiSignal(null);
    setAiScanRows([]);
    setAiScanProgress(0);
    setAiScanMessage('');
    clearDigitExitHighlight();
    setActiveWallet('real');
    setWalletBalances(null);
    setWalletError('');
    setHistoryError('');
    setTradeActionError('');
    setOpeningTrade(false);
    openingTradeRef.current = false;
    settlingTradeIdsRef.current.clear();
    settlementExitTicksRef.current.clear();
    setTrades([]);

    if (!authUser) {
      setWalletLoading(false);
      return () => {
        active = false;
      };
    }

    setWalletLoading(true);
    const loadAccountData = async () => {
      try {
        const supabase = getSupabaseBrowserClient();
        const [walletResult, tradeResult] = await Promise.all([
          supabase
            .from('marketpilot_wallets')
            .select('account_type,balance')
            .eq('user_id', authUser.id),
          supabase
            .from('marketpilot_practice_trades')
            .select('*')
            .eq('user_id', authUser.id)
            .order('created_at', { ascending: false })
            .limit(100),
        ]);
        if (!active) return;
        if (walletResult.error) throw walletResult.error;

        const balances: Partial<WalletBalances> = {};
        for (const row of walletResult.data ?? []) {
          const accountType: unknown = row.account_type;
          if (accountType !== 'real' && accountType !== 'demo') continue;
          const value = storedNumber(row.balance);
          if (value === null || value < 0) throw new Error('Invalid wallet balance.');
          balances[accountType] = value;
        }
        if (balances.real === undefined || balances.demo === undefined) {
          throw new Error('Wallet balances have not been initialized.');
        }
        setWalletBalances({ real: balances.real, demo: balances.demo });
        setWalletLoading(false);

        if (tradeResult.error) {
          setHistoryError('Trade history could not be loaded.');
          return;
        }
        const savedTrades = (tradeResult.data ?? []).map((row) => parseStoredTrade(row, tickSerialRef.current));
        if (savedTrades.some((trade) => trade === null)) {
          setHistoryError('Some saved trades could not be loaded.');
          return;
        }
        setTrades(savedTrades.filter((trade): trade is PracticeTrade => trade !== null));
      } catch {
        if (!active) return;
        setWalletError('Wallets are unavailable. Apply the wallet migration and reload.');
        setWalletLoading(false);
      }
    };

    void loadAccountData();
    return () => {
      active = false;
    };
  }, [authUser?.id, clearDigitExitHighlight]);

  useEffect(() => {
    if (!authUser?.id || currentPage !== 'cashier') {
      if (!authUser?.id) {
        setCashierTransactions([]);
        setCashierTransactionsOwner(null);
        setCashierKesPerUsd(null);
        setCashierDepositSuccess(null);
      }
      setCashierTransactionsLoading(false);
      return;
    }

    let active = true;
    setCashierTransactionsLoading(true);
    const supabase = getSupabaseBrowserClient();
    void Promise.all([
      loadCashierTransactions(authUser.id),
      supabase.rpc('marketpilot_get_kes_per_usd'),
    ]).then(([transactions, rateResult]) => {
      if (!active) return;
      if (rateResult.error) throw rateResult.error;
      const rate = storedNumber(rateResult.data);
      setCashierTransactions(transactions);
      setCashierTransactionsOwner(authUser.id);
      setCashierKesPerUsd(rate !== null && rate > 0 ? rate : null);
      setCashierError('');
    }).catch((error: unknown) => {
      if (!active) return;
      setCashierError(userFacingError(error, 'Cashier information could not be loaded.', brandName));
    }).finally(() => {
      if (active) setCashierTransactionsLoading(false);
    });

    return () => {
      active = false;
    };
  }, [authUser?.id, currentPage]);

  useEffect(() => {
    if (!cashierPaymentMode) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !cashierPaymentBusy) setCashierPaymentMode(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [cashierPaymentBusy, cashierPaymentMode]);

  useEffect(() => {
    if (!cashierPaymentMode || !authUser?.id) {
      setCashierPaymentPhoneLoading(false);
      return;
    }

    let active = true;
    setCashierPaymentPhoneLoading(true);
    const loadPhone = async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient()
          .from('marketpilot_profiles')
          .select('phone_e164')
          .eq('id', authUser.id)
          .maybeSingle();
        if (!active) return;
        if (error) throw error;
        if (typeof data?.phone_e164 !== 'string') {
          throw new Error('A phone number is not available on your account.');
        }
        setCashierPaymentPhone(data.phone_e164);
      } catch (error) {
        if (active) {
          setCashierPaymentPhone('');
          setCashierError(userFacingError(error, 'Your account phone number could not be loaded.', brandName));
        }
      } finally {
        if (active) setCashierPaymentPhoneLoading(false);
      }
    };
    void loadPhone();

    return () => {
      active = false;
    };
  }, [authUser?.id, cashierPaymentMode]);

  const hasPendingCashierDeposit = cashierTransactionsOwner === authUser?.id &&
    cashierTransactions.some((transaction) => transaction.type === 'deposit' && transaction.status === 'pending');

  useEffect(() => {
    if (!authUser?.id || currentPage !== 'cashier') return;
    const userId = authUser.id;
    const intervalId = window.setInterval(() => {
      void loadCashierTransactions(userId).then((transactions) => {
        if (authUserIdRef.current === userId) {
          setCashierTransactions(transactions);
          setCashierTransactionsOwner(userId);
        }
      }).catch((error: unknown) => {
        if (authUserIdRef.current === userId) {
          setCashierError(userFacingError(error, 'Transaction history could not be refreshed.', brandName));
        }
      });
    }, hasPendingCashierDeposit ? 5_000 : 20_000);
    return () => window.clearInterval(intervalId);
  }, [authUser?.id, currentPage, hasPendingCashierDeposit]);

  const pendingDepositIds = cashierTransactionsOwner === authUser?.id
    ? cashierTransactions
      .filter((transaction) => transaction.type === 'deposit' && transaction.status === 'pending')
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .map((transaction) => transaction.id)
      .join(',')
    : '';

  useEffect(() => {
    if (!authUser?.id || !pendingDepositIds) return;
    const userId = authUser.id;
    const transactionIds = pendingDepositIds.split(',');
    cashierStatusBatchRef.current = 0;
    const checkPendingDeposits = async () => {
      const start = cashierStatusBatchRef.current % transactionIds.length;
      const batch = Array.from({ length: Math.min(5, transactionIds.length) }, (_, index) =>
        transactionIds[(start + index) % transactionIds.length],
      );
      cashierStatusBatchRef.current = (start + batch.length) % transactionIds.length;
      await Promise.all(batch.map(async (transactionId) => {
        if (cashierStatusChecksRef.current.has(transactionId)) return;
        cashierStatusChecksRef.current.add(transactionId);
        try {
          const response = await fetch('/api/payments/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transactionId }),
            cache: 'no-store',
          });
          const result: unknown = await response.json();
          if (authUserIdRef.current !== userId) return;
          if (!response.ok || !result || typeof result !== 'object') {
            const resultRecord = result && typeof result === 'object'
              ? result as Record<string, unknown>
              : null;
            setCashierDepositCheckError(
              typeof resultRecord?.error === 'string'
                ? resultRecord.error
                : 'Deposit confirmation is temporarily unavailable. Retrying automatically.',
            );
            return;
          }
          const resultRecord = result as Record<string, unknown>;
          const status = resultRecord.status;
          if (status === 'pending') {
            setCashierDepositCheckError(
              typeof resultRecord.message === 'string' ? resultRecord.message : '',
            );
            return;
          }
          setCashierDepositCheckError('');
          if (status !== 'completed' && status !== 'failed') return;
          setCashierTransactions((current) => current.map((transaction) =>
            transaction.id === transactionId ? { ...transaction, status } : transaction,
          ));
          if (status === 'completed') {
            setCashierDepositConfirmation(null);
            const balance = storedNumber(resultRecord.balance);
            if (balance !== null && authUserIdRef.current === userId) {
              setWalletBalances((current) => current ? { ...current, real: balance } : current);
            }
            const amount = storedNumber(resultRecord.amountUsd);
            if (amount !== null && amount > 0) {
              setCashierDepositSuccess({
                transactionId,
                amount,
                welcomeBonus: storedNumber(resultRecord.welcomeBonusUsd) ?? 0,
              });
            }
          } else {
            setCashierDepositConfirmation('failed');
          }
        } catch {
          if (authUserIdRef.current === userId) {
            setCashierDepositCheckError('Deposit confirmation is temporarily unavailable. Retrying automatically.');
          }
        } finally {
          cashierStatusChecksRef.current.delete(transactionId);
        }
      }));
    };

    void checkPendingDeposits();
    const intervalId = window.setInterval(() => void checkPendingDeposits(), 3_000);
    return () => window.clearInterval(intervalId);
  }, [authUser?.id, pendingDepositIds]);

  useEffect(() => {
    if (!availableChoices.length) return;
    if (!availableChoices.includes(contractType)) setContractType(availableChoices[0]);
  }, [availableChoices, contractType]);

  useEffect(() => {
    if (
      market.connectionState !== 'connected' ||
      !market.selectedSymbol ||
      !marketOpen ||
      !availableChoices.includes(selectedContractType) ||
      !stakeIsValid ||
      !durationIsValid ||
      (['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(selectedContractType) && !digitIsValid)
    ) {
      setQuote(null);
      setQuoteLoading(false);
      setQuoteError('');
      return;
    }

    let cancelled = false;
    setQuote(null);
    setQuoteError('');
    setQuoteLoading(true);
    const timer = setTimeout(() => {
      if (cancelled) return;
      const payout = getSimulatedContractPayout(
        selectedContractType,
        digitIsValid ? digitValue : null,
        stakeValue,
      );
      if (payout === null) {
        setQuoteError('A payout is not available for these conditions.');
      } else {
        setQuote({ askPrice: stakeValue, payout });
      }
      setQuoteLoading(false);
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    availableChoices,
    digit,
    digitIsValid,
    duration,
    durationIsValid,
    market.connectionState,
    marketOpen,
    market.selectedSymbol,
    safeDuration,
    selectedContractType,
    stakeIsValid,
    stakeValue,
    stake,
  ]);

  useEffect(() => {
    if (
      !alternativeContractType ||
      !availableChoices.includes(alternativeContractType) ||
      market.connectionState !== 'connected' ||
      !market.selectedSymbol ||
      !marketOpen ||
      !stakeIsValid ||
      !durationIsValid ||
      (alternativeContractType !== null &&
        ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(alternativeContractType) &&
        !digitIsValid)
    ) {
      setAlternativeQuote(null);
      setAlternativeQuoteLoading(false);
      setAlternativeQuoteError('');
      return;
    }

    let cancelled = false;
    setAlternativeQuote(null);
    setAlternativeQuoteError('');
    setAlternativeQuoteLoading(true);
    const timer = setTimeout(() => {
      if (cancelled) return;
      const payout = getSimulatedContractPayout(
        alternativeContractType,
        digitIsValid ? digitValue : null,
        stakeValue,
      );
      if (payout === null) {
        setAlternativeQuoteError('A payout is not available for these conditions.');
      } else {
        setAlternativeQuote({ askPrice: stakeValue, payout });
      }
      setAlternativeQuoteLoading(false);
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    alternativeContractType,
    alternativeSafeDuration,
    availableChoices,
    digit,
    digitIsValid,
    duration,
    durationIsValid,
    market.connectionState,
    marketOpen,
    market.selectedSymbol,
    stakeIsValid,
    stakeValue,
    stake,
  ]);

  useEffect(() => {
    if (!market.tickEvents.length) return;
    setTrades((previous) => previous.map((trade) => {
      if (trade.status !== 'Open') return trade;
      const relevantTicks = market.tickEvents.filter(({ serial, tick }) => (
        (trade.durationUnit === 't' ? serial > trade.entrySerial : tick.epoch > trade.entryEpoch) &&
        tick.symbol === trade.symbol
      ));
      const latestTick = relevantTicks.at(-1)?.tick;
      const elapsed = trade.durationUnit === 't'
        ? Math.min(relevantTicks.length, trade.duration)
        : Math.min(
          trade.duration,
          Math.floor(Math.max(0, (latestTick?.epoch ?? trade.entryEpoch) - trade.entryEpoch) /
            (trade.durationUnit === 'm' ? 60 : 1)),
        );
      if (!elapsed || elapsed === trade.elapsed) return trade;
      return { ...trade, elapsed };
    }));
  }, [market.tickEvents]);

  useEffect(() => {
    if (!authUser || !market.tickEvents.length) return;
    for (const trade of trades) {
      const settlementKey = `${authUser.id}:${trade.id}`;
      if (
        trade.status !== 'Open' ||
        settlingTradeIdsRef.current.has(settlementKey)
      ) continue;

      const ticksAfterEntry = market.tickEvents.filter(({ serial, tick }) => (
        (trade.durationUnit === 't' ? serial > trade.entrySerial : tick.epoch > trade.entryEpoch) &&
        tick.symbol === trade.symbol
      ));
      const ticksForSettlement = ticksAfterEntry.map(({ tick }) => tick);
      const exitTick = settlementExitTicksRef.current.get(settlementKey)
        ?? (trade.durationUnit === 't'
          ? ticksForSettlement[trade.duration - 1]
          : findDurationExpiryTick(ticksForSettlement, trade.entryEpoch, trade.duration, trade.durationUnit));
      if (!exitTick) continue;
      settlementExitTicksRef.current.set(settlementKey, exitTick);

      const userId = authUser.id;
      settlingTradeIdsRef.current.add(settlementKey);
      const settleTrade = async () => {
        try {
          const supabase = getSupabaseBrowserClient();
          let resultData: unknown;
          let settledExitTick = exitTick;
          let settledExitDigit = getLastDigit(exitTick);
          if (trade.accountType === 'real') {
            const response = await fetch('/api/trading/real/settle', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                tradeId: trade.id,
                symbol: trade.symbol,
                entryEpoch: trade.entryEpoch,
              }),
            });
            const responseData: unknown = await response.json();
            if (!response.ok) {
              const errorMessage = isRecord(responseData) && typeof responseData.error === 'string'
                ? adaptBrandError(responseData.error, brandName)
                : 'The Real wallet trade could not be settled. It will retry automatically.';
              throw new Error(errorMessage);
            }
            if (!isRecord(responseData)) {
              throw new Error('The Real wallet returned invalid settlement details.');
            }
            if (responseData.status === 'open') return;
            const exitPrice = storedNumber(responseData.exitPrice);
            const exitPipSize = storedNumber(responseData.exitPipSize);
            const exitDigit = storedNumber(responseData.exitDigit);
            const exitEpoch = storedNumber(responseData.exitEpoch);
            if (
              exitPrice === null ||
              exitPipSize === null ||
              exitDigit === null ||
              !Number.isInteger(exitDigit) ||
              exitDigit < 0 ||
              exitDigit > 9 ||
              exitEpoch === null
            ) {
              throw new Error('The Real wallet returned incomplete settlement details.');
            }
            settledExitTick = {
              symbol: trade.symbol,
              quote: exitPrice,
              pipSize: exitPipSize,
              epoch: exitEpoch,
            };
            settledExitDigit = exitDigit;
            resultData = responseData;
          } else {
            const response = await fetch('/api/trading/demo/settle', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                tradeId: trade.id,
                symbol: trade.symbol,
                entryEpoch: trade.entryEpoch,
              }),
            });
            const responseData: unknown = await response.json();
            if (!response.ok) {
              const errorMessage = isRecord(responseData) && typeof responseData.error === 'string'
                ? adaptBrandError(responseData.error, brandName)
                : 'The Demo wallet trade could not be settled. It will retry automatically.';
              throw new Error(errorMessage);
            }
            if (!isRecord(responseData)) {
              throw new Error('The Demo wallet returned invalid settlement details.');
            }
            if (responseData.status === 'open') return;
            const exitPrice = storedNumber(responseData.exitPrice);
            const exitPipSize = storedNumber(responseData.exitPipSize);
            const exitDigit = storedNumber(responseData.exitDigit);
            const exitEpoch = storedNumber(responseData.exitEpoch);
            if (
              exitPrice === null ||
              exitPipSize === null ||
              exitDigit === null ||
              !Number.isInteger(exitDigit) ||
              exitDigit < 0 ||
              exitDigit > 9 ||
              exitEpoch === null
            ) {
              throw new Error('The Demo wallet returned incomplete settlement details.');
            }
            settledExitTick = {
              symbol: trade.symbol,
              quote: exitPrice,
              pipSize: exitPipSize,
              epoch: exitEpoch,
            };
            settledExitDigit = exitDigit;
            resultData = responseData;
          }

          let settlement = parseSettlementResult(resultData);
          if (!settlement) {
            const result = isRecord(resultData) ? resultData : null;
            if (
              result?.outcomeSource === 'test_simulation' &&
              (result.status === 'won' || result.status === 'lost')
            ) {
              const balance = storedNumber(result.balance);
              if (balance === null || balance < 0) {
                throw new Error('The database returned an invalid wallet balance for a legacy trade.');
              }
              if (authUserIdRef.current === userId) {
                setWalletBalances((current) => current
                  ? { ...current, [trade.accountType]: balance }
                  : current);
                setTrades((current) => current.filter((item) => item.id !== trade.id));
                if (aiTradeSessionRef.current?.lastTradeId === trade.id) {
                  stopAiTrading('Auto trading stopped because this legacy trade has no verified profit result.');
                }
                setTradeActionError('');
              }
              return;
            }

            const balance = storedNumber(result?.balance ?? resultData);
            if (balance === null || balance < 0) {
              throw new Error(
                'Supabase returned no valid wallet balance for this settlement. Confirm the required database migrations were applied to the project configured in this app.',
              );
            }
            const { data: savedTrade, error: readError } = await supabase
              .from('marketpilot_practice_trades')
              .select('*')
              .eq('user_id', userId)
              .eq('id', trade.id)
              .eq('account_type', trade.accountType)
              .maybeSingle();
            if (readError) {
              throw new Error(`The trade balance was updated, but its saved result could not be loaded: ${readError.message}`);
            }
            settlement = parsePersistedSettlement(savedTrade, balance, trade.entrySerial);
          }
          if (!settlement || settlement.balance < 0) {
            throw new Error('The database returned a balance but did not save a completed trade result.');
          }
          settlementExitTicksRef.current.delete(settlementKey);
          if (authUserIdRef.current === userId) {
            setWalletBalances((current) => current
              ? { ...current, [trade.accountType]: settlement.balance }
              : current);
            if (!notifiedTradeIdsRef.current.has(trade.id)) {
              notifiedTradeIdsRef.current.add(trade.id);
              const tradeNotification: TradeNotification = {
                id: `${trade.id}-${settledExitTick.epoch}`,
                outcome: settlement.status,
                amount: Math.abs(settlement.profit),
                marketName: market.symbols.find((symbol) => symbol.symbol === trade.symbol)?.name ?? trade.symbol,
                contractLabel: trade.contractLabel,
              };
              setTradeNotifications((current) => [...current, tradeNotification]);
              const notificationTimer = setTimeout(() => {
                setTradeNotifications((current) => current.filter((item) => item.id !== tradeNotification.id));
                tradeNotificationTimersRef.current.delete(tradeNotification.id);
              }, 3_000);
              tradeNotificationTimersRef.current.set(tradeNotification.id, notificationTimer);
            }
            setTrades((current) => current.map((item) => item.id === trade.id ? {
              ...item,
              elapsed: trade.duration,
              status: settlement.status === 'won' ? 'Won' : 'Lost',
              exitPrice: settledExitTick.quote,
              exitPipSize: settledExitTick.pipSize,
              exitDigit: settledExitDigit,
              exitEpoch: settledExitTick.epoch,
              payout: settlement.payout,
              profit: settlement.profit,
            } : item));
            const aiSession = aiTradeSessionRef.current;
            if (aiSession?.lastTradeId === trade.id) {
              const realizedProfit = Number((aiSession.realizedProfit + settlement.profit).toFixed(2));
              if (realizedProfit >= aiSession.takeProfit) {
                setAiLimitNotification({ outcome: 'take-profit', netProfit: realizedProfit });
                stopAiTrading(`Take-profit reached at $${realizedProfit.toFixed(2)} net. Auto trading stopped.`);
              } else if (realizedProfit <= -aiSession.stopLoss) {
                setAiLimitNotification({ outcome: 'stop-loss', netProfit: realizedProfit });
                stopAiTrading(`Stop-loss reached at $${realizedProfit.toFixed(2)} net. Auto trading stopped.`);
              } else {
                const nextStake = settlement.status === 'won'
                  ? aiSession.baseStake
                  : Number((aiSession.currentStake * aiSession.multiplier).toFixed(2));
                if (nextStake > settlement.balance) {
                  stopAiTrading('Auto trading stopped because the next multiplied stake exceeds the available wallet balance.');
                } else {
                  const updatedSession = {
                    ...aiSession,
                    realizedProfit,
                    currentStake: nextStake,
                    lastTradeId: null,
                    lastTickSerial: market.getCurrentTickSerial(),
                    pending: false,
                  };
                  aiTradeSessionRef.current = updatedSession;
                  setAiTradeSession(updatedSession);
                }
              }
            }
            if (trade.accountType === activeWallet && trade.contractType.startsWith('DIGIT')) {
              showDigitExitHighlight({
                tradeId: trade.id,
                symbol: trade.symbol,
                digit: settledExitDigit,
                outcome: settlement.status === 'won' ? 'win' : 'loss',
              });
            }
            if (trade.accountType === activeWallet) setTradeActionError('');
          }
        } catch (error) {
          console.error('Trade settlement failed.', error);
          if (authUserIdRef.current === userId && trade.accountType === activeWallet) {
            setTradeActionError(
              error instanceof Error
                ? adaptBrandError(error.message, brandName)
                : 'Trade settlement failed. It will retry automatically.',
            );
          }
        } finally {
          settlingTradeIdsRef.current.delete(settlementKey);
        }
      };
      void settleTrade();
    }
  }, [activeWallet, authUser?.id, market.getCurrentTickSerial, market.tickEvents, showDigitExitHighlight, stopAiTrading, trades]);

  const chooseKind = (nextKind: PracticeKind) => {
    setKind(nextKind);
    setContractType(contractDefaults[nextKind]);
    const minDuration = nextKind === 'rise-fall' ? 10 : 1;
    const maxDuration = nextKind === 'rise-fall' ? 30 : 15;
    const currentDuration = Number(duration);
    if (
      !Number.isInteger(currentDuration) ||
      currentDuration < minDuration ||
      currentDuration > maxDuration
    ) {
      setDuration(String(minDuration));
    }
  };

  const resetDemoWallet = async () => {
    if (!authUser || !walletBalances || walletLoading || walletError || cashierResetting) return;

    const userId = authUser.id;
    setCashierResetting(true);
    setCashierError('');
    setCashierMessage('');
    try {
      const { data, error } = await getSupabaseBrowserClient().rpc('marketpilot_reset_demo_wallet');
      if (error) throw error;
      const balance = storedNumber(data);
      if (balance !== 10000) throw new Error('The wallet returned an unexpected reset balance.');
      if (authUserIdRef.current !== userId) return;
      setWalletBalances((current) => current ? { ...current, demo: balance } : current);
      setCashierMessage('Starter balance reset to $10,000.00.');
    } catch (error) {
      if (authUserIdRef.current === userId) {
        setCashierError(userFacingError(error, 'The Starter balance could not be reset.', brandName));
      }
    } finally {
      setCashierResetting(false);
    }
  };

  const openCashierPayment = (mode: 'deposit' | 'withdrawal') => {
    if (!authUser || cashierPaymentBusy) return;

    setCurrentPage('cashier');
    setMobileMenuOpen(false);
    changeActiveWallet('real');
    setCashierError('');
    setCashierMessage('');
    setCashierDepositSuccess(null);
    setCashierDepositConfirmation(null);
    if (mode === 'deposit') setCashierTrackedDepositId(null);
    if (mode === 'withdrawal' && Number(cashierPaymentAmount) < 20) setCashierPaymentAmount('20');
    setCashierPaymentMode(mode);
  };

  const submitCashierPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!authUser || activeWallet !== 'real' || !cashierPaymentMode || cashierPaymentBusy) return;

    const amountUsd = Number(cashierPaymentAmount);
    const minimumAmount = cashierPaymentMode === 'deposit' ? 5 : 20;
    if (!Number.isFinite(amountUsd) || amountUsd < minimumAmount || (cashierPaymentMode === 'deposit' && amountUsd > 500)) {
      setCashierError(cashierPaymentMode === 'deposit'
        ? 'Enter a deposit amount between $5.00 and $500.00.'
        : 'Enter a withdrawal amount of at least $20.00.');
      return;
    }
    if (cashierPaymentMode === 'deposit' && !cashierPaymentPhone.trim()) {
      setCashierError('Enter the phone number for the payment prompt.');
      return;
    }
    if (cashierPaymentMode === 'withdrawal' && !cashierPaymentPhone.trim()) {
      setCashierError('Enter the phone number that will receive the withdrawal.');
      return;
    }

    const userId = authUser.id;
    const mode = cashierPaymentMode;
    setCashierPaymentBusy(true);
    setCashierError('');
    setCashierMessage('');
    try {
      const response = await fetch(`/api/payments/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountUsd,
          phone: cashierPaymentPhone.trim(),
        }),
      });
      const result: unknown = await response.json();
      if (!result || typeof result !== 'object') {
        throw new Error('The payment service returned an invalid response.');
      }
      const resultRecord = result as Record<string, unknown>;
      const transactionId = resultRecord.transactionId;
      const pendingDeposit = mode === 'deposit' &&
        typeof transactionId === 'string' &&
        resultRecord.status === 'pending';
      if (!response.ok && !pendingDeposit) {
        throw new Error(typeof resultRecord.error === 'string'
          ? resultRecord.error
          : 'The payment request could not be completed.');
      }

      if (typeof transactionId !== 'string') {
        throw new Error('The payment service did not return a transaction reference.');
      }

      if (mode === 'deposit' && resultRecord.status === 'pending') {
        const pendingAmount = storedNumber(resultRecord.amountUsd) ?? amountUsd;
        setCashierTransactions((current) => current.some((transaction) => transaction.id === transactionId)
          ? current
          : [...current, {
            id: transactionId,
            accountType: 'real',
            type: 'deposit',
            status: 'pending',
            amount: pendingAmount,
            welcomeBonus: undefined,
            createdAt: new Date().toISOString(),
          }]);
        setCashierTransactionsOwner(userId);
      }

      const rate = storedNumber(resultRecord.kesPerUsd);
      if (rate !== null && rate > 0) setCashierKesPerUsd(rate);
      const balance = storedNumber(resultRecord.balance);
      if (mode === 'withdrawal' && balance !== null && authUserIdRef.current === userId) {
        setWalletBalances((current) => current ? { ...current, real: balance } : current);
      }

      if (mode === 'deposit') {
        setCashierTrackedDepositId(transactionId);
        setCashierDepositConfirmation('pending');
      } else {
        setCashierPaymentMode(null);
      }
      setCashierMessage(mode === 'deposit'
        ? ''
        : 'Withdrawal requested. The amount is reserved while an administrator processes it.');
      try {
        const transactions = await loadCashierTransactions(userId);
        if (authUserIdRef.current === userId) {
          setCashierTransactions(transactions);
          setCashierTransactionsOwner(userId);
        }
      } catch {
        setCashierError('The request was accepted, but transaction history could not be refreshed.');
      }
    } catch (error) {
      setCashierError(userFacingError(error, 'The payment request could not be completed.', brandName));
    } finally {
      setCashierPaymentBusy(false);
    }
  };

  const signOut = async () => {
    if (!authUser || signingOut) return;

    const userId = authUser.id;
    setSigningOut(true);
    setSidebarError('');
    try {
      const { error } = await getSupabaseBrowserClient().auth.signOut();
      if (error) throw error;
      if (authUserIdRef.current === userId) {
        setAuthUser(null);
        setCurrentPage('hub');
        setMobileMenuOpen(false);
        window.location.assign('/');
      }
    } catch (error) {
      if (authUserIdRef.current === userId) {
        setSidebarError(userFacingError(error, 'Sign out could not be completed.', brandName));
      }
    } finally {
      setSigningOut(false);
    }
  };

  const startPractice = async (
    type = selectedContractType,
    tradeQuote = quote,
    options?: { barrier?: number | null; duration?: number; entryTick?: MarketTick; autoSessionId?: string },
  ): Promise<string | null> => {
    const tradeDurationUnit: TradeDurationUnit = options ? 't' : durationUnit;
    const eligibleContracts = options ? tickContracts : selectableContracts;
    const tradeContract = eligibleContracts.find((contract) => contract.contract_type === type);
    const hasDigitBarrier = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(type);
    const entryTickCandidate = options?.entryTick ?? latestLiveTick;
    const tradeMarket = entryTickCandidate
      ? market.symbols.find((symbol) => symbol.symbol === entryTickCandidate.symbol)
      : null;
    const barrier = options?.barrier ?? digitValue;
    const tradeDuration = options?.duration ?? durationValue;
    const autoContract = type === 'CALL' || type === 'PUT';
    const validTradeDuration = options
      ? Number.isInteger(tradeDuration) && tradeDuration >= (autoContract ? 10 : 1) && tradeDuration <= (autoContract ? 30 : 15)
      : durationIsValid;
    const validTradeStake = options
      ? !!tradeQuote &&
        Number.isFinite(tradeQuote.askPrice) &&
        tradeQuote.askPrice >= 0.35 &&
        Math.round(tradeQuote.askPrice * 100) === tradeQuote.askPrice * 100
      : stakeIsValid;
    const validTradeDigit = options
      ? Number.isInteger(barrier) &&
        barrier >= (type === 'DIGITUNDER' ? 1 : 0) &&
        barrier <= (type === 'DIGITOVER' ? 8 : 9)
      : digitIsValid;
    let openingError = '';
    if (!entryTickCandidate) openingError = 'Waiting for a fresh market tick.';
    else if (!tradeQuote) openingError = 'A payout quote is unavailable.';
    else if (!tradeMarket?.exchangeOpen || tradeMarket.suspended) {
      openingError = 'The selected market is closed or suspended.';
    } else if (!tradeContract || !eligibleContracts.some((contract) => contract.contract_type === type)) {
      openingError = 'This contract is unavailable for the selected market.';
    } else if (!authUser) openingError = 'Sign in before placing an automatic trade.';
    else if (!walletBalances || walletLoading || walletError) {
      openingError = walletError || 'The selected wallet balance is not ready.';
    } else if (tradeQuote.askPrice > activeWalletBalance) {
      openingError = 'The selected wallet does not have enough balance for this stake.';
    } else if (!validTradeStake) openingError = 'The trade stake is invalid.';
    else if (!validTradeDuration) openingError = 'The selected trade duration is invalid.';
    else if (hasDigitBarrier && !validTradeDigit) {
      openingError = 'The prediction digit is invalid for this contract.';
    } else if (openingTradeRef.current) openingError = 'Another trade is currently being submitted.';
    if (openingError) {
      if (options?.autoSessionId && aiTradeSessionRef.current?.id === options.autoSessionId) {
        setTradeActionError(openingError);
        stopAiTrading(`Auto trading stopped: ${openingError}`);
      }
      return null;
    }
    if (!entryTickCandidate || !tradeQuote || !tradeMarket || !tradeContract || !authUser || !walletBalances) {
      return null;
    }
    const tradeAccount = activeWallet;
    let entryTick = entryTickCandidate;
    if (tradeAccount === 'demo') tradeCounter.current += 1;
    let tradeId = tradeAccount === 'demo' ? `${Date.now()}-${tradeCounter.current}` : '';
    let entryDigit = tradeAccount === 'real'
      ? getMarketPilotTickDigit(entryTick)
      : getLastDigit(entryTick);
    const entrySerial = market.getTickSerial(entryTick);
    let payout = tradeQuote.payout;
    const typeLabel = CONTRACT_LABELS[type];
    openingTradeRef.current = true;
    setOpeningTrade(true);
    setTradeActionError('');
    const userId = authUser.id;
    let balance: number | null = null;
    try {
      if (tradeAccount === 'real') {
        const response = await fetch('/api/trading/real/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: tradeMarket.symbol,
            contractType: type,
            barrier: hasDigitBarrier ? barrier : null,
            duration: tradeDuration,
            durationUnit: tradeDurationUnit,
            stake: tradeQuote.askPrice,
            entryPrice: entryTick.quote,
            entryPipSize: entryTick.pipSize,
            entryEpoch: entryTick.epoch,
          }),
        });
        const result: unknown = await response.json();
        if (!response.ok) {
          throw new Error(isRecord(result) && typeof result.error === 'string'
            ? result.error
            : 'The Real wallet could not open this trade.');
        }
        if (!isRecord(result)) throw new Error('The Real wallet returned an invalid trade.');
        const returnedTradeId = result.tradeId;
        const returnedBalance = storedNumber(result.balance);
        const returnedPayout = storedNumber(result.payout);
        const returnedEntryPrice = storedNumber(result.entryPrice);
        const returnedEntryPipSize = storedNumber(result.entryPipSize);
        const returnedEntryDigit = storedNumber(result.entryDigit);
        const returnedEntryEpoch = storedNumber(result.entryEpoch);
        if (
          typeof returnedTradeId !== 'string' ||
          returnedBalance === null ||
          returnedBalance < 0 ||
          returnedPayout === null ||
          returnedEntryPrice === null ||
          returnedEntryPipSize === null ||
          returnedEntryDigit === null ||
          !Number.isInteger(returnedEntryDigit) ||
          returnedEntryDigit < 0 ||
          returnedEntryDigit > 9 ||
          returnedEntryEpoch === null
        ) {
          throw new Error('The Real wallet returned incomplete trade details.');
        }
        tradeId = returnedTradeId;
        balance = returnedBalance;
        payout = returnedPayout;
        entryTick = {
          symbol: tradeMarket.symbol,
          quote: returnedEntryPrice,
          pipSize: returnedEntryPipSize,
          epoch: returnedEntryEpoch,
        };
        entryDigit = returnedEntryDigit;
        if (getMarketPilotTickDigit(entryTick) !== returnedEntryDigit) {
          throw new Error('The saved entry digit does not match the displayed tick digit.');
        }
      } else {
        const rpc = getSupabaseBrowserClient();
        const openArgs = {
          p_trade_id: tradeId,
          p_account_type: tradeAccount,
          p_symbol: tradeMarket.symbol,
          p_contract_type: type,
          p_barrier: hasDigitBarrier ? barrier : null,
          p_duration: tradeDuration,
          p_stake: tradeQuote.askPrice,
          p_quoted_payout: tradeQuote.payout,
          p_entry_price: entryTick.quote,
          p_entry_pip_size: entryTick.pipSize,
          p_entry_digit: getLastDigit(entryTick),
          p_entry_epoch: entryTick.epoch,
        };
        const { data, error } = tradeDurationUnit === 't'
          ? await rpc.rpc('marketpilot_open_practice_trade', openArgs)
          : await rpc.rpc('marketpilot_open_timed_practice_trade', {
            ...openArgs,
            p_duration_unit: tradeDurationUnit,
          });
        if (error) {
          if (error.message.includes('Insufficient wallet balance')) {
            throw new Error('The selected wallet does not have enough balance for this stake.');
          }
          if (
            tradeDurationUnit !== 't' &&
            (error.code === 'PGRST202' || error.code === '42883')
          ) {
            throw new Error('Timed Rise/Fall trading is not configured in Supabase. Apply migration 20261130000300_marketpilot_time_based_rise_fall_durations.sql.');
          }
          throw new Error('The wallet could not open this trade. Check the wallet migration and try again.');
        }
        balance = storedNumber(data);
      }
      if (authUserIdRef.current !== userId) return null;
      if (balance === null || balance < 0) throw new Error('The wallet returned an invalid balance.');
      setWalletBalances((current) => current ? { ...current, [tradeAccount]: balance } : current);
      setContractType(type);
      if (type.startsWith('DIGIT')) clearDigitExitHighlight();
      if (options?.autoSessionId && aiTradeSessionRef.current?.id === options.autoSessionId) {
        const updatedSession = {
          ...aiTradeSessionRef.current,
          lastTradeId: tradeId,
          lastTickSerial: entrySerial,
          pending: false,
        };
        aiTradeSessionRef.current = updatedSession;
        setAiTradeSession(updatedSession);
      }
      setTrades((previous) => [{
        id: tradeId,
        accountType: tradeAccount,
        symbol: tradeMarket.symbol,
        contractType: type,
        contractLabel: `${typeLabel}${hasDigitBarrier ? ` ${barrier}` : ''}`,
        barrier: hasDigitBarrier ? barrier : null,
        duration: tradeDuration,
        durationUnit: tradeDurationUnit,
        stake: tradeQuote.askPrice,
        quotedPayout: payout,
        entryPrice: entryTick.quote,
        entryPipSize: entryTick.pipSize,
        entryDigit,
        entryEpoch: entryTick.epoch,
        entrySerial,
        elapsed: 0,
        status: 'Open' as const,
      }, ...previous].slice(0, 100));
      return tradeId;
    } catch (error) {
      const errorMessage = error instanceof Error
        ? adaptBrandError(error.message, brandName)
        : `The ${tradeAccount === 'real' ? 'Real' : 'Starter'} trade could not be opened.`;
      if (authUserIdRef.current === userId) {
        setTradeActionError(errorMessage);
        if (options?.autoSessionId && aiTradeSessionRef.current?.id === options.autoSessionId) {
          stopAiTrading(`Auto trading stopped: ${errorMessage}`);
        }
      }
      return null;
    } finally {
      openingTradeRef.current = false;
      setOpeningTrade(false);
    }
  };

  const startAiTrading = (signal: AiMarketSignal) => {
    if (signal.samples < 1) {
      setAiTradeMessage('The deep scan found no recent observations for this signal. Scan again after live ticks arrive.');
      return;
    }
    const symbol = signal.symbol;
    const contractType = signal.contractType;
    const barrier = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(contractType)
      ? signal.digit
      : null;
    const selectedChoice = aiContractChoices.find((choice) => choice.type === contractType);
    const targetMarket = market.symbols.find((item) => item.symbol === symbol);
    const targetTick = [...market.liveTicks].reverse().find((tick) => tick.symbol === symbol);
    const contractIsAvailable = !!selectedChoice &&
      aiScanRows.some((row) => row.symbol === symbol && row.status === 'complete');
    const payout = getSimulatedContractPayout(contractType, barrier, aiStakeValue);
    const unavailableReason = !authUser
      ? 'Sign in to start auto trading.'
      : !walletBalances || walletLoading || walletError
        ? walletError || 'Wallet balances are not ready.'
        : market.connectionState !== 'connected' || !targetTick
          ? 'Waiting for a live tick on the recommended market.'
          : !targetMarket?.exchangeOpen || targetMarket.suspended
            ? 'The recommended market is closed or suspended.'
            : !contractIsAvailable
              ? 'The scanned contract is no longer available.'
              : !aiRiskLimitsAreValid
                ? 'Check the stake, take-profit, stop-loss, and multiplier settings.'
                : payout === null
                  ? 'A payout is unavailable for these settings.'
                  : aiStakeValue > walletBalances[activeWallet]
                    ? 'The selected wallet does not have enough balance for the base stake.'
                    : openingTrade
                      ? 'Another trade is being submitted.'
                      : '';
    if (unavailableReason) {
      setAiTradeMessage(unavailableReason);
      return;
    }

    if (!selectedChoice || !targetTick || payout === null) return;
    market.setSelectedSymbol(signal.symbol);
    setKind(selectedChoice.kind);
    setContractType(signal.contractType);
    setAiContractType(signal.contractType);
    setAiPredictionDigit(String(signal.digit));
    setDigit(String(signal.digit));
    setStake(aiStake);
    setLoadedSignalMessage('');
    const session: AiTradeSession = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      accountType: activeWallet,
      symbol,
      contractType,
      barrier,
      baseStake: aiStakeValue,
      currentStake: aiStakeValue,
      takeProfit: aiTakeProfitValue,
      stopLoss: aiStopLossValue,
      multiplier: aiMultiplierValue,
      realizedProfit: 0,
      lastTradeId: null,
      lastTickSerial: market.getTickSerial(targetTick),
      pending: false,
    };
    setAiContractType(contractType);
    setContractType(contractType);
    setDigit(String(signal.digit));
    setDuration(String(contractType === 'CALL' || contractType === 'PUT' ? 10 : 1));
    aiTradeSessionRef.current = session;
    setAiTradeSession(session);
    setAiTradeMessage('Auto trading started. The first trade will open on the next live tick.');
    setAiLimitNotification(null);
    setAiPanelOpen(true);
  };

  const scanVolatilityMarkets = async () => {
    if (aiScanRunning) return;
    if (market.connectionState !== 'connected') {
      setAiScanMessage('Connect to live market data before scanning.');
      return;
    }
    if (!aiDigitIsValid) {
      setAiScanMessage(`Choose a valid prediction digit from ${aiDigitMinimum} to ${aiDigitMaximum}.`);
      return;
    }

    const scanId = ++aiScanIdRef.current;
    const scanType = aiContractType;
    const fallbackDigit = aiDigitValue;
    const scanAccount = activeWallet;
    const scanTicks = market.tickEvents;
    const scanSymbols = VOLATILITY_SYMBOLS.flatMap(({ symbol }) => {
      const activeSymbol = market.symbols.find((item) => item.symbol === symbol);
      return activeSymbol ? [activeSymbol] : [];
    });
    if (!scanSymbols.length) {
      setAiScanRows([]);
      setAiScanMessage('No active volatility markets are available to scan.');
      return;
    }
    const initialRows: AiScanRow[] = scanSymbols.map((symbol) => ({
      symbol: symbol.symbol,
      name: symbol.name,
      status: 'waiting',
      percentage: null,
      samples: 0,
      detail: 'Waiting to scan',
    }));

    setAiScanRunning(true);
    setAiScanProgress(0);
    setAiScanRows(initialRows);
    setAiSignal(null);
    setAiScanMessage('');
    let completed = 0;
    const candidates: AiMarketSignal[] = [];

    try {
      for (const [index, symbol] of scanSymbols.entries()) {
        if (aiScanIdRef.current !== scanId) return;

        const updateRow = (row: AiScanRow) => {
          setAiScanRows((current) => current.map((item) => (
            item.symbol === row.symbol ? row : item
          )));
        };
        updateRow({
          ...initialRows[index],
          status: 'scanning',
          detail: 'Checking contract and recent ticks',
        });

        let row: AiScanRow;
        if (!symbol.exchangeOpen || symbol.suspended) {
          row = {
            ...initialRows[index],
            status: 'unavailable',
            detail: symbol.suspended ? 'Trading suspended' : 'Market closed',
          };
        } else {
          try {
            const response = await market.request({ contracts_for: symbol.symbol });
            const availableContracts = normalizeContracts(response.contracts_for);
            if (!availableContracts.some((contract) => contract.contract_type === scanType)) {
              row = {
                ...initialRows[index],
                status: 'unavailable',
                detail: `${CONTRACT_LABELS[scanType]} is not offered`,
              };
            } else {
              const ticks = scanTicks
                .filter((event) => event.tick.symbol === symbol.symbol)
                .slice(-100)
                .map((event) => event.tick);
              const score = scoreMarketSignal(ticks, scanType, scanAccount);
              const percentage = score
                ? Math.max(0, Math.min(100, score.percentage))
                : null;
              row = {
                ...initialRows[index],
                status: 'complete',
                percentage,
                samples: score?.samples ?? 0,
                detail: score ? `${score.samples} recent observations` : 'No recent tick sample',
              };
              candidates.push({
                symbol: symbol.symbol,
                name: symbol.name,
                contractType: scanType,
                digit: score?.digit ?? fallbackDigit,
                dominantDigitWins: score?.dominantDigitWins ?? null,
                percentage: percentage ?? 0,
                samples: score?.samples ?? 0,
              });
            }
          } catch (error) {
            row = {
              ...initialRows[index],
              status: 'unavailable',
              detail: userFacingError(error, 'Market scan failed', brandName),
            };
          }
        }

        if (aiScanIdRef.current !== scanId) return;
        updateRow(row);
        completed += 1;
        setAiScanProgress(Math.round((completed / scanSymbols.length) * 100));
      }

      if (aiScanIdRef.current !== scanId) return;
      if (!candidates.length) {
        setAiScanMessage('No open volatility market currently offers this contract type.');
        return;
      }

      const candidatesWithWinningDigit = candidates.filter((candidate) => candidate.dominantDigitWins !== false);
      const rankedCandidates = [...(candidatesWithWinningDigit.length ? candidatesWithWinningDigit : candidates)]
        .sort((left, right) => right.percentage - left.percentage);
      const highestScore = rankedCandidates[0].percentage;
      const topCandidates = rankedCandidates.filter((candidate) => candidate.percentage === highestScore);
      const unRepeatedCandidates = rankedCandidates.filter(
        (candidate) => !recentSignalSymbolsRef.current.includes(candidate.symbol),
      );
      const recommendation = unRepeatedCandidates[0] ?? rankedCandidates[0];
      recentSignalSymbolsRef.current = [recommendation.symbol, ...recentSignalSymbolsRef.current]
        .filter((symbol, index, symbols) => symbols.indexOf(symbol) === index)
        .slice(0, 3);
      setAiSignal(recommendation);
      setAiScanMessage(recommendation.samples
        ? recommendation.dominantDigitWins === false
          ? 'No scanned market had its most frequent digit on the selected contract’s winning side. This is the highest observed hit-rate fallback, not a guaranteed winning signal.'
          : recommendation.dominantDigitWins === true
            ? ''
            : 'This Rise/Fall signal is ranked from recent observed price moves. Historical results cannot guarantee the next outcome.'
        : 'No recent ticks are available for this market. Signal is based on contract availability; treat it as unverified until live data arrives.');
    } finally {
      if (aiScanIdRef.current === scanId) setAiScanRunning(false);
    }
  };

  useEffect(() => {
    const session = aiTradeSessionRef.current;
    if (
      !session ||
      session.id !== aiTradeSession?.id ||
      session.pending ||
      session.lastTradeId
    ) return;
    if (
      session.accountType !== activeWallet ||
      session.symbol !== market.selectedSymbol
    ) {
      stopAiTrading('Auto trading stopped because the wallet or market changed.');
      return;
    }
    if (market.connectionState !== 'connected') return;
    if (!marketOpen) {
      stopAiTrading('Auto trading stopped because the selected market is closed.');
      return;
    }
    if (!tickContracts.some((contract) => contract.contract_type === session.contractType)) return;

    const nextTick = [...market.tickEvents].reverse().find(({ serial, tick }) => (
      serial > session.lastTickSerial && tick.symbol === session.symbol
    ));
    if (!nextTick) return;
    if (session.currentStake > activeWalletBalance) {
      stopAiTrading('Auto trading stopped because the next stake exceeds the available wallet balance.');
      return;
    }
    const payout = getSimulatedContractPayout(
      session.contractType,
      session.barrier,
      session.currentStake,
    );
    if (payout === null || !Number.isFinite(payout) || payout < session.currentStake) {
      stopAiTrading('Auto trading stopped because no payout is available for the selected contract.');
      return;
    }

    const pendingSession = {
      ...session,
      pending: true,
      lastTickSerial: nextTick.serial,
    };
    aiTradeSessionRef.current = pendingSession;
    setAiTradeSession(pendingSession);
    void startPractice(
      session.contractType,
      { askPrice: session.currentStake, payout },
      {
        barrier: session.barrier,
        duration: session.contractType === 'CALL' || session.contractType === 'PUT' ? 10 : 1,
        entryTick: nextTick.tick,
        autoSessionId: session.id,
      },
    ).then((tradeId) => {
      if (!tradeId && aiTradeSessionRef.current?.id === session.id) {
        stopAiTrading('Auto trading stopped because the next trade could not be opened.');
      }
    });
  }, [
    activeWallet,
    activeWalletBalance,
    aiTradeSession,
    market.connectionState,
    market.getCurrentTickSerial,
    market.selectedSymbol,
    market.tickEvents,
    marketOpen,
    tickContracts,
    startPractice,
    stopAiTrading,
  ]);

  const groupedSymbols = useMemo(() => {
    const groups = new Map<string, typeof market.symbols>();
    for (const symbol of market.symbols) {
      const group = marketLabel(symbol.market);
      groups.set(group, [...(groups.get(group) ?? []), symbol]);
    }
    return [...groups.entries()];
  }, [market.symbols]);

  useEffect(() => {
    if (!marketMenuOpen) return;
    const options = marketOptionsRef.current?.querySelectorAll<HTMLButtonElement>('.market-option') ?? [];
    const selected = Array.from(options).find((option) => option.getAttribute('aria-checked') === 'true');
    (selected ?? options[0])?.focus();

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !marketSelectorRef.current?.contains(event.target)) {
        setMarketMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [marketMenuOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    mobileMenuCloseRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        mobileMenuButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const handleMarketOptionKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const options = Array.from(marketOptionsRef.current?.querySelectorAll<HTMLButtonElement>('.market-option') ?? []);
    const currentIndex = options.indexOf(event.currentTarget);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % options.length;
    if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + options.length) % options.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = options.length - 1;
    if (event.key === 'Escape') {
      event.preventDefault();
      setMarketMenuOpen(false);
      marketSelectorButtonRef.current?.focus();
      return;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      options[nextIndex]?.focus();
    }
  };

  const walletTrades = trades.filter((trade) => trade.accountType === activeWallet);
  const visibleTrades = walletTrades.filter((trade) => {
    if (activeTradeView === 'open') return trade.status === 'Open';
    if (activeTradeView === 'closed') return trade.status !== 'Open';
    return true;
  });
  const totalProfit = walletTrades.reduce((total, trade) => total + (trade.profit ?? 0), 0);
  const themeIcon = theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />;
  const formatMoney = (amount: number) => `$${Math.abs(amount).toFixed(2)}`;
  const formatBalance = (amount: number) => `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const formatProfit = (amount: number) => `${amount >= 0 ? '+' : '-'}${formatMoney(amount)}`;
  const visibleCashierTransactions = cashierTransactionsOwner === authUser?.id
    ? cashierTransactions.filter((transaction) => transaction.accountType === activeWallet)
    : [];
  const cashierWalletIsDemo = activeWallet === 'demo';
  const cashierWalletLabel = cashierWalletIsDemo ? 'Starter account' : 'Real account';
  const realAccountBalance = walletBalances?.real;
  const hasRealAccountBalance = !!authUser &&
    !walletLoading &&
    !walletError &&
    typeof realAccountBalance === 'number' &&
    Number.isFinite(realAccountBalance);
  const showDepositAction = hasRealAccountBalance && realAccountBalance < 20;
  const showWithdrawAction = hasRealAccountBalance && realAccountBalance > 20.1;
  const cashierBalanceText = !authUser
    ? 'Sign in to view'
    : walletLoading
      ? 'Loading balance…'
      : walletError
        ? 'Unavailable'
        : walletBalances
          ? formatBalance(walletBalances[activeWallet])
          : 'Unavailable';
  const renderContractActions = (placement: 'inline' | 'floating') => (
    <div className={`contract-controls contract-controls--${placement}`}>
      {aiPanelOpen || aiTradeSession ? (
        <section className="ai-trader-panel" aria-label="AI market scanner and auto trading">
          <div className="ai-trader-panel-heading">
            <div>
              <strong>AI Market Scanner</strong>
              <span>{market.selectedSymbol} · {activeWallet === 'real' ? 'Real' : 'Starter'} wallet</span>
            </div>
            {!aiTradeSession && (
              <button
                type="button"
                className="ai-trader-close"
                onClick={() => {
                  setAiPanelOpen(false);
                  setAiTradeMessage('');
                }}
                aria-label="Close AI market scanner"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
          {kind !== 'rise-fall' && (
            <div className="ai-mobile-digit-strip" role="img" aria-label="Live digit distribution from zero to nine">
              {Array.from({ length: 10 }, (_, value) => {
                const percentage = digitPercentages[value];
                const isHighest = percentage !== null && percentage === highestDigitPercentage;
                const isLowest = percentage !== null &&
                  percentage === lowestDigitPercentage &&
                  lowestDigitPercentage !== highestDigitPercentage;
                const isLiveTradeDigit = !!activeDigitTrade && value === activeDigit;
                const isExitTradeDigit = !activeDigitTrade && selectedDigitExitHighlight?.digit === value;

                return (
                  <div className="ai-mobile-digit-item" key={value}>
                    <span className="ai-mobile-digit-percentage">
                      {percentage === null ? '—' : `${percentage.toFixed(1)}%`}
                    </span>
                    <span
                      className={`digit-circle ai-mobile-digit-circle${isHighest ? ' is-highest' : ''}${isLowest ? ' is-lowest' : ''}${isLiveTradeDigit ? ' is-contract-active' : ''}${isExitTradeDigit ? ` is-exit-${selectedDigitExitHighlight?.outcome}` : ''}`}
                      title={percentage === null ? `${value}: waiting for data` : `${value}: ${percentage.toFixed(1)}%`}
                    >
                      {value}
                    </span>
                  </div>
                );
              })}
              {pointerDigit !== null && (
                <span
                  className={`digit-pointer ai-mobile-digit-pointer${activeDigitTrade ? ' is-practice-active' : ''}${!activeDigitTrade && selectedDigitExitHighlight ? ` is-exit-${selectedDigitExitHighlight.outcome}` : ''}`}
                  style={{ left: `${((pointerDigit + 0.5) / 10) * 100}%` }}
                />
              )}
            </div>
          )}
          <div className="ai-contract-list" role="group" aria-label="Select one contract type">
            {aiContractChoices.map((choice) => {
              const supported = tickContracts.some((contract) => contract.contract_type === choice.type);
              return (
                <button
                  key={choice.type}
                  type="button"
                  aria-pressed={aiContractType === choice.type}
                  className={`ai-contract-choice${aiContractType === choice.type ? ' is-selected' : ''}`}
                  disabled={!supported || !!aiTradeSession || aiScanRunning}
                  title={supported ? choice.label : `${choice.label} is unavailable for this market`}
                  onClick={() => {
                    setAiContractType(choice.type);
                    setKind(choice.kind);
                    setContractType(choice.type);
                    setAiSignal(null);
                    setAiScanRows([]);
                    setAiScanProgress(0);
                    setAiScanMessage('');
                    setAiPredictionDigit((current) => {
                      const minimum = choice.type === 'DIGITOVER' ? 1 : choice.type === 'DIGITUNDER' ? 6 : 0;
                      const maximum = choice.type === 'DIGITOVER' ? 3 : choice.type === 'DIGITUNDER' ? 8 : 9;
                      const value = Number(current);
                      return Number.isInteger(value) && value >= minimum && value <= maximum
                        ? current
                        : String(minimum);
                    });
                    setAiTradeMessage('');
                  }}
                >
                  {choice.label}
                </button>
              );
            })}
          </div>
          {aiHasDigitBarrier && (
            <label className="ai-trader-field">
              <span>
                Prediction digit ({aiContractType === 'DIGITOVER'
                  ? '1–3'
                  : aiContractType === 'DIGITUNDER'
                    ? '6–8'
                    : '0–9'})
              </span>
              <input
                type="number"
                min={aiDigitMinimum}
                max={aiDigitMaximum}
                step="1"
                value={aiPredictionDigit}
                disabled={!!aiTradeSession || aiScanRunning}
                onChange={(event) => {
                  setAiPredictionDigit(event.target.value);
                  setAiSignal(null);
                  setAiScanRows([]);
                  setAiScanProgress(0);
                  setAiScanMessage('');
                }}
              />
            </label>
          )}
          <section className="ai-scanner" aria-label="Volatility market scan results">
            <p className="ai-trader-description">
              Deep scan every open volatility index for the selected contract. Scores are recent historical outcomes, not future odds; recommendations rotate between markets when alternatives are available.
            </p>
            <button
              type="button"
              className="ai-trader-start"
              onClick={() => void scanVolatilityMarkets()}
              disabled={aiScanRunning || !!aiTradeSession || !aiDigitIsValid || market.connectionState !== 'connected'}
            >
              {aiScanRunning ? 'Scanning…' : 'Scan'}
            </button>
            {aiScanRows.length > 0 && (
              <>
                <div
                  className="ai-scan-progress"
                  role="progressbar"
                  aria-label="Volatility markets scanned"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={aiScanProgress}
                >
                  <span style={{ width: `${aiScanProgress}%` }} />
                </div>
                <p className="ai-scan-progress-label">
                  {aiScanRunning
                    ? `Scanning ${aiScanRows.find((row) => row.status === 'scanning')?.name ?? 'volatility markets'} · ${aiScanProgress}%`
                    : `Scan complete · ${aiScanProgress}%`}
                </p>
              </>
            )}
            {aiSignal && (
              <div className="ai-signal-recommendation" role="status">
                <div>
                  <strong>Recommended: {aiSignal.name}</strong>
                  <span>
                    {CONTRACT_LABELS[aiSignal.contractType]}
                    {['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(aiSignal.contractType)
                      ? ` ${aiSignal.digit}`
                      : ''}
                    {' · '}{aiSignal.samples
                      ? `${aiSignal.percentage.toFixed(1)}% recent hit rate · ${aiSignal.samples} observations`
                      : 'No recent sample'}
                  </span>
                </div>
              </div>
            )}
            <button
              type="button"
              className={aiTradeSession ? 'ai-trader-stop' : 'ai-trader-start'}
              onClick={() => {
                if (aiTradeSession) {
                  stopAiTrading();
                } else if (aiSignal) {
                  startAiTrading(aiSignal);
                }
              }}
              disabled={!aiTradeSession && (!aiSignal || aiSignal.samples < 1)}
            >
              {aiTradeSession ? 'Stop Auto Trading' : 'Load and Run'}
            </button>
            {aiScanMessage && <p className="ai-trader-message" role="status">{aiScanMessage}</p>}
          </section>
          <div className="ai-trader-fields">
            <label className="ai-trader-field">
              <span>Stake ($)</span>
              <input
                type="number"
                min="0.35"
                step="0.01"
                value={aiStake}
                disabled={!!aiTradeSession}
                onChange={(event) => setAiStake(event.target.value)}
              />
            </label>
            <label className="ai-trader-field">
              <span>Take profit ($ net)</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={aiTakeProfit}
                disabled={!!aiTradeSession}
                onChange={(event) => setAiTakeProfit(event.target.value)}
              />
            </label>
            <label className="ai-trader-field">
              <span>Stop loss ($ net)</span>
              <input
                type="number"
                min={aiStakeIsValid ? aiStakeValue : 0.01}
                step="0.01"
                value={aiStopLoss}
                disabled={!!aiTradeSession}
                onChange={(event) => setAiStopLoss(event.target.value)}
              />
            </label>
            <label className="ai-trader-field">
              <span>Loss multiplier (at least 1.01×)</span>
              <input
                type="number"
                min="1.01"
                step="0.01"
                value={aiMultiplier}
                disabled={!!aiTradeSession}
                onChange={(event) => setAiMultiplier(event.target.value)}
              />
            </label>
          </div>
          {!aiRiskLimitsAreValid && (
            <p className="ai-trader-message" role="status">
              Use a stake of at least $0.35, positive profit and loss limits, and a multiplier of at least 1.01×.
            </p>
          )}
          {aiTradeSession && (
            <div className="ai-trader-status" role="status">
              <span>{aiTradeSession.pending
                ? 'Submitting trade…'
                : aiTradeSession.lastTradeId
                  ? 'Trade open; waiting for settlement…'
                  : 'Waiting for next market tick…'}</span>
              <strong className={aiTradeSession.realizedProfit > 0 ? 'positive' : aiTradeSession.realizedProfit < 0 ? 'negative' : ''}>
                Net {aiTradeSession.realizedProfit >= 0 ? '+' : ''}${aiTradeSession.realizedProfit.toFixed(2)}
                {' · '}Next stake ${aiTradeSession.currentStake.toFixed(2)}
              </strong>
            </div>
          )}
          {aiTradeMessage && <p className="ai-trader-message" role="status">{aiTradeMessage}</p>}
        </section>
      ) : (
        <>
          <div
            className="contract-action-pair"
            role="group"
            aria-label={`${kindLabels[kind]} ${activeWallet} trade actions`}
          >
            {contractTypes.map((type) => {
              const supported = availableChoices.includes(type);
              const actionQuote = type === selectedContractType
                ? quote
                : type === alternativeContractType
                  ? alternativeQuote
                  : null;
              const positive = ['DIGITOVER', 'DIGITEVEN', 'DIGITMATCH', 'CALL'].includes(type);
              const hasDigitBarrier = ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(type);
              const actionLabel = `${CONTRACT_LABELS[type]}${hasDigitBarrier ? ` ${digit}` : ''}`;
              const insufficientBalance = !!actionQuote && !!walletBalances &&
                actionQuote.askPrice > walletBalances[activeWallet];
              const disabled = !supported ||
                !actionQuote ||
                !stakeIsValid ||
                !durationIsValid ||
                (hasDigitBarrier && !digitIsValid) ||
                !latestLiveTick ||
                !marketOpen ||
                !authUser ||
                !walletBalances ||
                walletLoading ||
                !!walletError ||
                insufficientBalance ||
                openingTrade;

              return (
                <button
                  key={type}
                  className={`contract-action-button ${positive ? 'is-positive' : 'is-negative'}`}
                  type="button"
                  onClick={() => void startPractice(type, actionQuote)}
                  disabled={disabled}
                  title={`Start ${actionLabel} ${activeWallet} trade`}
                  aria-label={actionQuote
                    ? `${actionLabel}. Payout ${formatMoney(actionQuote.payout)}, including ${formatMoney(actionQuote.askPrice)} stake and ${formatProfit(actionQuote.payout - actionQuote.askPrice)} profit.`
                    : `${actionLabel}.`}
                >
                  <span className="contract-action-name">{actionLabel}</span>
                  {actionQuote ? (
                    <strong className="contract-action-payout">Payout: {formatMoney(actionQuote.payout)}</strong>
                  ) : null}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="ai-trader-launch"
            onClick={() => {
              setAiPanelOpen(true);
              setAiTradeMessage('');
            }}
            aria-label="Open AI market scanner"
          >
            AI
          </button>
        </>
      )}
    </div>
  );

  return (
    <main className="app-shell">
      {aiLimitNotification && (
        <div className={`ai-limit-overlay ai-limit-overlay--${aiLimitNotification.outcome}`}>
          <section className="ai-limit-notification" role="alert" aria-live="assertive">
            <button
              type="button"
              className="ai-limit-dismiss"
              onClick={() => setAiLimitNotification(null)}
              aria-label="Dismiss trading limit notification"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <span className="ai-limit-icon" aria-hidden="true">
              {aiLimitNotification.outcome === 'take-profit' ? '✓' : '!'}
            </span>
            <p className="eyebrow">
              {aiLimitNotification.outcome === 'take-profit' ? 'TAKE PROFIT HIT' : 'STOP LOSS HIT'}
            </p>
            <h2>{aiLimitNotification.outcome === 'take-profit' ? 'Congratulations!' : 'Oops!'}</h2>
            <p className="ai-limit-detail">
              {aiLimitNotification.outcome === 'take-profit'
                ? 'Your take-profit limit was reached.'
                : 'Your stop-loss limit was reached.'}
            </p>
            <strong className="ai-limit-result">
              NET PROFIT {aiLimitNotification.netProfit >= 0 ? '+' : '-'}$
              {Math.abs(aiLimitNotification.netProfit).toFixed(2)}
            </strong>
            <button
              type="button"
              className="ai-limit-confirm"
              onClick={() => setAiLimitNotification(null)}
            >
              DONE
            </button>
          </section>
        </div>
      )}
      {tradeNotifications.length > 0 && (
        <div className="trade-notification-stack" aria-live="polite" aria-relevant="additions">
          {tradeNotifications.map((notification) => (
            <section
              key={notification.id}
              className={`trade-notification trade-notification--${notification.outcome}`}
              role="status"
            >
              <strong className="trade-notification-result">
                TRADE {notification.outcome === 'won' ? 'WON' : 'LOST'}{' '}
                {notification.outcome === 'won' ? '+' : '-'}${notification.amount.toFixed(2)}
              </strong>
              <span className="trade-notification-detail">
                {notification.marketName} · {notification.contractLabel}
              </span>
            </section>
          ))}
        </div>
      )}
      <header className="topbar">
        <div className="brand">
          <button
            ref={mobileMenuButtonRef}
            type="button"
            className="mobile-menu-toggle"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            <Menu size={18} />
          </button>
          <a className="brand-link" href="#" aria-label={`${brandName} dashboard`}>
            <span className="brand-mark"><Activity size={20} strokeWidth={2.2} /></span>
            <span className="brand-copy">
              <strong className="brand-wordmark"><span>QUICKTRADE</span><em>OPTIONS</em></strong>
            </span>
          </a>
        </div>
        <nav className="main-nav" aria-label="Main navigation">
          <button
            type="button"
            className={`nav-link${currentPage === 'hub' && mobileNavigationTab === 'home' ? ' active' : ''}`}
            onClick={() => {
              setCurrentPage('hub');
              setMobileNavigationTab('home');
            }}
          >
            Home
          </button>
          <button
            type="button"
            className={`nav-link${currentPage === 'hub' && mobileNavigationTab === 'trade' ? ' active' : ''}`}
            onClick={() => {
              setCurrentPage('hub');
              setMobileNavigationTab('trade');
              window.setTimeout(() => document.getElementById('trade')?.scrollIntoView({ behavior: 'smooth' }), 0);
            }}
          >
            Trade
          </button>
          <button
            type="button"
            className={`nav-link${currentPage === 'cashier' ? ' active' : ''}`}
            onClick={() => {
              setCurrentPage('cashier');
              setMobileNavigationTab('wallet');
            }}
          >
            Wallet
          </button>
          <button
            type="button"
            className={`nav-link${currentPage === 'support' ? ' active' : ''}`}
            onClick={() => {
              setCurrentPage('support');
              setMobileNavigationTab('support');
            }}
          >
            Support
          </button>
          {authUser && (
            <button
              type="button"
              className={`nav-link${currentPage === 'referrals' ? ' active' : ''}`}
              onClick={() => {
                setCurrentPage('referrals');
                setMobileNavigationTab('profile');
              }}
            >
              Refer &amp; Earn
            </button>
          )}
          {authUser && (
            <button
              type="button"
              className={`nav-link${currentPage === 'settings' ? ' active' : ''}`}
              onClick={() => {
                setCurrentPage('settings');
                setMobileNavigationTab('profile');
              }}
            >
              Profile
            </button>
          )}
        </nav>
        {currentPage === 'hub' && (
          <nav className="mobile-contract-nav" aria-label="Choose contract type">
            {(Object.keys(kindLabels) as PracticeKind[]).map((item) => (
              <button
                key={item}
                type="button"
                className={kind === item ? 'selected' : ''}
                onClick={() => {
                  chooseKind(item);
                  setCurrentPage('hub');
                }}
                aria-pressed={kind === item}
              >
                {kindLabels[item]}
              </button>
            ))}
          </nav>
        )}
        <div className="header-actions">
          <AuthControls
            onUserChange={onAuthUserChange}
            balances={walletBalances}
            activeWallet={activeWallet}
            walletLoading={walletLoading}
            walletError={walletError}
            onWalletChange={changeActiveWallet}
          />
          {authUser && (showDepositAction || showWithdrawAction) && (
            <div className="header-account-actions" role="group" aria-label="Real account payment actions">
              {showDepositAction && (
                <button
                  type="button"
                  className="cashier-action-button header-payment-button"
                  onClick={() => openCashierPayment('deposit')}
                  disabled={cashierPaymentBusy}
                >
                  Deposit
                </button>
              )}
              {showWithdrawAction && (
                <button
                  type="button"
                  className="cashier-action-button header-payment-button"
                  onClick={() => openCashierPayment('withdrawal')}
                  disabled={cashierPaymentBusy}
                >
                  Withdraw
                </button>
              )}
            </div>
          )}
        </div>
      </header>
      {mobileMenuOpen && (
        <div className="mobile-menu-layer">
          <button
            type="button"
            className="mobile-menu-backdrop"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="mobile-sidebar" id="mobile-navigation" aria-label="Site navigation">
            <div className="mobile-sidebar-heading">
              <strong>Navigation</strong>
              <button
                ref={mobileMenuCloseRef}
                type="button"
                className="icon-button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X size={17} />
              </button>
            </div>
            <nav className="mobile-sidebar-links" aria-label="Main navigation">
              {sidebarItems
                .filter(({ page }) => page !== 'settings' || !!authUser)
                .map(({ page, label, icon: Icon }) => (
                <button
                  key={page}
                  type="button"
                  className={currentPage === page ? 'selected' : ''}
                  aria-current={currentPage === page ? 'page' : undefined}
                  onClick={() => {
                    setCurrentPage(page);
                    setMobileNavigationTab(
                      page === 'cashier' ? 'wallet' :
                        page === 'support' ? 'support' :
                          page === 'settings' ? 'profile' : 'home',
                    );
                    setMobileMenuOpen(false);
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
            <div className="mobile-sidebar-footer">
              <button
                type="button"
                className="mobile-sidebar-action"
                onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              >
                {themeIcon}
                <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
              </button>
              {authUser && (
                <button
                  type="button"
                  className="mobile-sidebar-action sign-out-action"
                  onClick={() => void signOut()}
                  disabled={signingOut}
                >
                  <LogOut size={16} aria-hidden="true" />
                  <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
                </button>
              )}
              {sidebarError && <p className="mobile-sidebar-error" role="alert">{sidebarError}</p>}
            </div>
          </aside>
        </div>
      )}

      {currentPage === 'history' && (
        <div className="mobile-history-page">
          <TradeHistoryPanel
            id="mobile-trade-history"
            activeWallet={activeWallet}
            activeTradeView={activeTradeView}
            historyError={historyError}
            walletTrades={walletTrades}
            visibleTrades={visibleTrades}
            totalProfit={totalProfit}
            onTradeViewChange={setActiveTradeView}
          />
        </div>
      )}

      {currentPage === 'settings' && (
        <div className="account-settings-page">
          {authUser ? (
            <AccountSettings user={authUser} />
          ) : (
            <section className="account-settings-card" aria-label="Account settings">
              <p className="eyebrow">YOUR ACCOUNT</p>
              <h1>Settings</h1>
              <p>Sign in to manage your account settings.</p>
            </section>
          )}
        </div>
      )}

      {currentPage === 'support' && (
        <section className="page-content support-page" aria-labelledby="support-title">
          <div className="page-heading">
            <div>
              <p className="eyebrow">QUICKTRADE OPTIONS</p>
              <h1 id="support-title">Support</h1>
              <p className="heading-subtitle">Choose the area you need help with. Your balances and transaction records remain linked to your account.</p>
            </div>
          </div>
          <div className="support-card-grid">
            <article className="support-card">
              <span className="support-card-icon"><BarChart3 size={18} aria-hidden="true" /></span>
              <h2>Trading &amp; markets</h2>
              <p>Check live market availability and contract choices in the trading workspace.</p>
              <button type="button" onClick={() => {
                setCurrentPage('hub');
                setMobileNavigationTab('trade');
                window.setTimeout(() => document.getElementById('trade')?.scrollIntoView({ behavior: 'smooth' }), 0);
              }}>Open trading</button>
            </article>
            <article className="support-card">
              <span className="support-card-icon"><Wallet size={18} aria-hidden="true" /></span>
              <h2>Wallet &amp; payments</h2>
              <p>Review your wallet balance, payment status, and account transaction history.</p>
              <button type="button" onClick={() => {
                setCurrentPage('cashier');
                setMobileNavigationTab('wallet');
              }}>Open wallet</button>
            </article>
            <article className="support-card">
              <span className="support-card-icon"><UserRound size={18} aria-hidden="true" /></span>
              <h2>Account settings</h2>
              <p>Manage your profile and account preferences from your signed-in workspace.</p>
              <button type="button" onClick={() => {
                setCurrentPage('settings');
                setMobileNavigationTab('profile');
              }}>Open profile</button>
            </article>
          </div>
        </section>
      )}

      {currentPage === 'referrals' && <ReferralPage userId={authUser?.id ?? null} />}

      {currentPage === 'cashier' && (
        <section className="page-content cashier-page" aria-labelledby="cashier-title">
          <div className="page-heading cashier-heading">
            <div>
              <p className="eyebrow">ACCOUNT MANAGEMENT</p>
              <h1 id="cashier-title">My Wallet</h1>
            </div>
          </div>
          {!authUser && (
            <p className="cashier-message" role="status">Sign in to view your account balance.</p>
          )}
          {walletError && <p className="cashier-message cashier-message--error" role="alert">{walletError}</p>}
          {cashierError && <p className="cashier-message cashier-message--error" role="alert">{cashierError}</p>}
          {cashierMessage && <p className="cashier-message cashier-message--success" role="status">{cashierMessage}</p>}
          <div className="cashier-wallet-grid" role="group" aria-label="Active account balance">
            <article
              className={`cashier-wallet-card is-active${cashierWalletIsDemo ? ' cashier-wallet-card--demo' : ' cashier-wallet-card--real'}`}
            >
              <div className="cashier-wallet-heading">
                <div className="cashier-wallet-heading-left">
                    <Image
                      className="cashier-wallet-image"
                      src="/real-account-us.png"
                      alt="United States flag for the USD account"
                      width={34}
                      height={34}
                    />
                    <span className="cashier-wallet-currency">USD · United States</span>
                    <span className={`cashier-wallet-badge${cashierWalletIsDemo ? ' is-demo' : ' is-real'}`}>
                      {cashierWalletIsDemo ? 'STARTER' : 'REAL'}
                    </span>
                </div>
                <span className="cashier-active-label">ACTIVE</span>
              </div>
              <span className="cashier-wallet-title">{cashierWalletLabel}</span>
              <div className="cashier-wallet-row">
                <strong className="cashier-wallet-balance">{cashierBalanceText}</strong>
                {cashierWalletIsDemo && (
                  <button
                    type="button"
                    className="cashier-reset-button"
                    onClick={() => void resetDemoWallet()}
                    disabled={!authUser || !walletBalances || walletLoading || !!walletError || cashierResetting}
                  >
                    <RotateCcw size={15} aria-hidden="true" />
                    {cashierResetting ? 'Resetting balance…' : 'Reset Starter balance'}
                  </button>
                )}
                {!cashierWalletIsDemo && (showDepositAction || showWithdrawAction) && (
                  <div className="cashier-real-actions" role="group" aria-label="Real account actions">
                    {showDepositAction && (
                      <button
                        type="button"
                        className="cashier-action-button"
                        onClick={() => openCashierPayment('deposit')}
                        disabled={!authUser || cashierPaymentBusy}
                      >
                        Deposit
                      </button>
                    )}
                    {showWithdrawAction && (
                      <button
                        type="button"
                        className="cashier-action-button"
                        onClick={() => openCashierPayment('withdrawal')}
                        disabled={!authUser || cashierPaymentBusy}
                      >
                        Withdraw
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          </div>
          {cashierWalletIsDemo && (
            <aside className="cashier-info-card">
              <span className="cashier-info-icon"><Wallet size={19} aria-hidden="true" /></span>
              <p>Starter account balance can be reset to $10,000.00 at any time. Open trades remain active after a reset, and their results can change the balance later. Deposits and withdrawals are available when payments are configured.</p>
            </aside>
          )}
          {!cashierWalletIsDemo && cashierPaymentMode && (
            <div className="cashier-payment-overlay">
              <button
                type="button"
                className="cashier-payment-backdrop"
                aria-label="Close payment dialog"
                onClick={() => {
                  if (!cashierPaymentBusy) setCashierPaymentMode(null);
                }}
              />
                {cashierPaymentMode === 'deposit' && (cashierDepositConfirmation || cashierDepositSuccess) ? (
                  <section
                    className={`cashier-payment-form cashier-deposit-confirmation${cashierDepositSuccess ? ' is-success' : cashierDepositConfirmation === 'failed' ? ' is-failed' : ' is-pending'}`}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="cashier-deposit-confirmation-title"
                    aria-live="assertive"
                  >
                    <div className="cashier-payment-heading">
                      <strong id="cashier-deposit-confirmation-title">Deposit confirmation</strong>
                      <button
                        type="button"
                        className="cashier-payment-close"
                        onClick={() => setCashierPaymentMode(null)}
                        aria-label="Close deposit confirmation"
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    </div>
                    {cashierDepositSuccess ? (
                      <article className="cashier-deposit-notice is-success">
                        <div className="cashier-deposit-success-mark" aria-hidden="true">✓</div>
                        <div>
                          <strong>Congratulations!</strong>
                          <p>Your deposit is confirmed and added to your real trading wallet.</p>
                          <b>{formatMoney(cashierDepositSuccess.amount)} USD deposit credited</b>
                          {cashierDepositSuccess.welcomeBonus > 0 && (
                            <p className="cashier-deposit-bonus">
                              50% deposit bonus added: {formatMoney(cashierDepositSuccess.welcomeBonus)} USD
                            </p>
                          )}
                          <b>
                            Total added: {formatMoney(cashierDepositSuccess.amount + cashierDepositSuccess.welcomeBonus)} USD
                          </b>
                        </div>
                      </article>
                    ) : cashierDepositConfirmation === 'failed' ? (
                      <article className="cashier-deposit-notice is-failed">
                        <div className="cashier-deposit-failure-mark" aria-hidden="true">!</div>
                        <div>
                          <strong>Failed</strong>
                          <p>The deposit was not confirmed. No funds were added to your real trading wallet.</p>
                        </div>
                      </article>
                    ) : (
                      <article className="cashier-deposit-notice is-pending">
                        <span className="cashier-deposit-spinner" aria-hidden="true" />
                        <div>
                          <strong>Waiting for confirmation…</strong>
                          <p>We’re checking your deposit. Your real balance will update as soon as it is confirmed.</p>
                          {cashierDepositCheckError && <p role="status">{cashierDepositCheckError}</p>}
                          <b>{formatMoney(Number(cashierPaymentAmount))} USD</b>
                        </div>
                      </article>
                    )}
                  </section>
                ) : (
                <form
                className="cashier-payment-form"
                role="dialog"
                aria-modal="true"
                aria-labelledby="cashier-payment-title"
                onSubmit={(event) => void submitCashierPayment(event)}
              >
                <div className="cashier-payment-heading">
                  <strong id="cashier-payment-title">{cashierPaymentMode === 'deposit' ? 'Deposit with M-Pesa' : 'Request a withdrawal'}</strong>
                  <button
                    type="button"
                    className="cashier-payment-close"
                    onClick={() => setCashierPaymentMode(null)}
                    disabled={cashierPaymentBusy}
                    aria-label="Close payment form"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
                <label className="cashier-payment-field">
                  Amount (USD)
                  <input
                    type="number"
                    min={cashierPaymentMode === 'deposit' ? '5' : '20'}
                    max={cashierPaymentMode === 'deposit' ? '500' : undefined}
                    step="0.01"
                    inputMode="decimal"
                    value={cashierPaymentAmount}
                    onChange={(event) => setCashierPaymentAmount(event.target.value)}
                    disabled={cashierPaymentBusy}
                    required
                  />
                </label>
                {cashierPaymentMode === 'deposit' && (
                  <div className="cashier-amount-quick-picks" role="group" aria-label="Choose a deposit amount">
                    {[5, 10, 20, 50, 100, 200, 500].map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        className={Number(cashierPaymentAmount) === amount ? 'is-selected' : ''}
                        onClick={() => setCashierPaymentAmount(String(amount))}
                        disabled={cashierPaymentBusy}
                      >
                        ${amount}
                      </button>
                    ))}
                  </div>
                )}
                <label className="cashier-payment-field">
                  M-Pesa phone number receiving {cashierPaymentMode === 'deposit' ? 'the prompt' : 'the withdrawal'}
                  <input
                    type="tel"
                    autoComplete="tel"
                    inputMode="tel"
                    value={cashierPaymentPhone}
                    onChange={(event) => setCashierPaymentPhone(event.target.value)}
                    disabled={cashierPaymentBusy || cashierPaymentPhoneLoading}
                    placeholder={cashierPaymentPhoneLoading ? 'Loading account phone…' : '+254…'}
                    required
                  />
                  <small>Prefilled from your account phone. Edit it to use a different number.</small>
                </label>
                <p className="cashier-payment-conversion">
                  {cashierKesPerUsd
                    ? `Approx. KES ${Math.round((Number(cashierPaymentAmount) || 0) * cashierKesPerUsd).toLocaleString('en-KE')} at KES ${cashierKesPerUsd.toLocaleString('en-US')} per USD.`
                    : 'KES/USD rate is not available yet. An administrator must set it before payments can be processed.'}
                </p>
                {cashierPaymentMode === 'deposit' && (
                  <p className="cashier-payment-note">
                    A payment prompt will be sent to the phone number entered above. Your USD balance is credited after payment confirmation. Every confirmed deposit earns an additional 50% bonus.
                  </p>
                )}
                <div className="cashier-payment-actions">
                  <button
                    type="submit"
                    className="cashier-action-button"
                    disabled={cashierPaymentBusy || !authUser || cashierPaymentPhoneLoading}
                  >
                    {cashierPaymentBusy
                      ? 'Processing…'
                      : cashierPaymentMode === 'deposit'
                        ? 'Send STK'
                        : 'Withdraw'}
                  </button>
                  <button
                    type="button"
                    className="admin-button"
                    onClick={() => setCashierPaymentMode(null)}
                    disabled={cashierPaymentBusy}
                  >
                    Cancel
                  </button>
                </div>
              </form>
              )}
            </div>
          )}
          <section
            className="cashier-transaction-section"
            aria-label={cashierWalletIsDemo ? 'Synthetic market list' : 'Transaction history'}
          >
            {!cashierWalletIsDemo && (
              <div className="cashier-section-heading">
                <h2 id="transaction-history-title">Transaction history</h2>
              </div>
            )}
            {cashierTransactionsLoading && !cashierTransactions.length ? (
              <p className="cashier-message" role="status">Loading transactions…</p>
            ) : visibleCashierTransactions.length ? (
              <div className="cashier-transaction-list">
                {visibleCashierTransactions
                  .map((transaction) => (
                    <article className="cashier-transaction-row" key={transaction.id}>
                      <div>
                        <strong>{transaction.type === 'deposit' ? 'Deposit' : 'Withdrawal'}</strong>
                        <span>{localTime(Number.isFinite(Date.parse(transaction.createdAt)) ? Date.parse(transaction.createdAt) / 1000 : 0)} UTC</span>
                        {transaction.welcomeBonus !== undefined && transaction.welcomeBonus > 0 && (
                          <span className="cashier-deposit-bonus">
                            Deposit bonus +{formatMoney(transaction.welcomeBonus)} USD
                          </span>
                        )}
                      </div>
                      <strong className="cashier-transaction-amount">
                        {transaction.type === 'deposit' ? '+' : '-'}{formatMoney(transaction.amount)}
                      </strong>
                      {transaction.type === 'deposit' && transaction.status === 'pending' ? (
                        <span className="cashier-transaction-status is-processing">Awaiting confirmation</span>
                      ) : (
                        <span className={`cashier-transaction-status is-${transaction.status}${transaction.status === 'completed' ? ` is-${transaction.type}` : ''}`}>
                          {transaction.status.charAt(0).toUpperCase() + transaction.status.slice(1)}
                        </span>
                      )}
                    </article>
                  ))}
              </div>
            ) : (
              <div className="cashier-market-list">
                {VOLATILITY_SYMBOLS.map((symbol) => {
                  const liveSymbol = market.symbols.find((item) => item.symbol === symbol.symbol);
                  const marketOpen = !!liveSymbol?.exchangeOpen && !liveSymbol.suspended;
                  const trend = cashierMarketTrends[symbol.symbol] ?? [];
                  const trendMin = trend.length ? Math.min(...trend) : 0;
                  const trendMax = trend.length ? Math.max(...trend) : 0;
                  const trendRange = trendMax - trendMin;
                  const trendCoordinates = trend.map((quote, index) => {
                    const x = trend.length === 1 ? 0 : index * (56 / (trend.length - 1));
                    const y = trendRange === 0 ? 14 : 26 - ((quote - trendMin) / trendRange) * 24;
                    return { x, y };
                  });
                  const trendPath = trendCoordinates.length >= 2
                    ? trendCoordinates.slice(0, -1).reduce((path, point, index) => {
                      const previous = trendCoordinates[Math.max(0, index - 1)];
                      const next = trendCoordinates[index + 1];
                      const following = trendCoordinates[Math.min(trendCoordinates.length - 1, index + 2)];
                      const controlOneX = point.x + (next.x - previous.x) / 6;
                      const controlOneY = point.y + (next.y - previous.y) / 6;
                      const controlTwoX = next.x - (following.x - point.x) / 6;
                      const controlTwoY = next.y - (following.y - point.y) / 6;
                      return `${path} C ${controlOneX},${controlOneY} ${controlTwoX},${controlTwoY} ${next.x},${next.y}`;
                    }, `M ${trendCoordinates[0].x},${trendCoordinates[0].y}`)
                    : '';
                  const isBullish = trend.length >= 2
                    ? trend.at(-1)! >= trend[0]
                    : true;
                  return (
                    <article className="cashier-market-row" key={symbol.symbol}>
                      <div className="cashier-market-info">
                        <span className="cashier-market-icon"><BarChart3 size={15} aria-hidden="true" /></span>
                        <div>
                          <strong>{symbol.name}</strong>
                          <span>{symbol.symbol}</span>
                        </div>
                      </div>
                      <svg
                        className={`cashier-market-trend ${isBullish ? 'is-bullish' : 'is-bearish'}`}
                        viewBox="0 0 56 28"
                        role="img"
                        aria-label={`${symbol.name} ${trend.length ? (isBullish ? 'bullish' : 'bearish') : 'trend'} trend`}
                      >
                        {trendPath && <path d={trendPath} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
                      </svg>
                      <span className={`cashier-market-status ${marketOpen ? 'is-open' : 'is-closed'}`}>
                        {marketOpen ? 'Market open' : 'Market closed'}
                      </span>
                      <button
                        type="button"
                        className="cashier-trade-button"
                        onClick={() => {
                          market.setSelectedSymbol(symbol.symbol);
                          setCurrentPage('hub');
                        }}
                      >
                        Trade
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </section>
      )}

      <div className={`page-content${currentPage !== 'hub' ? ' is-inactive-page' : ''}`}>
        <div className="mobile-page-heading">Traders Hub</div>
        <div className="workspace-grid">
          <div className="primary-column">
            <section className="panel market-panel" id="market">
              <div className="market-summary">
                <div
                  className={`market-select-wrap${marketMenuOpen ? ' is-open' : ''}`}
                  ref={marketSelectorRef}
                  onBlur={(event) => {
                    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                      setMarketMenuOpen(false);
                    }
                  }}
                >
                  <label htmlFor="market-select">
                    Volatility index
                    <span className={`market-status ${marketOpen ? 'open' : 'closed'}`}>
                      <i />
                      {selectedMarket
                        ? marketOpen ? 'Market open' : selectedMarket.suspended ? 'Trading suspended' : 'Market closed'
                        : 'Awaiting market'}
                    </span>
                  </label>
                  <div className="select-control">
                    <BarChart3 size={16} />
                    <button
                      ref={marketSelectorButtonRef}
                      type="button"
                      id="market-select"
                      className="market-select-button"
                      aria-haspopup="menu"
                      aria-expanded={marketMenuOpen}
                      aria-controls="market-options"
                      aria-label="Select active market"
                      disabled={!market.symbols.length}
                      onClick={() => setMarketMenuOpen((open) => !open)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setMarketMenuOpen(true);
                        }
                      }}
                    >
                      <span className="market-select-value">
                        {selectedMarket ? `${selectedMarket.name} · ${selectedMarket.symbol}` : 'Select a market'}
                      </span>
                      <ChevronDown size={15} className={`select-chevron${marketMenuOpen ? ' is-open' : ''}`} />
                    </button>
                  </div>
                  {marketMenuOpen && (
                    <div className="market-options" id="market-options" ref={marketOptionsRef} role="menu" aria-label="Available volatility markets">
                      {groupedSymbols.map(([group, symbols]) => (
                        <div className="market-option-group" key={group} role="group" aria-label={group}>
                          <span className="market-option-heading">{group}</span>
                          {symbols.map((symbol) => (
                            <button
                              className={`market-option${market.selectedSymbol === symbol.symbol ? ' selected' : ''}`}
                              key={symbol.symbol}
                              type="button"
                              role="menuitemradio"
                              aria-checked={market.selectedSymbol === symbol.symbol}
                              onClick={() => {
                                market.setSelectedSymbol(symbol.symbol);
                                setMarketMenuOpen(false);
                                marketSelectorButtonRef.current?.focus();
                              }}
                              onKeyDown={handleMarketOptionKeyDown}
                            >
                              {symbol.name} · {symbol.symbol}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="price-summary">
                  <div className="price-readout">
                    <div className="price-main">
                      <span className="price-label">{latestLiveTick ? 'LIVE PRICE' : 'LATEST AVAILABLE PRICE'}</span>
                      <strong className={latestLiveTick ? '' : 'historical-price'}>
                        {formattedPrice ? <>{pricePrefix}<span className="price-last-digit-highlight">{priceLastDigit}</span></> : '—'}
                      </strong>
                    </div>
                  </div>
                  <span className="tick-time">
                    {currentTick ? <><Clock3 size={12} /> {localTime(currentTick.epoch)} UTC</> : 'Awaiting provider data'}
                  </span>
                </div>
              </div>

              <div className="chart-section">
                <div className="chart-heading">
                  <div className="interval-picker" aria-label="Historical chart interval">
                    {(['1m', '5m', '15m', '30m', '1h'] as const).map((range) => (
                      <button
                        key={range}
                        type="button"
                        className={market.interval === range ? 'selected' : ''}
                        onClick={() => market.setInterval(range)}
                        aria-pressed={market.interval === range}
                      >
                        {range}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="chart-style-toggle"
                    onClick={() => market.setChartStyle(market.chartStyle === 'area' ? 'candlestick' : 'area')}
                    aria-label={`Switch to ${market.chartStyle === 'area' ? 'candlestick' : 'area line'} chart`}
                  >
                    {market.chartStyle === 'area' ? 'Candlesticks' : 'Area line'}
                  </button>
                </div>
                <PriceChart
                  symbol={market.selectedSymbol}
                  interval={market.interval}
                  ticks={market.chartTicks}
                  candles={market.chartCandles}
                  chartStyle={market.chartStyle}
                  loading={market.chartLoading}
                  theme={theme}
                />
              </div>
              {kind !== 'rise-fall' && (
                <section className="digit-distribution-panel" id="statistics">
                <div className="section-heading">
                  <h2>Digit distribution</h2>
                </div>
                <div
                  className="digit-distribution"
                  role="img"
                  aria-label={activeDigit === null
                    ? 'Digit distribution from zero to nine. Waiting for market data.'
                    : `Digit distribution from zero to nine. Active last digit: ${activeDigit}.${activeDigitTrade ? ' An open trade highlights the live digit in blue.' : digitExitDescription}`}
                >
                  <div className="digit-distribution-track">
                    {Array.from({ length: 10 }, (_, value) => {
                      const percentage = digitPercentages[value];
                      const isHighest = percentage !== null && percentage === highestDigitPercentage;
                      const isLowest = percentage !== null &&
                        percentage === lowestDigitPercentage &&
                        lowestDigitPercentage !== highestDigitPercentage;
                      const isLiveTradeDigit = !!activeDigitTrade && value === activeDigit;
                      const isExitTradeDigit = !activeDigitTrade &&
                        selectedDigitExitHighlight?.digit === value;
                      return (
                        <div className="digit-item" key={value}>
                        <span className="digit-percentage">
                          {percentage === null ? '—' : `${percentage.toFixed(1)}%`}
                        </span>
                        <span
                          className={`digit-circle${isHighest ? ' is-highest' : ''}${isLowest ? ' is-lowest' : ''}${isLiveTradeDigit ? ' is-contract-active' : ''}${isExitTradeDigit ? ` is-exit-${selectedDigitExitHighlight?.outcome}` : ''}`}
                        >
                          {value}
                        </span>
                        </div>
                      );
                    })}
                    {pointerDigit !== null && (
                      <span
                        className={`digit-pointer${activeDigitTrade ? ' is-practice-active' : ''}${!activeDigitTrade && selectedDigitExitHighlight ? ` is-exit-${selectedDigitExitHighlight.outcome}` : ''}`}
                        style={{ left: `${((pointerDigit + 0.5) / 10) * 100}%` }}
                      />
                    )}
                  </div>
                </div>
                </section>
              )}
            </section>

            <TradeHistoryPanel
              activeWallet={activeWallet}
              activeTradeView={activeTradeView}
              historyError={historyError}
              walletTrades={walletTrades}
              visibleTrades={visibleTrades}
              totalProfit={totalProfit}
              onTradeViewChange={setActiveTradeView}
            />
          </div>

          <aside className="side-column" id="trade">
            <section className="panel practice-panel">
              <div className="practice-panel-header">
                <div>
                  <h2>Place a trade</h2>
                </div>
                <span className="practice-icon"><Activity size={17} /></span>
              </div>

              <div className="form-field">
                <label>Contract type</label>
                <div className="contract-tabs">
                  {(Object.keys(kindLabels) as PracticeKind[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={kind === item ? 'selected' : ''}
                      onClick={() => chooseKind(item)}
                      title={kindLabels[item]}
                    >
                      {kindLabels[item]}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`control-row ${['over-under', 'matches-differs'].includes(kind) ? 'control-row--three' : ''}`}>
                {['over-under', 'matches-differs'].includes(kind) && (
                  <div className="form-field">
                    <label htmlFor="prediction-digit">Prediction Digit</label>
                    <input
                      id="prediction-digit"
                      className="prediction-digit-input"
                      type="number"
                      min="0"
                      max="9"
                      step="1"
                      value={digit}
                      aria-invalid={digitError !== ''}
                      aria-describedby={digitError ? 'prediction-digit-error' : undefined}
                      onChange={(event) => setDigit(event.target.value)}
                    />
                    {digitError && <p id="prediction-digit-error" className="trade-action-error" role="alert">{digitError}</p>}
                  </div>
                )}
                <div className="form-field">
                  <label htmlFor="duration">Duration</label>
                  <div className={kind === 'rise-fall' ? 'input-suffix duration-control' : 'input-suffix'}>
                    <input
                      id="duration"
                      type="number"
                      min={durationLimits.min}
                      max={durationLimits.max}
                      step="1"
                      value={duration}
                      aria-invalid={durationError !== ''}
                      onChange={(event) => setDuration(event.target.value)}
                      disabled={!contractInfo}
                    />
                    {kind === 'rise-fall' ? (
                      <select
                        aria-label="Rise/Fall duration unit"
                        value={riseFallDurationUnit}
                        onChange={(event) => setRiseFallDurationUnit(event.target.value === 'm' ? 'm' : 's')}
                        disabled={!contractInfo}
                      >
                        <option value="s">Seconds</option>
                        <option value="m">Minutes</option>
                      </select>
                    ) : <span>{durationLimits.unit}</span>}
                  </div>
                </div>
                <div className="form-field">
                  <label htmlFor="stake">Stake</label>
                  <div className="input-prefix">
                    <span>$</span>
                    <input
                      id="stake"
                      type="number"
                      min="0.35"
                      step="0.01"
                      value={stake}
                      onChange={(event) => setStake(event.target.value)}
                    />
                  </div>
                </div>
              </div>

              {renderContractActions('inline')}
              {loadedSignalMessage && (
                <p className="ai-signal-loaded-note" role="status">{loadedSignalMessage}</p>
              )}
              {tradeActionError && <p className="trade-action-error" role="status">{tradeActionError}</p>}
              {trades.some((trade) => trade.accountType === activeWallet && trade.status === 'Open' && trade.symbol === market.selectedSymbol) && (
                <div className="open-trade-note">
                  <span className="loading-dot" />
                  {trades.filter((trade) => trade.accountType === activeWallet && trade.status === 'Open' && trade.symbol === market.selectedSymbol).length} open trade(s) awaiting settlement
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
      <nav className="mobile-bottom-nav" aria-label="Primary navigation">
        <button
          type="button"
          className={currentPage === 'hub' && mobileNavigationTab === 'home' ? 'is-active' : ''}
          aria-current={currentPage === 'hub' && mobileNavigationTab === 'home' ? 'page' : undefined}
          onClick={() => {
            setMobileNavigationTab('home');
            setCurrentPage('hub');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <Home size={18} aria-hidden="true" /><span>Home</span>
        </button>
        <button
          type="button"
          className={currentPage === 'hub' && mobileNavigationTab === 'trade' ? 'is-active' : ''}
          aria-current={currentPage === 'hub' && mobileNavigationTab === 'trade' ? 'page' : undefined}
          onClick={() => {
            setMobileNavigationTab('trade');
            setCurrentPage('hub');
            window.setTimeout(() => document.getElementById('trade')?.scrollIntoView({ behavior: 'smooth' }), 0);
          }}
        >
          <BarChart3 size={18} aria-hidden="true" /><span>Trade</span>
        </button>
        <button
          type="button"
          className={currentPage === 'cashier' ? 'is-active' : ''}
          aria-current={currentPage === 'cashier' ? 'page' : undefined}
          onClick={() => {
            setMobileNavigationTab('wallet');
            setCurrentPage('cashier');
          }}
        >
          <Wallet size={18} aria-hidden="true" /><span>Wallet</span>
        </button>
        <button
          type="button"
          className={currentPage === 'support' ? 'is-active' : ''}
          aria-current={currentPage === 'support' ? 'page' : undefined}
          onClick={() => {
            setMobileNavigationTab('support');
            setCurrentPage('support');
          }}
        >
          <LifeBuoy size={18} aria-hidden="true" /><span>Support</span>
        </button>
        <button
          type="button"
          className={currentPage === 'settings' ? 'is-active' : ''}
          aria-current={currentPage === 'settings' ? 'page' : undefined}
          onClick={() => {
            setMobileNavigationTab('profile');
            setCurrentPage('settings');
          }}
        >
          <UserRound size={18} aria-hidden="true" /><span>Profile</span>
        </button>
      </nav>
      {currentPage === 'hub' && renderContractActions('floating')}
    </main>
  );
}

function TradeRow({ trade, currency }: { trade: PracticeTrade; currency: string }) {
  const brandName = useBrandName();
  const isOpen = trade.status === 'Open';
  const entryPrecision = precisionFromPip(trade.entryPipSize);
  const exitPrecision = precisionFromPip(trade.exitPipSize ?? trade.entryPipSize);
  return (
    <article className="trade-row">
      <div className="trade-symbol-icon"><Activity size={15} /></div>
      <div className="trade-info">
        <strong>{trade.symbol}<span>{trade.contractLabel}</span><span>{trade.accountType === 'demo' ? 'STARTER' : 'REAL'}</span></strong>
        <small>
          {trade.duration}{trade.durationUnit} · Entry {trade.entryPrice.toFixed(entryPrecision)}{trade.accountType === 'real' ? trade.entryDigit : ''} · {trade.accountType === 'real' ? `${brandName} digit` : 'digit'} {trade.entryDigit} · {localTime(trade.entryEpoch)} UTC
        </small>
      </div>
      <div className="trade-result">
        {isOpen ? (
          <>
            <span className="trade-status open"><i /> Open · {trade.elapsed}/{trade.duration}</span>
          </>
        ) : (
          <>
            <span className={`trade-status ${trade.status.toLowerCase()}`}>{trade.status === 'Won' ? 'Won' : 'Lost'}</span>
            <strong className={(trade.profit ?? 0) > 0 ? 'positive' : (trade.profit ?? 0) < 0 ? 'negative' : ''}>
              {(trade.profit ?? 0) > 0 ? '+' : ''}{(trade.profit ?? 0).toFixed(2)} {currency}
            </strong>
            <small>
              Market exit {trade.exitPrice?.toFixed(exitPrecision) ?? '—'}{trade.accountType === 'real' && trade.exitDigit !== undefined ? trade.exitDigit : ''} · {trade.accountType === 'real' ? `${brandName} digit` : 'digit'} {trade.exitDigit ?? '—'} · {trade.exitEpoch ? `${localTime(trade.exitEpoch)} UTC` : ''}
            </small>
          </>
        )}
      </div>
    </article>
  );
}
