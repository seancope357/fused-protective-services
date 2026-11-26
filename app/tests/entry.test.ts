import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { safeNextPath, destinationFor, entryNotice, parseLoginMethod, LOGIN_METHOD_KEY } from '@/lib/security/entry';
import { EMAIL_LINK_LIFETIME_MINUTES, EMAIL_LINK_COOLDOWN_SECONDS, LOGIN_LIMITS, isMfaExempt } from '@/lib/security/policy';

describe('safeNextPath — open-redirect guard (SPEC-022 §7)', () => {
    it.each(['/', '/portal', '/portal/jobs?status=open', '/client/invoices/abc#pay', '/login/reset'])('accepts same-origin path %s', (v) => {
        expect(safeNextPath(v)).toBe(v);
    });
    it.each([
        ['protocol-relative', '//evil.example/x'],
        ['backslash authority', '/\\evil.example'],
        ['backslash later', '/portal\\..\\..\\//evil.example'],
        ['tab-stripped authority', '/\t/evil.example'],
        ['newline', '/\n/evil.example'],
        ['leading space', ' /portal'],
        ['absolute https', 'https://evil.example/portal'],
        ['javascript', 'javascript:alert(1)'],
        ['relative without slash', 'portal'],
        ['encoded slash authority', '/%2F%2Fevil.example'],
        ['encoded backslash', '/%5Cevil.example'],
        ['empty', ''],
        ['non-string', 42 as unknown as string],
        ['null', null as unknown as string],
        ['overlong', `/${'a'.repeat(2100)}`]
    ])('refuses %s', (_label, v) => {
        expect(safeNextPath(v)).toBeNull();
    });
});

describe('destinationFor — role routing on entry', () => {
    it('sends each role home when next is missing, root or hostile', () => {
        expect(destinationFor('owner', null)).toBe('/portal');
        expect(destinationFor('staff', '/')).toBe('/portal');
        expect(destinationFor('client', '//evil.example')).toBe('/client');
        expect(destinationFor('officer', undefined)).toBe('/officer');
    });
    it('honours next only inside the role\u2019s own area', () => {
        expect(destinationFor('owner', '/portal/jobs?x=1')).toBe('/portal/jobs?x=1');
        expect(destinationFor('client', '/client/invoices')).toBe('/client/invoices');
        expect(destinationFor('client', '/portal/jobs')).toBe('/client');
        expect(destinationFor('officer', '/portal')).toBe('/officer');
        expect(destinationFor('owner', '/client')).toBe('/portal');
        expect(destinationFor('owner', '/portalx')).toBe('/portal');
    });
    it('never routes back into the entry screens', () => {
        expect(destinationFor('owner', '/login')).toBe('/portal');
        expect(destinationFor('client', '/login/mfa')).toBe('/client');
    });
});

describe('entryNotice — coded, never free text', () => {
    it('maps each known code to one message with a tone', () => {
        for (const params of [
            { reason: 'idle_expired' },
            { reason: 'absolute_expired' },
            { error: 'expired_link' },
            { error: 'invalid_link' },
            { error: 'link_other_device' },
            { error: 'reset_expired' },
            { unscoped: '1' },
            { notice: 'password_set' },
            { notice: 'signed_out' }
        ]) {
            const n = entryNotice(params);
            expect(n, JSON.stringify(params)).not.toBeNull();
            expect(['good', 'warn', 'bad']).toContain(n!.tone);
            expect(n!.text.length).toBeGreaterThan(10);
        }
    });
    it('ignores unknown codes and free-text msg (no content injection on a public page)', () => {
        expect(entryNotice({ reason: 'pwned' })).toBeNull();
        expect(entryNotice({ msg: 'Call 555-0100 to verify your account' } as never)).toBeNull();
        expect(entryNotice({})).toBeNull();
    });
    it('idle and absolute copy states the real policy numbers', () => {
        expect(entryNotice({ reason: 'idle_expired' })!.text).toContain('8 hours');
        expect(entryNotice({ reason: 'absolute_expired' })!.text).toContain('72 hours');
    });
});

describe('login method', () => {
    it('parses the deep link and stored values strictly', () => {
        expect(parseLoginMethod('staff')).toBe('staff');
        expect(parseLoginMethod('link')).toBe('link');
        expect(parseLoginMethod('STAFF')).toBeNull();
        expect(parseLoginMethod('owner@example.com')).toBeNull();
        expect(parseLoginMethod(undefined)).toBeNull();
        expect(LOGIN_METHOD_KEY).toBe('fps-login-method');
    });
});

describe('email link policy matches the auth server', () => {
    const toml = readFileSync(path.resolve(__dirname, '../../supabase/config.toml'), 'utf8');
    it('the lifetime the portal states equals otp_expiry in supabase/config.toml', () => {
        const section = toml.slice(toml.indexOf('[auth.email]'));
        const m = /^otp_expiry\s*=\s*(\d+)/m.exec(section);
        expect(m).not.toBeNull();
        expect(EMAIL_LINK_LIFETIME_MINUTES).toBe(Number(m![1]) / 60);
    });
    it('the resend cooldown is shorter than the per-email window and not trivially small', () => {
        expect(EMAIL_LINK_COOLDOWN_SECONDS).toBeGreaterThanOrEqual(30);
        expect(EMAIL_LINK_COOLDOWN_SECONDS * LOGIN_LIMITS.perEmail).toBeLessThanOrEqual(LOGIN_LIMITS.windowSeconds);
    });
    it('recovery screens are not MFA-exempt (the reset page enforces aal2 itself)', () => {
        expect(isMfaExempt('/login/reset')).toBe(false);
        expect(isMfaExempt('/login/forgot')).toBe(false);
    });
});
