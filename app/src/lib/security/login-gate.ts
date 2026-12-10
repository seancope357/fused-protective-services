import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { LOGIN_LIMITS, EMAIL_LINK_COOLDOWN_SECONDS } from './policy';

/* Reuses the intake gate function in Postgres so the window is shared across
   every function instance. Two counters: per address and per email. The
   dedupe hash is unique per attempt so the duplicate branch never triggers. */

const salt = () => process.env.INTAKE_HASH_SALT || 'fused-intake';
const hash = (kind: string, value: string) => createHash('sha256').update(`${salt()}|${kind}|${value.toLowerCase()}`).digest('hex');

const memory = new Map<string, number[]>();

type Verdict = { allowed: boolean; retryAfter: number | null };

function memoryAllow(key: string, limit: number, windowSeconds: number, now = Date.now()): Verdict {
    const start = now - windowSeconds * 1000;
    const hits = (memory.get(key) ?? []).filter((t) => t > start);
    if (hits.length >= limit) return { allowed: false, retryAfter: Math.max(1, Math.ceil((hits[0] + windowSeconds * 1000 - now) / 1000)) };
    hits.push(now);
    memory.set(key, hits);
    return { allowed: true, retryAfter: null };
}

async function allow(key: string, limit: number, windowSeconds: number = LOGIN_LIMITS.windowSeconds): Promise<Verdict> {
    try {
        const { data, error } = await supabaseAdmin().rpc('intake_gate', {
            p_ip_hash: key,
            p_dedupe_hash: randomUUID(),
            p_ref_code: 'login',
            p_limit: limit,
            p_window_seconds: windowSeconds,
            p_dedupe_seconds: 1
        });
        if (!error && data && typeof data === 'object') {
            const d = data as { allowed: boolean; retry_after: number | null };
            return { allowed: Boolean(d.allowed), retryAfter: typeof d.retry_after === 'number' ? d.retry_after : null };
        }
    } catch (err) {
        console.error('[login-gate] rpc failed, using in-process window:', err);
    }
    return memoryAllow(key, limit, windowSeconds);
}

/** True when this attempt may proceed. Both counters must allow it. */
export async function loginAllowed(ip: string, email: string): Promise<boolean> {
    const [ipOk, emailOk] = await Promise.all([
        allow(hash('login-ip', ip), LOGIN_LIMITS.perIp),
        allow(hash('login-email', email), LOGIN_LIMITS.perEmail)
    ]);
    return ipOk.allowed && emailOk.allowed;
}

/** Separate counters so confirming an invite does not lock the owner out of sign-in. */
export async function inviteConfirmationAllowed(ip: string, ownerId: string): Promise<boolean> {
    const [ipOk, ownerOk] = await Promise.all([
        allow(hash('invite-confirm-ip', ip), LOGIN_LIMITS.perIp),
        allow(hash('invite-confirm-owner', ownerId), LOGIN_LIMITS.perEmail)
    ]);
    return ipOk.allowed && ownerOk.allowed;
}

/**
 * One emailed link per address per EMAIL_LINK_COOLDOWN_SECONDS (SPEC-022).
 * Callers check it for every well-formed address BEFORE looking the account
 * up, so a refusal says nothing about whether the account exists. Returns the
 * seconds left when refused, which the form shows as its countdown.
 */
export async function linkCooldown(kind: 'link' | 'reset' | 'invite', email: string): Promise<{ allowed: boolean; retryAfter: number }> {
    const v = await allow(hash(`${kind}-cooldown`, email), 1, EMAIL_LINK_COOLDOWN_SECONDS);
    return { allowed: v.allowed, retryAfter: v.allowed ? EMAIL_LINK_COOLDOWN_SECONDS : (v.retryAfter ?? EMAIL_LINK_COOLDOWN_SECONDS) };
}
