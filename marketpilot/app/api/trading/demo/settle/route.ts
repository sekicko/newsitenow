import { NextResponse, type NextRequest } from 'next/server';
import { getDerivTickHistory } from '@/lib/deriv-market-server';
import {
  findDurationExpiryTick,
  getLastDigit,
  VOLATILITY_SYMBOLS,
  type MarketTick,
} from '@/lib/market-data';
import { isSameOriginRequest } from '@/lib/request-origin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This trade request is not allowed.' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'A valid trade ID is required.' }, { status: 400 });
  }

  const tradeId = isRecord(body) ? body.tradeId : null;
  const requestedSymbol = isRecord(body) && typeof body.symbol === 'string'
    ? VOLATILITY_SYMBOLS.find(({ symbol }) => symbol === body.symbol)
    : undefined;
  const requestedEntryEpoch = finiteNumber(isRecord(body) ? body.entryEpoch : null);
  if (
    typeof tradeId !== 'string' ||
    tradeId.length < 1 ||
    tradeId.length > 100 ||
    !requestedSymbol ||
    requestedEntryEpoch === null ||
    !Number.isInteger(requestedEntryEpoch)
  ) {
    return NextResponse.json({ error: 'The saved trade ID, symbol, and entry tick are required.' }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Sign in to settle this Demo wallet trade.' }, { status: 401 });
  }

  try {
    const { data: trade, error: tradeError } = await supabase
      .from('marketpilot_practice_trades')
      .select('symbol, contract_type, duration, duration_unit, entry_price, entry_pip_size, entry_epoch, status, exit_price, exit_pip_size, exit_digit, exit_epoch, payout, profit, outcome_source')
      .eq('user_id', user.id)
      .eq('id', tradeId)
      .eq('account_type', 'demo')
      .maybeSingle();
    if (tradeError) throw tradeError;
    if (!trade) return NextResponse.json({ error: 'This Demo wallet trade was not found.' }, { status: 404 });

    if (trade.status !== 'open') {
      const { data: wallet, error: walletError } = await supabase
        .from('marketpilot_wallets')
        .select('balance')
        .eq('user_id', user.id)
        .eq('account_type', 'demo')
        .maybeSingle();
      if (walletError) throw walletError;
      const balance = finiteNumber(wallet?.balance);
      if (balance === null) throw new Error('The Demo wallet balance is unavailable.');
      return NextResponse.json({
        status: trade.status,
        balance,
        payout: finiteNumber(trade.payout) ?? 0,
        profit: finiteNumber(trade.profit) ?? 0,
        exitPrice: finiteNumber(trade.exit_price),
        exitPipSize: finiteNumber(trade.exit_pip_size),
        exitDigit: finiteNumber(trade.exit_digit),
        exitEpoch: finiteNumber(trade.exit_epoch),
        outcomeSource: trade.outcome_source ?? 'market_data',
      });
    }

    const entryPrice = finiteNumber(trade.entry_price);
    const entryPipSize = finiteNumber(trade.entry_pip_size);
    const entryEpoch = finiteNumber(trade.entry_epoch);
    const duration = finiteNumber(trade.duration);
    if (
      typeof trade.symbol !== 'string' ||
      typeof trade.contract_type !== 'string' ||
      entryPrice === null ||
      entryPipSize === null ||
      entryEpoch === null ||
      duration === null ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      (trade.duration_unit === 't'
        ? duration < (trade.contract_type === 'CALL' || trade.contract_type === 'PUT' ? 10 : 1) ||
          duration > (trade.contract_type === 'CALL' || trade.contract_type === 'PUT' ? 30 : 15)
        : (trade.duration_unit !== 's' && trade.duration_unit !== 'm') ||
          !['CALL', 'PUT'].includes(trade.contract_type) ||
          duration > 60)
    ) {
      throw new Error('The saved Demo trade has invalid entry details.');
    }
    if (trade.symbol !== requestedSymbol.symbol || entryEpoch !== requestedEntryEpoch) {
      return NextResponse.json({ error: 'The submitted trade entry does not match the saved trade.' }, { status: 409 });
    }

    const ticks = await getDerivTickHistory(
      requestedSymbol.symbol,
      { count: 5_000, start: entryEpoch },
    );
    let entryIndex = -1;
    ticks.forEach((tick, index) => {
      if (
        tick.epoch === entryEpoch &&
        tick.quote === entryPrice &&
        tick.pipSize === entryPipSize
      ) entryIndex = index;
    });
    if (entryIndex < 0) {
      throw new Error('Deriv history could not verify this trade’s entry price.');
    }

    const exitTick: MarketTick | null | undefined = trade.duration_unit === 't'
      ? ticks[entryIndex + duration]
      : findDurationExpiryTick(ticks, entryEpoch, duration, trade.duration_unit);
    if (!exitTick) return NextResponse.json({ status: 'open' });

    const { data, error } = await supabase.rpc('marketpilot_settle_demo_practice_trade', {
      p_trade_id: tradeId,
      p_account_type: 'demo',
      p_exit_price: exitTick.quote,
      p_exit_pip_size: exitTick.pipSize,
      p_exit_digit: getLastDigit(exitTick),
      p_exit_epoch: exitTick.epoch,
    });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        return NextResponse.json({
          error: 'Demo settlement is not configured in Supabase. Apply migration 20261126000300_marketpilot_real_simulated_trades.sql and 20261130000300_marketpilot_time_based_rise_fall_durations.sql.',
        }, { status: 503 });
      }
      if (error.code === '22023') {
        return NextResponse.json({ error: 'The selected Deriv expiry tick failed settlement validation.' }, { status: 409 });
      }
      console.error('Demo market trade could not be settled.', error.message);
      throw new Error('The Demo wallet trade could not be settled. It will retry automatically.');
    }
    if (!isRecord(data) || (data.status !== 'open' && data.status !== 'won' && data.status !== 'lost')) {
      throw new Error('The database returned an invalid Demo wallet settlement.');
    }
    return NextResponse.json(data);
  } catch (error) {
    console.error('Demo market-trade settlement route failed.', error);
    return NextResponse.json({
      error: error instanceof Error
        ? error.message
        : 'The Demo wallet trade could not be settled. It will retry automatically.',
    }, { status: 503 });
  }
}
