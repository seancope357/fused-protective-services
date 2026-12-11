import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getEntryState } from '@/lib/auth';
import { site } from '@/lib/shared';
import { destinationFor, RESET_PATH } from '@/lib/security/entry';
import { EntryCard } from '../entry-card';
import { MfaChallengeForm } from './form';
import { getDispatchPhone } from '@/lib/dispatch-line';
import { DispatchLink } from '@/components/dispatch-link';

export const metadata: Metadata = { title: 'Verify sign-in' };
export const dynamic = 'force-dynamic';

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
    const { next } = await searchParams;
    const state = await getEntryState();
    if (state.kind !== 'ready') redirect('/login');
    /* The reset screen is the one destination outside the role's own area. */
    const destination = next === RESET_PATH ? RESET_PATH : destinationFor(state.session.role, next);
    /* Nothing to verify (already at aal2, not staff, or no factor yet): go on.
       The proxy still sends an unenrolled staff member to enrolment. */
    if (state.mfa !== 'challenge') redirect(destination);
    const phone = await getDispatchPhone();
    const recovering = destination === RESET_PATH;
    return (
        <EntryCard eyebrow={recovering ? 'Password reset · step 2 of 3' : 'Command staff · step 2 of 2'} title="Enter your authenticator code">
            <p>
                Signed in as <strong>{state.session.email}</strong>. Open your authenticator app and enter the current 6-digit code for the{' '}
                {site.shortName} portal.{recovering ? ' Then you can choose a new password.' : ''}
            </p>
            <MfaChallengeForm next={destination} />
            <p className="small entry-lost">
                Lost your phone or authenticator? Contact the owner through dispatch at{' '}
                {phone ? <><DispatchLink phone={phone} /> or </> : null}<a href={`mailto:${site.email}`}>{site.email}</a>. Two-factor is
                only reset after we confirm who you are.
            </p>
            <form action="/auth/signout" method="post">
                <button type="submit" className="btn btn--ghost btn--sm">Sign out and use another account</button>
            </form>
        </EntryCard>
    );
}
