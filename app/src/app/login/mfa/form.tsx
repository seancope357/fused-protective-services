'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { verifyMfaChallenge, type MfaState } from '@/lib/security/mfa-actions';

/**
 * Six digits submit on their own (SPEC-022 §5); the button stays for anyone
 * who prefers it. A code the server rejected is never re-sent automatically,
 * and a rejection clears the field and puts the cursor back in it.
 */
export function MfaChallengeForm({ next }: { next: string }) {
    const [state, action, pending] = useActionState(verifyMfaChallenge, {} as MfaState);
    const [code, setCode] = useState('');
    const form = useRef<HTMLFormElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const tried = useRef('');

    useEffect(() => {
        if (!state.error) return;
        setCode('');
        input.current?.focus();
    }, [state]);

    const onChange = (value: string) => {
        setCode(value);
        const digits = value.replace(/\D/g, '');
        if (digits.length === 6 && digits !== tried.current && !pending) {
            tried.current = digits;
            form.current?.requestSubmit();
        }
    };

    return (
        <form ref={form} action={action} className="stack" aria-busy={pending} onSubmit={() => (tried.current = code.replace(/\D/g, ''))}>
            <input type="hidden" name="next" value={next} />
            <div className="field">
                <label htmlFor="code">6-digit code</label>
                <input
                    ref={input}
                    id="code"
                    name="code"
                    className="entry-code"
                    inputMode="numeric"
                    pattern="[0-9 ]*"
                    autoComplete="one-time-code"
                    maxLength={7}
                    required
                    autoFocus
                    enterKeyHint="done"
                    value={code}
                    onChange={(e) => onChange(e.target.value)}
                    aria-describedby="code-hint"
                    aria-invalid={state.error ? true : undefined}
                />
                <div className="field__hint" id="code-hint">It checks as soon as you type the sixth digit.</div>
            </div>
            <button type="submit" className="btn btn--gold btn--block" disabled={pending}>{pending ? 'Checking…' : 'Verify'}</button>
            <p className="alert alert--bad" role="status" aria-live="polite">{state.error ?? ''}</p>
        </form>
    );
}
