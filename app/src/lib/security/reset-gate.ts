import 'server-only';
import { cookies } from 'next/headers';
import { getEntryState, homeFor } from '@/lib/auth';
import { RECOVERY_COOKIE, RESET_PATH } from './entry';

/** Where the reset screen must send this visitor first, or null when the form may show. */
export async function resetGate(): Promise<string | null> {
    const jar = await cookies();
    const state = await getEntryState();
    if (state.kind === 'anon') return '/login/forgot?error=reset_expired';
    if (state.kind !== 'ready') return '/login';
    const { session } = state;
    if (session.role !== 'owner' && session.role !== 'staff') return homeFor(session.role);
    if (!jar.get(RECOVERY_COOKIE)) return homeFor(session.role);
    if (state.hasVerifiedFactor && state.aal !== 'aal2') return `/login/mfa?next=${encodeURIComponent(RESET_PATH)}`;
    return null;
}

