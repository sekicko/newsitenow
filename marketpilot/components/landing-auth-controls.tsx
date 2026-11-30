'use client';

import type { User } from '@supabase/supabase-js';
import { AuthControls } from '@/components/auth/auth-controls';
import type { WalletAccount } from '@/lib/wallets';

const handleUserChange = (user: User | null) => {
  if (user) window.location.assign('/');
};

const handleWalletChange = (_wallet: WalletAccount) => {};

export function LandingAuthControls() {
  return (
    <AuthControls
      onUserChange={handleUserChange}
      balances={null}
      activeWallet="demo"
      walletLoading={false}
      walletError=""
      onWalletChange={handleWalletChange}
    />
  );
}
