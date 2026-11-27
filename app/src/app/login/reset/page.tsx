import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { passwordRecoveryEnabled } from '@/lib/security/recovery-flag';
import { getSession } from '@/lib/auth';
import { resetGate } from '@/lib/security/reset-gate';
import { MIN_PASSWORD_LENGTH } from '@/lib/security/policy';
import { EntryCard } from '../entry-card';
import { ResetForm } from './form';

export const metadata: Metadata = { title: 'Choose a new password' };
export const dynamic = 'force-dynamic';

/* The last step of recovery (SPEC-022 §4). resetGate() sends anyone who
   has not opened a reset link, is not staff, or — with an authenticator
   enrolled — has not yet passed /login/mfa, somewhere else first. */
export default async function ResetPage() {
    if (!passwordRecoveryEnabled()) notFound();
    const gate = await resetGate();
    if (gate) redirect(gate);
    const session = await getSession();
    return (
        <EntryCard eyebrow="Password reset · last step" title="Choose a new password">
            <p>
                Signed in as <strong>{session?.email}</strong>. Saving signs out every other device on this account.
            </p>
            <ResetForm min={MIN_PASSWORD_LENGTH} />
            <form action="/auth/signout" method="post">
                <button type="submit" className="btn btn--ghost btn--sm">Cancel and sign out</button>
            </form>
        </EntryCard>
    );
}
