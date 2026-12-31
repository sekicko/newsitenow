import 'server-only';

import type { User } from '@supabase/supabase-js';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

type AuthenticatedSupabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

function isMissingAdminRpc(error: { code?: string; message: string }): boolean {
  return error.code === 'PGRST202' ||
    error.message.includes('Could not find the function public.marketpilot_is_admin');
}

export async function isMarketPilotAdmin(
  supabase: AuthenticatedSupabase,
  user: Pick<User, 'id' | 'email'>,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('marketpilot_is_admin');
  if (!error) return data === true;
  if (!isMissingAdminRpc(error)) {
    throw new Error(`Could not verify administrator access: ${error.message}`);
  }

  console.error('Admin-check RPC is missing from the Supabase schema cache; checking the server-side allowlist.', {
    code: error.code,
    message: error.message,
  });

  const admin = getSupabaseAdminClient();
  const { data: userIdMatch, error: userIdError } = await admin
    .from('marketpilot_admins')
    .select('id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (userIdError) {
    throw new Error(`Could not check the administrator allowlist by user ID: ${userIdError.message}`);
  }
  if (userIdMatch) return true;

  const email = user.email?.trim().toLowerCase();
  if (!email) return false;

  const { data: emailMatch, error: emailError } = await admin
    .from('marketpilot_admins')
    .select('id')
    .eq('email', email)
    .maybeSingle();
  if (emailError) {
    throw new Error(`Could not check the administrator allowlist by email: ${emailError.message}`);
  }
  return emailMatch !== null;
}
