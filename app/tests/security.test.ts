import { describe, expect, it } from 'vitest';
import { evaluateSession, evaluateMfa, isMfaExempt, SESSION } from '@/lib/security/policy';
import { buildCsp } from '@/lib/supabase/proxy';

const H = 3600 * 1000;

describe('session lifetime policy', () => {
    const now = 1_000 * H;
    it('first request after sign-in is fresh', () => {
        expect(evaluateSession({ startedAt: null, lastSeenAt: null }, now)).toBe('fresh');
    });
    it('active sessions stay ok', () => {
        expect(evaluateSession({ startedAt: now - 10 * H, lastSeenAt: now - 1 * H }, now)).toBe('ok');
    });
    it('idle beyond 8 hours expires', () => {
        expect(evaluateSession({ startedAt: now - 10 * H, lastSeenAt: now - SESSION.idleMs - 1 }, now)).toBe('idle_expired');
    });
    it('absolute beyond 72 hours expires even when active', () => {
        expect(evaluateSession({ startedAt: now - SESSION.absoluteMs - 1, lastSeenAt: now - 1000 }, now)).toBe('absolute_expired');
    });
});

describe('MFA policy', () => {
    it('clients and officers are never challenged', () => {
        expect(evaluateMfa({ role: 'client', hasVerifiedFactor: false, currentLevel: 'aal1', nextLevel: null })).toBe('ok');
        expect(evaluateMfa({ role: 'officer', hasVerifiedFactor: true, currentLevel: 'aal1', nextLevel: null })).toBe('ok');
    });
    it('staff without a factor must enroll; with a factor at aal1 must challenge; at aal2 pass', () => {
        expect(evaluateMfa({ role: 'owner', hasVerifiedFactor: false, currentLevel: 'aal1', nextLevel: null })).toBe('enroll');
        expect(evaluateMfa({ role: 'staff', hasVerifiedFactor: true, currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('challenge');
        expect(evaluateMfa({ role: 'owner', hasVerifiedFactor: true, currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('ok');
    });
    it('accepts either explicitly configured owner but does not add a third', () => {
        const first = '9c48aa91-1dbd-4047-94cf-335be4c302c4';
        const second = 'a33fb753-10a5-4ef9-94c7-03c70a8b8fb1';
        const third = '7f34a024-da8f-455b-b4b3-20a61c25c705';
        const state = { role: 'owner', userId: first, hasVerifiedFactor: false, currentLevel: 'aal1', nextLevel: null };
        expect(evaluateMfa(state, `${first}, ${second}`)).toBe('ok');
        expect(evaluateMfa({ ...state, userId: second }, `${first}, ${second}`)).toBe('ok');
        expect(evaluateMfa({ ...state, userId: third }, `${first}, ${second}`)).toBe('enroll');
        expect(evaluateMfa(state, `${first},${second},${third}`)).toBe('enroll');
    });
    it('an owner exception never bypasses an existing verified factor or missing Auth evidence', () => {
        const id = '9c48aa91-1dbd-4047-94cf-335be4c302c4';
        const state = { role: 'owner', userId: id, hasVerifiedFactor: false, currentLevel: 'aal1', nextLevel: null };
        expect(evaluateMfa(state, id)).toBe('ok');
        expect(evaluateMfa(state)).toBe('enroll');
        expect(evaluateMfa({ ...state, userId: 'a33fb753-10a5-4ef9-94c7-03c70a8b8fb1' }, id)).toBe('enroll');
        expect(evaluateMfa({ ...state, role: 'staff' }, id)).toBe('enroll');
        expect(evaluateMfa({ ...state, hasVerifiedFactor: null }, id)).toBe('enroll');
        expect(evaluateMfa({ ...state, currentLevel: null }, id)).toBe('enroll');
        expect(evaluateMfa({ ...state, hasVerifiedFactor: true }, id)).toBe('challenge');
    });
    it('exempt paths let an unenrolled or unchallenged staff user reach enrollment and the challenge', () => {
        expect(isMfaExempt('/portal/security')).toBe(true);
        expect(isMfaExempt('/login/mfa')).toBe(true);
        expect(isMfaExempt('/portal/invoices')).toBe(false);
        expect(isMfaExempt('/portal/securityx')).toBe(false);
    });
});

describe('content security policy', () => {
    it('is nonce-based with no unsafe script sources and no framing', () => {
        const csp = buildCsp('abc123');
        expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
        expect(csp).not.toMatch(/script-src[^;]*unsafe/);
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toContain("object-src 'none'");
        expect(csp).toContain("form-action 'self'");
    });
});
