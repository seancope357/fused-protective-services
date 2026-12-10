import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { homeFor as entryHomeFor } from '@/lib/security/entry';
import { evaluateMfa, type MfaVerdict } from '@/lib/security/policy';

export type Role = 'owner' | 'staff' | 'client' | 'officer';

export type Session = {
    userId: string;
    email: string | null;
    role: Role;
    clientId: string | null;
    officerId: string | null;
    fullName: string | null;
    /** Set on accounts created with a temporary password (SPEC-012). Lives in
        app_metadata, which only the service role can write. */
    mustChangePassword: boolean;
};

/** The signed-in user's profile, or null. Cached per request. */
export const getSession = cache(async (): Promise<Session | null> => {
    const supabase = await createSupabaseServerClient();
    const { data: userData } = await supabase.auth.getUser();
    const user = userData.user;
    if (!user) return null;
    const { data: profile } = await supabase
        .from('profiles')
        .select('role, client_id, officer_id, full_name')
        .eq('id', user.id)
        .maybeSingle();
    if (!profile) return null;
    return {
        userId: user.id,
        email: user.email ?? null,
        role: profile.role as Role,
        clientId: profile.client_id,
        officerId: profile.officer_id,
        fullName: profile.full_name,
        mustChangePassword: user.app_metadata?.must_change_password === true
    };
});

export const homeFor = (role: Role): string => entryHomeFor(role);

/**
 * What the entry screens (/login, /login/mfa, recovery) need to know about the
 * visitor (SPEC-022). One read, so the pages cannot disagree:
 *   anon        not signed in
 *   no_profile  signed in, but no portal profile (would loop between / and /login)
 *   unlinked    a client whose account is not linked to a client record yet
 *   ready       signed in with a profile; `mfa` is the proxy's own verdict
 */
export type EntryState =
    | { kind: 'anon' }
    | { kind: 'no_profile'; email: string | null }
    | { kind: 'unlinked'; session: Session }
    | { kind: 'ready'; session: Session; mfa: MfaVerdict; hasVerifiedFactor: boolean; aal: string | null };

export async function getEntryState(): Promise<EntryState> {
    const supabase = await createSupabaseServerClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return { kind: 'anon' };
    const session = await getSession();
    if (!session) return { kind: 'no_profile', email: userData.user.email ?? null };
    if (session.role === 'client' && !session.clientId) return { kind: 'unlinked', session };
    const [{ data: factors }, { data: aal }] = await Promise.all([supabase.auth.mfa.listFactors(), supabase.auth.mfa.getAuthenticatorAssuranceLevel()]);
    const hasVerifiedFactor = factors?.all.some((f) => f.status === 'verified') ?? null;
    const currentLevel = aal?.currentLevel ?? null;
    const mfa = evaluateMfa({ role: session.role, userId: session.userId, hasVerifiedFactor, currentLevel, nextLevel: aal?.nextLevel ?? null }, process.env.PORTAL_PASSWORD_ONLY_OWNER_ID);
    return { kind: 'ready', session, mfa, hasVerifiedFactor: hasVerifiedFactor === true, aal: currentLevel };
}

export async function requireStaff(): Promise<Session> {
    const session = await getSession();
    if (!session) redirect('/login?next=/portal');
    if (session.role !== 'owner' && session.role !== 'staff') redirect(homeFor(session.role));
    return session;
}

export async function requireClient(): Promise<Session & { clientId: string }> {
    const session = await getSession();
    if (!session) redirect('/login?next=/client');
    if (session.role !== 'client' || !session.clientId) redirect(session.role === 'client' ? '/login?unscoped=1' : homeFor(session.role));
    return session as Session & { clientId: string };
}
