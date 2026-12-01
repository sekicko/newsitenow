import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Check,
  Clock3,
  Layers3,
  LockKeyhole,
  MonitorSmartphone,
  Play,
  WalletCards,
  Zap,
} from 'lucide-react';
import Image from 'next/image';
import { BrandName } from '@/components/brand-provider';
import { LandingAuthControls } from '@/components/landing-auth-controls';
import { LandingMarketChart } from '@/components/landing-market-chart';
import { LandingMarketFeedProvider } from '@/components/landing-market-feed';
import { LandingMarketTicker } from '@/components/landing-market-ticker';

const featureCards = [
  {
    icon: Activity,
    title: 'Live Market Data',
    description: 'Follow The real-time market data prices on each tick update as you monitor your trades. ',
    tone: 'blue',
  },

  {
    icon: WalletCards,
    title: 'Real Wallet & Payments',
    description: 'Use the connected wallet to review your real balance, deposits, withdrawals, and payment status.',
    tone: 'green',
  },
  {
    icon: WalletCards,
    title: 'Real & Starter Accounts',
    description: 'Switch between your live wallet and starter account. Account balances are shown from your signed-in account.',
    tone: 'amber',
  },
];

const steps = [
  {
    number: '01',
    title: 'Create an account',
    description: 'Sign up with your details to open your workspace.',
  },
  {
    number: '02',
    title: 'Explore your account',
    description: 'Review your balance and the tools available in your workspace.',
  },
  {
    number: '03',
    title: 'Explore a contract',
    description: 'Choose an available market and contract, then monitor activity and manage your account.',
  },
];

function SignupLink({ children, className }: { children: React.ReactNode; className: string }) {
  return (
    <a className={className} href="/?auth=signup">
      {children}
    </a>
  );
}

export function MarketPilotLandingPage() {
  return (
    <LandingMarketFeedProvider>
    <main className="mp-home">
      <header className="mp-header">
        <div className="mp-container mp-nav">
          <a className="mp-brand" href="/" aria-label="Home">
            <span className="mp-brand-mark"><Activity size={19} strokeWidth={2.5} /></span>
            <span className="mp-brand-wordmark"><span>QUICKTRADE</span><em>OPTIONS</em></span>
          </a>
          <nav className="mp-nav-links" aria-label="Main navigation">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
          </nav>
          <div className="mp-nav-actions">
            <LandingAuthControls />
          </div>
        </div>
      </header>

      <section className="mp-hero mp-container">
        <LandingMarketTicker />
        <div className="mp-hero-copy">
          <div className="mp-hero-pill"><span className="mp-status-dot" /> Live market data. Market access.</div>
          <p className="mp-kicker">A premium live trading workspace</p>
          <h1>TRADE SMART.<br /><span>EARN MORE.</span></h1>
          <p className="mp-hero-tagline">Your Success, Our Priority</p>
          <p className="mp-hero-description">
            Follow live volatility-index prices, explore available contracts, and manage your account in one workspace.
          </p>
          <div className="mp-hero-actions">
            <SignupLink className="mp-button mp-button-primary">
              Create your free account <ArrowRight size={17} />
            </SignupLink>
            <a className="mp-button mp-button-secondary" href="/?auth=signup">
              <Play size={15} fill="currentColor" /> Explore markets
            </a>
          </div>
          <div className="mp-trust-row" aria-label="Platform features">
            <span><Check size={14} /> Live market data</span>
            <span><Check size={14} /> Real &amp; starter wallets</span>
            <span><Check size={14} /> Flexible contracts</span>
          </div>
        </div>
        <div className="mp-preview-card" aria-label="Workspace preview">
          <div className="mp-preview-top">
            <div className="mp-window-dots" aria-hidden="true"><i /><i /><i /></div>
            <span className="mp-preview-label">QUICKTRADE OPTIONS · MARKET VIEW</span>
            <span className="mp-sim-badge"><span /> MARKET DATA</span>
          </div>
          <div className="mp-preview-stage" aria-label="Golden bull and market chart illustration">
            <Image
              className="mp-preview-bull"
              src="/quicktrade-bull.webp"
              alt="A golden bull in a dramatic trading environment"
              fill
              preload
              sizes="(max-width: 760px) 100vw, 58vw"
            />
            <div className="mp-stage-candles" aria-hidden="true">
              <i /><i /><i /><i /><i /><i /><i /><i /><i />
            </div>
            <svg className="mp-stage-arrow" viewBox="0 0 120 90" aria-hidden="true">
              <path d="M12 72 48 46l19 13 38-42" />
              <path d="M78 17h27v27" />
            </svg>
            <span className="mp-stage-caption">BUILT AROUND LIVE MARKETS</span>
          </div>
          <div className="mp-preview-body">
            <LandingMarketChart />
          </div>
          <aside className="mp-preview-sidebar">
            <div className="mp-side-heading"><span>ACCOUNT MODES</span></div>
            <div className="mp-account-mode-card">
              <strong>REAL &amp; STARTER WALLETS</strong>
              <p>Sign in to see your account balances and transaction history.</p>
            </div>
            <div className="mp-side-section-title">AVAILABLE CONTRACTS</div>
            <div className="mp-contract-row"><span className="mp-contract-icon mp-icon-blue"><ArrowUpRight size={15} /></span><span>Rise / Fall</span><ArrowRight size={14} /></div>
            <div className="mp-contract-row"><span className="mp-contract-icon mp-icon-green"><BarChart3 size={15} /></span><span>Over / Under</span><ArrowRight size={14} /></div>
            <div className="mp-contract-row"><span className="mp-contract-icon mp-icon-purple"><Activity size={15} /></span><span>Even / Odd</span><ArrowRight size={14} /></div>
            <div className="mp-contract-row"><span className="mp-contract-icon mp-icon-amber"><Layers3 size={15} /></span><span>Matches / Differs</span><ArrowRight size={14} /></div>
            <SignupLink className="mp-button mp-button-primary mp-sidebar-button">
              Open workspace <ArrowRight size={15} />
            </SignupLink>
          </aside>
        </div>
      </section>

      <section className="mp-section mp-container" id="features">
        <div className="mp-section-heading">
          <div><p className="mp-section-eyebrow"><Zap size={14} /> THE PLATFORM</p><h2>Built for thoughtful trading</h2></div>
          <p>Explore market data and contract options as you monitor activity and manage your account.</p>
        </div>
        <div className="mp-feature-grid">
          {featureCards.map(({ icon: Icon, title, description, tone }) => (
            <article className="mp-feature-card" key={title}>
              <span className={`mp-feature-icon mp-tone-${tone}`}><Icon size={19} /></span>
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mp-section mp-steps-section" id="how-it-works">
        <div className="mp-container">
          <div className="mp-section-heading">
            <div><p className="mp-section-eyebrow"><Clock3 size={14} /> GET STARTED</p><h2>Three steps to get started</h2></div>
            <p>Open your account and explore market data and available contracts.</p>
          </div>
          <div className="mp-steps-grid">
            {steps.map((step) => (
              <article className="mp-step-card" key={step.number}>
                <span className="mp-step-number">{step.number}</span>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mp-container mp-final-cta">
        <div className="mp-cta-orb" aria-hidden="true" />
        <div className="mp-cta-copy">
          <p className="mp-section-eyebrow"><Activity size={14} /> YOUR NEXT STEP</p>
          <h2>Explore the markets.<br /><span>Stay in control.</span></h2>
          <p>Open your free account and manage your balance from anywhere.</p>
        </div>
        <div className="mp-cta-actions">
          <SignupLink className="mp-button mp-button-primary">Create free account <ArrowRight size={16} /></SignupLink>
          <a className="mp-button mp-button-secondary" href="/?auth=signup"><Play size={14} fill="currentColor" /> Explore markets</a>
        </div>
      </section>

      <section className="mp-container mp-mobile-promo" aria-label="Mobile and web access">
        <span className="mp-mobile-icon"><MonitorSmartphone size={22} /></span>
        <div className="mp-mobile-copy">
          <span className="mp-section-eyebrow"><BrandName />, WHERE YOU ARE</span>
          <h2>Your trading companion, wherever you are.</h2>
          <div className="mp-mobile-badges"><span><Check size={12} /> Browser-based</span><span><Check size={12} /> Mobile-ready</span><span><Check size={12} /> Account access</span></div>
        </div>
        <SignupLink className="mp-button mp-button-secondary">Launch web app <ArrowRight size={15} /></SignupLink>
      </section>

      <footer className="mp-footer">
        <div className="mp-container mp-footer-inner">
          <a className="mp-brand mp-footer-brand" href="/" aria-label="Home">
            <span className="mp-brand-mark"><Activity size={16} strokeWidth={2.5} /></span>
            <span className="mp-brand-wordmark"><span>QUICKTRADE</span><em>OPTIONS</em></span>
          </a>
          <div className="mp-footer-links"><a href="/terms">Terms</a><a href="#features">Features</a><a href="#how-it-works">How it works</a></div>
          <span className="mp-copyright">© 2026 <BrandName /></span>
        </div>
      </footer>
    </main>
    </LandingMarketFeedProvider>
  );
}
