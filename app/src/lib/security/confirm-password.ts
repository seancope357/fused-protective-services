import 'server-only';
import { createClient } from '@supabase/supabase-js';

/** Supabase checks the password in a separate, non-persistent session. Never
 * replace the browser's active session or reuse this sign-in for a later action. */
export async function confirmOwnPassword(userId: string, email: string, password: string): Promise<boolean> {
    const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    }).auth;
    const { data, error } = await auth.signInWithPassword({ email, password });
    if (error || !data.session) return false;
    const { error: revokeError } = await auth.signOut({ scope: 'local' });
    return !revokeError && data.user?.id === userId;
}
