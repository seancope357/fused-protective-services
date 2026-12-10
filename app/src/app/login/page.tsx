import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getEntryState } from '@/lib/auth';
import { destinationFor, parseLoginMethod, safeNextPath, type EntryParams } from '@/lib/security/entry';
import { EntryCard } from './entry-card';
import { LoginForms } from './forms';
import { passwordRecoveryEnabled, staffEmailLinksEnabled } from '@/lib/security/recovery-flag';

export const metadata: Metadata = { title: 'Sign in' };
export const dynamic = 'force-dynamic';

type Params = EntryParams & { next?: string; as?: string };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Params> }) {
    const params = await searchParams;
    const state = await getEntryState();

    /* Already signed in (SPEC-022 §1): go where they were headed, if it is
       theirs to see, else home. Staff part-way through two-factor finish it. */
    if (state.kind === 'ready') {
        const destination = destinationFor(state.session.role, params.next);
        if (state.mfa === 'challenge') redirect(`/login/mfa?next=${encodeURIComponent(destination)}`);
        redirect(destination);
    }

    /* Signed in, but there is nowhere to send them: say so, never loop. */
    if (state.kind === 'no_profile' || state.kind === 'unlinked') {
        const email = state.kind === 'no_profile' ? state.email : state.session.email;
        return (
            <EntryCard title="Signed in, no access yet" params={state.kind === 'unlinked' ? { unscoped: '1' } : undefined}>
                <p>
                    You are signed in as <strong>{email ?? 'this account'}</strong>,{' '}
                    {state.kind === 'no_profile' ? 'but it has no portal access. Contact dispatch to have it set up.' : 'but it is not linked to a client yet.'}
                </p>
                <form action="/auth/signout" method="post">
                    <button type="submit" className="btn btn--ghost btn--block">Sign out and use another account</button>
                </form>
            </EntryCard>
        );
    }

    const next = safeNextPath(params.next) ?? '/';
    const linkError = params.error === 'expired_link' || params.error === 'invalid_link';
    const clientOrOfficer = /^\/(?:client|officer)(?:\/|$)/.test(next.split(/[?#]/, 1)[0]);
    const method = parseLoginMethod(params.as) ?? (linkError || clientOrOfficer ? 'link' : 'staff');
    return (
        <EntryCard title={method === 'staff' ? 'Sign in' : 'Sign in by email'} params={params}>
            <LoginForms next={next} method={method} recovery={passwordRecoveryEnabled()} staffEmailLinks={staffEmailLinksEnabled()} />
        </EntryCard>
    );
}
