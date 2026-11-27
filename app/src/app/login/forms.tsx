'use client';

import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import { signInWithPassword, type AuthState } from '@/lib/auth-actions';
import { LOGIN_METHOD_KEY, parseLoginMethod, type LoginMethod } from '@/lib/security/entry';
import { EmailLinkForm } from './email-link-form';

const initial: AuthState = {};

function readSaved(): LoginMethod | null {
    try {
        return parseLoginMethod(window.localStorage.getItem(LOGIN_METHOD_KEY));
    } catch {
        return null;
    }
}

/**
 * Method choice (SPEC-022 §2): a native radio group, so arrow keys, focus and
 * the accessible name come from the browser. `?as=` wins; otherwise the last
 * method chosen on this device. Only the method is stored, never the email.
 */
export function LoginForms({ next, initialMethod, recovery = true }: { next: string; initialMethod: LoginMethod | null; recovery?: boolean }) {
    const [method, setMethod] = useState<LoginMethod>(initialMethod ?? 'link');
    useEffect(() => {
        if (initialMethod) return;
        const saved = readSaved();
        if (saved) setMethod(saved);
    }, [initialMethod]);
    const choose = (m: LoginMethod) => {
        setMethod(m);
        try {
            window.localStorage.setItem(LOGIN_METHOD_KEY, m);
        } catch {
            /* Private mode: the choice just is not remembered. */
        }
    };

    return (
        <div className="stack">
            <fieldset className="entry-method">
                <legend className="entry-method__legend">How do you sign in?</legend>
                <div className="entry-method__options">
                    <label className="entry-method__option">
                        <input type="radio" name="method" value="link" checked={method === 'link'} onChange={() => choose('link')} />
                        <span className="entry-method__title">Email link</span>
                        <span className="entry-method__who">Clients and officers</span>
                    </label>
                    <label className="entry-method__option">
                        <input type="radio" name="method" value="staff" checked={method === 'staff'} onChange={() => choose('staff')} />
                        <span className="entry-method__title">Password + code</span>
                        <span className="entry-method__who">Command staff</span>
                    </label>
                </div>
            </fieldset>
            {method === 'link' ? <EmailLinkForm kind="link" next={next} /> : <StaffForm next={next} recovery={recovery} />}
        </div>
    );
}

function StaffForm({ next, recovery }: { next: string; recovery: boolean }) {
    const [state, action, pending] = useActionState(signInWithPassword, initial);
    return (
        <form action={action} className="stack" aria-busy={pending} aria-labelledby="staff-heading">
            <h2 id="staff-heading" className="visually-hidden">Command staff sign-in</h2>
            <input type="hidden" name="next" value={next === '/' ? '/portal' : next} />
            <div className="field">
                <label htmlFor="pw-email">Email address</label>
                <input id="pw-email" name="email" type="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} required enterKeyHint="next" />
            </div>
            <div className="field">
                <div className="entry-label-row">
                    <label htmlFor="pw-password" className="field__label">Password</label>
                    {recovery ? <Link href="/login/forgot" className="entry-link">Forgot password?</Link> : null}
                </div>
                <input id="pw-password" name="password" type="password" autoComplete="current-password" required enterKeyHint="go" aria-describedby="pw-hint" />
                <div className="field__hint" id="pw-hint">Next you will enter the 6-digit code from your authenticator app.</div>
            </div>
            <button type="submit" className="btn btn--gold btn--block" disabled={pending}>
                {pending ? 'Signing in…' : 'Sign in'}
            </button>
            <p className="alert alert--bad" role="status" aria-live="polite">{state.error ?? ''}</p>
        </form>
    );
}
