'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { signInWithPassword, type AuthState } from '@/lib/auth-actions';
import type { LoginMethod } from '@/lib/security/entry';
import { EmailLinkForm } from './email-link-form';

const initial: AuthState = {};

function loginHref(method: LoginMethod, next: string): string {
    const params = new URLSearchParams();
    params.set('as', method);
    if (next !== '/') params.set('next', next);
    return `/login?${params.toString()}`;
}

export function LoginForms({ next, method, recovery, staffEmailLinks }: {
    next: string; method: LoginMethod; recovery: boolean; staffEmailLinks: boolean;
}) {
    const emailLink = loginHref('link', next);
    return method === 'link' ? (
        <>
            <EmailLinkForm kind="link" next={next} />
            <nav className="entry-alternative" aria-label="Other ways to sign in">
                <Link href={loginHref('staff', next)} className="entry-link">Owner and staff sign-in</Link>
            </nav>
        </>
    ) : (
        <>
            <StaffForm next={next} recovery={recovery} />
            <nav className="entry-alternative" aria-label="Other ways to sign in">
                {!recovery && staffEmailLinks ? <Link href={emailLink} className="entry-link">No password? Use an email link for now</Link> : null}
                <Link href={emailLink} className="entry-link">Client and officer sign-in</Link>
            </nav>
        </>
    );
}

function StaffForm({ next, recovery }: { next: string; recovery: boolean }) {
    const [state, action, pending] = useActionState(signInWithPassword, initial);
    return (
        <form action={action} className="stack" aria-busy={pending} aria-labelledby="staff-heading">
            <h2 id="staff-heading" className="visually-hidden">Owner and staff sign-in</h2>
            <input type="hidden" name="next" value={next === '/' ? '/portal' : next} />
            <div className="field">
                <label htmlFor="pw-email">Email address</label>
                <input id="pw-email" name="email" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} required enterKeyHint="next" />
            </div>
            <div className="field">
                <label htmlFor="pw-password">Password</label>
                <input id="pw-password" name="password" type="password" autoComplete="current-password" required enterKeyHint="go" aria-describedby="pw-hint" />
                <div className="field__hint" id="pw-hint">Have your authenticator ready if your account requires one.</div>
            </div>
            <button type="submit" className="btn btn--gold btn--block" disabled={pending}>
                {pending ? 'Signing in…' : 'Sign in'}
            </button>
            <p className="alert alert--bad" role="status" aria-live="polite">{state.error ?? ''}</p>
            {recovery ? <Link href="/login/forgot" className="entry-link entry-standalone-link">Forgot password?</Link> : null}
        </form>
    );
}
