'use client';

import { useActionState, useEffect, useState } from 'react';
import { requestMagicLink, type AuthState } from '@/lib/auth-actions';
import { requestPasswordReset } from '@/lib/security/recovery-actions';
import { EMAIL_LINK_LIFETIME_MINUTES } from '@/lib/security/policy';

const initial: AuthState = {};

/** Seconds left before another link may be requested; ticks once a second.
    Starts from the server's own number, so it matches the server's refusal. */
function useCooldown(state: AuthState): number {
    const [left, setLeft] = useState(0);
    useEffect(() => {
        if (!state.retryAfter) return;
        const until = Date.now() + state.retryAfter * 1000;
        const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
        tick();
        const id = window.setInterval(tick, 1000);
        return () => window.clearInterval(id);
    }, [state]);
    return left;
}

const COPY = {
    link: {
        heading: 'Email sign-in',
        hint: 'We email you a sign-in link. No password to remember.',
        submit: 'Email me a sign-in link',
        pending: 'Sending…',
        sentTitle: 'Check your email',
        sentBody: 'If it has portal access, a sign-in link is on its way to',
        after: null as string | null
    },
    reset: {
        heading: 'Password reset',
        hint: 'Use the email address you sign in with.',
        submit: 'Email me a reset link',
        pending: 'Sending…',
        sentTitle: 'Check your email',
        sentBody: 'If it belongs to command staff, a password reset link is on its way to',
        after: 'After you open the link you will enter your authenticator code, then choose a new password.'
    }
};

/**
 * The address → "sent to …" → Resend flow shared by magic links and password
 * reset (SPEC-022 §3). Every reply is the same for known and unknown
 * addresses; the countdown comes from the server so it matches its limit.
 */
export function EmailLinkForm({ kind, next }: { kind: 'link' | 'reset'; next?: string }) {
    const [state, action, pending] = useActionState(kind === 'link' ? requestMagicLink : requestPasswordReset, initial);
    const [email, setEmail] = useState('');
    const [editing, setEditing] = useState(false);
    const left = useCooldown(state);
    const copy = COPY[kind];
    const sent = Boolean(state.sentTo) && !editing;
    const id = `${kind}-email`;

    useEffect(() => {
        if (state.sentTo) setEditing(false);
    }, [state]);

    return (
        <form action={action} className="stack" aria-busy={pending} aria-labelledby={`${kind}-heading`}>
            <h2 id={`${kind}-heading`} className="visually-hidden">{copy.heading}</h2>
            {next ? <input type="hidden" name="next" value={next} /> : null}
            {sent ? (
                <section className="entry-sent stack" aria-labelledby={`${kind}-sent`}>
                    <h3 id={`${kind}-sent`} className="entry-sent__title">{copy.sentTitle}</h3>
                    <p>
                        {copy.sentBody} <strong className="entry-sent__address">{state.sentTo}</strong>.
                    </p>
                    <ul className="bullets small">
                        <li>It works once and expires in {EMAIL_LINK_LIFETIME_MINUTES} minutes.</li>
                        <li>Not there after a minute or two? Check your spam or junk folder.</li>
                        {copy.after ? <li>{copy.after}</li> : null}
                    </ul>
                    <input type="hidden" name="email" value={state.sentTo ?? ''} />
                    <div className="entry-actions">
                        <button type="submit" className="btn btn--ghost btn--block" disabled={pending || left > 0}>
                            {pending ? copy.pending : left > 0 ? `Resend available in ${left}s` : 'Resend the link'}
                        </button>
                        <button
                            type="button"
                            className="btn btn--ghost btn--block"
                            onClick={() => {
                                setEmail(state.sentTo ?? '');
                                setEditing(true);
                            }}
                        >
                            Use a different email
                        </button>
                    </div>
                </section>
            ) : (
                <>
                    <div className="field">
                        <label htmlFor={id}>Email address</label>
                        <input
                            id={id}
                            name="email"
                            type="email"
                            autoComplete="email"
                            inputMode="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                            enterKeyHint="send"
                            placeholder="you@company.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            aria-describedby={`${id}-hint`}
                        />
                        <div className="field__hint" id={`${id}-hint`}>{copy.hint}</div>
                    </div>
                    <button type="submit" className="btn btn--gold btn--block" disabled={pending || left > 0}>
                        {pending ? copy.pending : left > 0 ? `Try again in ${left}s` : copy.submit}
                    </button>
                </>
            )}
            <p className={`alert ${state.error ? 'alert--bad' : 'alert--good'} ${sent ? 'visually-hidden' : ''}`} role="status" aria-live="polite">
                {state.error ?? (sent ? state.message : '') ?? ''}
            </p>
        </form>
    );
}
