'use client';

import { useActionState } from 'react';
import { completePasswordReset } from '@/lib/security/recovery-actions';
import type { AuthState } from '@/lib/auth-actions';

export function ResetForm({ min }: { min: number }) {
    const [state, action, pending] = useActionState(completePasswordReset, {} as AuthState);
    return (
        <form action={action} className="stack" aria-busy={pending}>
            <div className="field">
                <label htmlFor="reset-pw">New password</label>
                <input id="reset-pw" name="password" type="password" minLength={min} required autoComplete="new-password" aria-describedby="reset-pw-hint" enterKeyHint="next" />
                <div className="field__hint" id="reset-pw-hint">At least {min} characters. A short sentence is easy to remember.</div>
            </div>
            <div className="field">
                <label htmlFor="reset-confirm">Type it again</label>
                <input id="reset-confirm" name="confirm" type="password" minLength={min} required autoComplete="new-password" enterKeyHint="done" />
            </div>
            <button type="submit" className="btn btn--gold btn--block" disabled={pending}>{pending ? 'Saving…' : 'Save new password'}</button>
            <p className="alert alert--bad" role="status" aria-live="polite">{state.error ?? ''}</p>
        </form>
    );
}
