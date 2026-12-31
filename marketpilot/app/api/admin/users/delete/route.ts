import { NextResponse, type NextRequest } from 'next/server';
import { isSameOriginRequest } from '@/lib/request-origin';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { isMarketPilotAdmin } from '@/lib/supabase/marketpilot-admin-access';
import { createSupabaseServerClient } from '@/lib/supabase/server';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This account deletion request is not allowed.' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'A valid account deletion request is required.' }, { status: 400 });
  }

  const userId = isRecord(body) ? body.userId : null;
  const confirmation = isRecord(body) ? body.confirmation : null;
  if (
    typeof userId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) ||
    confirmation !== 'DELETE'
  ) {
    return NextResponse.json({ error: 'Confirm the account deletion and try again.' }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Sign in as an administrator to delete an account.' }, { status: 401 });
  }

  let isAdmin: boolean;
  try {
    isAdmin = await isMarketPilotAdmin(supabase, user);
  } catch (error) {
    console.error('Could not verify admin access for account deletion.', error);
    return NextResponse.json({ error: 'Administrator access could not be verified.' }, { status: 503 });
  }
  if (!isAdmin) {
    return NextResponse.json({ error: 'Only administrators can delete accounts.' }, { status: 403 });
  }

  let admin: ReturnType<typeof getSupabaseAdminClient>;
  try {
    admin = getSupabaseAdminClient();
  } catch (error) {
    console.error('Server-side Supabase is not configured for account deletion.', error);
    if (
      error instanceof Error &&
      error.message.includes('Set SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY')
    ) {
      return NextResponse.json({
        error: 'Account deletion requires SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY in the server environment.',
      }, { status: 503 });
    }
    return NextResponse.json({
      error: 'Server-side Supabase is not configured to delete accounts.',
    }, { status: 503 });
  }

  const { error: validationError } = await supabase.rpc('marketpilot_admin_validate_user_deletion', {
    p_user_id: userId,
  });
  if (validationError) {
    if (validationError.code === 'P0002') {
      return NextResponse.json({ error: 'The selected account no longer exists.' }, { status: 404 });
    }
    if (validationError.code === '42501') {
      return NextResponse.json({ error: 'Admin accounts and your own account cannot be deleted here.' }, { status: 403 });
    }
    if (validationError.code === '22023') {
      return NextResponse.json({ error: validationError.message }, { status: 400 });
    }
    console.error('Could not validate admin account deletion.', validationError.message);
    return NextResponse.json({ error: 'The account could not be validated for deletion.' }, { status: 503 });
  }

  const { error: deletionError } = await admin.auth.admin.deleteUser(userId, false);
  if (deletionError) {
    console.error('Supabase Auth account deletion failed.', deletionError.message);
    return NextResponse.json({
      error: 'The account could not be deleted. Check that the account-deletion migration has been applied, then retry.',
    }, { status: 503 });
  }

  return NextResponse.json({ deleted: true });
}
