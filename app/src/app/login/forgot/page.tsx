import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { passwordRecoveryEnabled } from '@/lib/security/recovery-flag';
import { getEntryState, homeFor } from '@/lib/auth';
import { EntryCard } from '../entry-card';
import { EmailLinkForm } from '../email-link-form';

export const metadata: Metadata = { title: 'Reset your password' };
export const dynamic = 'force-dynamic';

export default async function ForgotPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
    if (!passwordRecoveryEnabled()) notFound();
    const params = await searchParams;
    const state = await getEntryState();
    /* Signed in already: the password is changed in Settings, not here. */
    if (state.kind === 'ready') redirect(homeFor(state.session.role));
    return (
        <EntryCard eyebrow="Command staff · password reset" title="Reset your password" params={params}>
            <p>
                Enter the email you sign in with and we will send a reset link. Your authenticator code is still required before you can
                choose a new password.
            </p>
            <EmailLinkForm kind="reset" />
            <p className="small muted">
                Clients and officers have no password: <Link href="/login?as=link">sign in with an email link</Link> instead.
            </p>
            <p>
                <Link href="/login?as=staff" className="entry-link">
                    <span aria-hidden="true">←</span> Back to sign in
                </Link>
            </p>
        </EntryCard>
    );
}
