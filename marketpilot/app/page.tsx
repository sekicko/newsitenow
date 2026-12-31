import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { MarketPilotDashboard } from '@/components/dashboard';
import { MarketPilotLandingPage } from '@/components/landing-page';
import { isMarketPilotAdmin } from '@/lib/supabase/marketpilot-admin-access';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export default async function HomePage() {
  await connection();
  let isAuthenticated = false;

  if (process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_PUBLISHABLE_KEY?.trim()) {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError && userError.name !== 'AuthSessionMissingError') {
      throw new Error(`Could not verify the current user: ${userError.message}`);
    }

    if (user) {
      isAuthenticated = true;
      if (await isMarketPilotAdmin(supabase, user)) redirect('/admin');
    }
  }

  return isAuthenticated ? <MarketPilotDashboard /> : <MarketPilotLandingPage />;
}
