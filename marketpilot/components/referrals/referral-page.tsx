'use client';

import { useEffect, useMemo, useState } from 'react';
import { BadgeDollarSign, Check, Copy, Link2, Users, WalletCards } from 'lucide-react';
import { useBrandName } from '@/components/brand-provider';
import { adaptBrandError } from '@/lib/brand-name';
import { getSupabaseBrowserClient } from '@/lib/supabase/browser';

type ReferralSummary = {
  referralCode: string;
  referredByCode: string | null;
  totalReferrals: number;
  referredUsers: Array<{ username: string; joinedAt: string }>;
  depositsUsd: number;
  earningsUsd: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numericValue(value: unknown): number | null {
  const parsed = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseReferralSummary(value: unknown): ReferralSummary {
  if (!isRecord(value)) throw new Error('Your referral summary returned invalid data.');
  const { referralCode, referredByCode, totalReferrals, referredUsers, depositsUsd, earningsUsd } = value;
  const referrals = numericValue(totalReferrals);
  const deposits = numericValue(depositsUsd);
  const earnings = numericValue(earningsUsd);
  const invitedUsers = Array.isArray(referredUsers)
    ? referredUsers.flatMap((item) => {
        if (!isRecord(item) || typeof item.username !== 'string' || typeof item.joinedAt !== 'string') return [];
        if (!Number.isFinite(Date.parse(item.joinedAt))) return [];
        return [{ username: item.username, joinedAt: item.joinedAt }];
      })
    : [];
  if (
    typeof referralCode !== 'string' ||
    !/^[A-Z][0-9][A-Z0-9]{5}$/.test(referralCode) ||
    (referredByCode !== null &&
      (typeof referredByCode !== 'string' || !/^[A-Z][0-9][A-Z0-9]{5}$/.test(referredByCode))) ||
    referrals === null ||
    deposits === null ||
    earnings === null
  ) {
    throw new Error('Your referral summary returned invalid data.');
  }
  return {
    referralCode,
    referredByCode,
    totalReferrals: referrals,
    referredUsers: invitedUsers,
    depositsUsd: deposits,
    earningsUsd: earnings,
  };
}

function money(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function compactDeposits(amount: number): string {
  if (amount < 1_000) return money(amount);
  return `$${(amount / 1_000).toLocaleString('en-US', {
    maximumFractionDigits: 1,
    minimumFractionDigits: 0,
  })}k`;
}

export function ReferralPage({ userId }: { userId: string | null }) {
  const brandName = useBrandName();
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [codeCopied, setCodeCopied] = useState(false);
  const [codeCopyError, setCodeCopyError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setSummary(null);
    setError('');
    if (!userId) {
      setLoading(false);
      return () => { active = false; };
    }

    setLoading(true);
    let loadingSummary = false;
    const loadSummary = async () => {
      if (loadingSummary) return;
      loadingSummary = true;
      if (active) setError('');
      try {
        const { data, error: requestError } = await getSupabaseBrowserClient()
          .rpc('marketpilot_get_referral_summary');
        if (requestError) throw requestError;
        if (active) setSummary(parseReferralSummary(data));
      } catch (requestError) {
        if (active) {
          setError(requestError instanceof Error
            ? adaptBrandError(requestError.message, brandName)
            : 'Your referral details could not be loaded.');
        }
      } finally {
        loadingSummary = false;
        if (active) setLoading(false);
      }
    };
    const refreshSummary = () => {
      if (document.visibilityState === 'visible') void loadSummary();
    };
    void loadSummary();
    window.addEventListener('focus', refreshSummary);
    document.addEventListener('visibilitychange', refreshSummary);
    const refreshTimer = window.setInterval(refreshSummary, 30_000);

    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      window.removeEventListener('focus', refreshSummary);
      document.removeEventListener('visibilitychange', refreshSummary);
    };
  }, [brandName, refresh, userId]);

  const referralLink = useMemo(() => {
    if (!summary || typeof window === 'undefined') return '';
    const url = new URL('/', window.location.origin);
    url.searchParams.set('ref', summary.referralCode);
    url.searchParams.set('auth', 'signup');
    return url.toString();
  }, [summary]);

  const referralInviteText = `Join me on ${brandName} and start trading today!`;
  const referralInviteMessage = referralLink ? `${referralInviteText}\n\n${referralLink}` : '';

  const copyReferralLink = async () => {
    setCopyError('');
    setCopied(false);
    try {
      await navigator.clipboard.writeText(referralLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopyError('Could not copy the referral link. You can still copy it from the field.');
    }
  };

  const copyReferralCode = async () => {
    setCodeCopyError('');
    setCodeCopied(false);
    if (!summary) {
      setCodeCopyError('Your referral code is not available.');
      return;
    }
    try {
      await navigator.clipboard.writeText(summary.referralCode);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 2_000);
    } catch {
      setCodeCopyError('Could not copy the referral code.');
    }
  };

  return (
    <section className="page-content referral-page" aria-labelledby="referral-title">
      <header className="page-heading referral-heading">
        <div>
          <p className="eyebrow">GROW YOUR COMMUNITY</p>
          <h1 id="referral-title">Refer &amp; Earn</h1>
          <p className="heading-subtitle">Invite friends and earn 7% of each referred user’s completed deposits.</p>
        </div>
      </header>

      {!userId && <p className="cashier-message">Sign in to view your referral link and earnings.</p>}
      {loading && <p className="cashier-message" role="status">Loading your referral details…</p>}
      {error && (
        <div className="referral-error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => setRefresh((value) => value + 1)}>Try again</button>
        </div>
      )}

      {summary && (
        <>
          <article className="referral-share-card">
            <div className="referral-card-heading">
              <span className="referral-metric-icon"><Link2 size={18} /></span>
              <div>
                <h2>Your referral link</h2>
                <p>
                  Share this link to invite someone to create an account. Your code is{' '}
                  <strong>{summary.referralCode}</strong>{' '}
                  <button type="button" className="referral-code-copy" onClick={() => void copyReferralCode()}>
                    {codeCopied ? 'Copied' : 'Copy code'}
                  </button>
                </p>
              </div>
            </div>
            {codeCopyError && <p className="referral-inline-error" role="alert">{codeCopyError}</p>}
            <div className="referral-link-row">
              <input aria-label="Your referral link" readOnly value={referralLink} />
              <button type="button" onClick={() => void copyReferralLink()} disabled={!referralLink}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </div>
            {copyError && <p className="referral-inline-error" role="alert">{copyError}</p>}
            <div className="referral-share-actions" aria-label="Share your referral link">
              <a
                className="referral-share-button referral-share-button--whatsapp"
                href={`https://wa.me/?text=${encodeURIComponent(referralInviteMessage)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Share on WhatsApp
              </a>
              <a
                className="referral-share-button referral-share-button--facebook"
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(referralLink)}&quote=${encodeURIComponent(referralInviteText)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Share on Facebook
              </a>
            </div>
          </article>

          <div className="referral-metrics" aria-label="Referral totals">
            <article className="referral-metric-card">
              <span className="referral-metric-icon"><Users size={18} /></span>
              <span className="referral-metric-label">Total referrals</span>
              <strong>{summary.totalReferrals.toLocaleString('en-US')}</strong>
              <small>People who joined with your link</small>
            </article>
            <article className="referral-metric-card">
              <span className="referral-metric-icon"><WalletCards size={18} /></span>
              <span className="referral-metric-label">Deposits</span>
              <strong>{compactDeposits(summary.depositsUsd)}</strong>
              <small>Total completed deposits from your referrals</small>
            </article>
            <article className="referral-metric-card referral-metric-card--earnings">
              <span className="referral-metric-icon"><BadgeDollarSign size={18} /></span>
              <span className="referral-metric-label">My earnings</span>
              <strong>{money(summary.earningsUsd)}</strong>
              <small>7% commission on completed deposits</small>
            </article>
          </div>

          <article className="referral-share-card referral-invited-card">
            <div className="referral-card-heading">
              <span className="referral-metric-icon"><Users size={18} /></span>
              <div>
                <h2>People invited</h2>
                <p>{summary.totalReferrals} account{summary.totalReferrals === 1 ? '' : 's'} joined with your referral link.</p>
              </div>
            </div>
            {summary.referredUsers.length ? (
              <ul className="referral-invited-list">
                {summary.referredUsers.map((referredUser) => (
                  <li key={`${referredUser.username}-${referredUser.joinedAt}`}>
                    <strong>@{referredUser.username}</strong>
                    <time dateTime={referredUser.joinedAt}>
                      Joined {new Date(referredUser.joinedAt).toLocaleDateString()}
                    </time>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="referral-invited-empty">
                No referred accounts are recorded yet. This list refreshes automatically while the page is open.
              </p>
            )}
          </article>

          {summary.referredByCode && (
            <p className="referral-attribution">
              You were referred by user code <strong>{summary.referredByCode}</strong>.
            </p>
          )}

          <article className="referral-how-card">
            <h2>How Refer &amp; Earn works</h2>
            <ol>
              <li>Share your unique link with friends.</li>
              <li>When someone signs up through it, their account is linked to your referral code.</li>
              <li>Earn 7% of each referred user’s completed deposit. Your earnings update automatically.</li>
            </ol>
            <p>Grow your earnings by sharing your link with more people and inviting them to get started. Deposits and commissions are shown in USD; deposits below $1,000 are exact, and larger totals are displayed in thousands.</p>
            <p className="referral-disclaimer">Deposit bonuses are subject to the offer terms shown in your account.</p>
          </article>
        </>
      )}
    </section>
  );
}
