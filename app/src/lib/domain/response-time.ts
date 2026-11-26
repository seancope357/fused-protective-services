/* ==========================================================================
   RESPONSE TIME (SPEC-019) — pure
   How fast leads get a first response, against the window the site promised
   each one. No database and no clock: the caller passes the rows (already
   scoped to source_env = 'production') and `now`.

   A lead with no first_response_at is unanswered. Once its promise has
   elapsed it is a broken promise and counts as a miss; until then it could
   still be kept, so it is reported as waiting and counted neither way.
   ========================================================================== */

import { responseWindowFor, type ResponseWindow } from '@/lib/shared';
import type { Lead } from '@/lib/db/types';

/** Trailing window Today reports over, in days. Inclusive at the edge. */
export const RESPONSE_WINDOW_DAYS = 30;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export type LeadTiming = Pick<Lead, 'created_at' | 'first_response_at' | 'priority'>;

export type ResponseSummary = {
    /** Leads created inside the trailing window. */
    total: number;
    answered: number;
    unanswered: number;
    /** Unanswered, and the promise has already elapsed: a miss. */
    unansweredPastPromise: number;
    /** Unanswered, still inside the promise: not decided yet. */
    waiting: number;
    /** Answered within the window that lead was promised. */
    withinPromise: number;
    /** Leads whose outcome is known: answered, or unanswered past the promise. */
    decided: number;
    medianMs: number | null;
    worstMs: number | null;
    /** How long the longest-waiting unanswered lead has waited. */
    oldestUnansweredMs: number | null;
};

const median = (sorted: number[]): number | null => {
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

export function summariseResponseTimes(
    leads: LeadTiming[],
    now: Date,
    { days = RESPONSE_WINDOW_DAYS, windowFor = responseWindowFor }: { days?: number; windowFor?: (priority: string) => ResponseWindow } = {}
): ResponseSummary {
    const nowMs = now.getTime();
    const since = nowMs - days * DAY;
    const times: number[] = [];
    let total = 0, withinPromise = 0, unansweredPastPromise = 0, waiting = 0;
    let oldestUnansweredMs: number | null = null;

    for (const lead of leads) {
        const created = new Date(lead.created_at).getTime();
        if (!Number.isFinite(created) || created < since || created > nowMs) continue;
        total += 1;
        const promiseMs = windowFor(lead.priority).minutes * MIN;
        if (lead.first_response_at) {
            const took = Math.max(0, new Date(lead.first_response_at).getTime() - created);
            times.push(took);
            if (took <= promiseMs) withinPromise += 1;
        } else {
            const waited = nowMs - created;
            oldestUnansweredMs = Math.max(oldestUnansweredMs ?? 0, waited);
            if (waited >= promiseMs) unansweredPastPromise += 1;
            else waiting += 1;
        }
    }

    times.sort((a, b) => a - b);
    return {
        total,
        answered: times.length,
        unanswered: unansweredPastPromise + waiting,
        unansweredPastPromise,
        waiting,
        withinPromise,
        decided: times.length + unansweredPastPromise,
        medianMs: median(times),
        worstMs: times.length ? times[times.length - 1] : null,
        oldestUnansweredMs
    };
}

/** "under 1 min", "42 min", "3 h 10 min", "2 days 5 h": rounded down, owner wording. */
export function formatDuration(ms: number): string {
    const minutes = Math.floor(Math.max(0, ms) / MIN);
    if (minutes < 1) return 'under 1 min';
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        const rest = minutes % 60;
        return rest ? `${hours} h ${rest} min` : `${hours} h`;
    }
    const d = Math.floor(hours / 24);
    const h = hours % 24;
    return `${d} ${d === 1 ? 'day' : 'days'}${h ? ` ${h} h` : ''}`;
}
