'use server';

import { getEntryState, requireStaff } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { newPasswordProblem, passwordErrorMessage as passwordError } from '@/lib/security/policy';
import { redirect } from 'next/navigation';
import { done, str } from './util';

const KEYS = ['owner_name', 'owner_email', 'owner_phone', 'default_tax_rate_pct', 'default_net_term_id', 'default_deposit_pct', 'brief_arrival_window', 'proposal_terms'] as const;

/* Passwords are read as typed. `str()` trims, but sign-in does not, so a
   trimmed password with a leading or trailing space could never be used to
   sign in. Capped only so a pasted essay is not sent to the auth server. */
const secret = (fd: FormData, key: string): string => String(fd.get(key) ?? '').slice(0, 200);

/** Key/value settings; the notification engine reads owner_email / owner_phone. */
export async function saveSettings(formData: FormData): Promise<void> {
    await requireStaff();
    const supabase = await createSupabaseServerClient();
    const rows = KEYS.map((key) => ({ key, value: str(formData, key, 4000), updated_at: new Date().toISOString() })).filter((r) => r.value !== '');
    const empty = KEYS.filter((key) => str(formData, key) === '');
    if (empty.length) await supabase.from('settings').delete().in('key', empty);
    if (rows.length) {
        const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
        if (error) done('/portal/settings', `Could not save: ${error.message}`, 'bad');
    }
    done('/portal/settings', 'Settings saved.');
}

/** Lets the signed-in staff member change their own password. */
export async function changeOwnPassword(formData: FormData): Promise<void> {
    const session = await requireStaff();
    const password = secret(formData, 'password');
    const problem = newPasswordProblem(password, secret(formData, 'confirm'));
    if (problem) done('/portal/settings', problem, 'bad');
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) done('/portal/settings', passwordError(error.code, error.message), 'bad');
    /* Changing the password here also satisfies a first-sign-in flag. */
    if (session.mustChangePassword) {
        const { supabaseAdmin } = await import('@/lib/supabase/admin');
        await supabaseAdmin().auth.admin.updateUserById(session.userId, { app_metadata: { must_change_password: false } });
        await supabase.auth.refreshSession();
    }
    done('/portal/settings', 'Password changed.');
}

/** Finish staff onboarding after MFA. The account is still marked pending
    until its password is saved and the session has refreshed. */
export async function setInitialPassword(formData: FormData): Promise<void> {
    const state = await getEntryState();
    if (state.kind !== 'ready') redirect('/login');
    const { session } = state;
    if (!session.mustChangePassword || (session.role !== 'owner' && session.role !== 'staff')) redirect('/');
    if (state.mfa !== 'ok') redirect('/login?next=%2Fportal%2Fwelcome');
    const password = secret(formData, 'password');
    const problem = newPasswordProblem(password, secret(formData, 'confirm'));
    if (problem) done('/portal/welcome', problem, 'bad');
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) done('/portal/welcome', passwordError(error.code, error.message), 'bad');
    const { supabaseAdmin } = await import('@/lib/supabase/admin');
    const { error: flagError } = await supabaseAdmin().auth.admin.updateUserById(session.userId, { app_metadata: { must_change_password: false } });
    /* The password is already changed. Retrying with a different one is safe
       and will clear the flag; the message says so rather than implying
       nothing happened. */
    if (flagError) done('/portal/welcome', 'Your new password is saved, but the portal could not finish setting up your account. Choose another new password and try once more.', 'bad');
    /* The proxy reads the flag from the session token, which still carries the
       old value. Refresh it; if that fails, a fresh sign-in issues a clean one
       rather than leaving the account bouncing between Today and this page. */
    const { error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError) {
        await supabase.auth.signOut();
        /* A coded notice: /login is public and renders no free-text ?msg (SPEC-022). */
        redirect('/login?notice=password_set');
    }
    done('/portal', 'Your password is set. Welcome to the portal.');
}
