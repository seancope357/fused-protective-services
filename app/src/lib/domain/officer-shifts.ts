/* ==========================================================================
   SPEC-021 — the officer's "My shifts": which shift is next, what is coming
   in the next 14 days, and what they worked recently.

   Pure. The page reads the rows through the officer's own session (RLS scopes
   them to `current_officer_id()`); this module only decides how to present
   them. `now` is always passed in, so nothing here reads the clock.
   ========================================================================== */

import { TZ } from '@/lib/format';

export type OfficerSite = {
    name: string;
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
};

/** The shape the page's one query returns. `sites` is null whenever RLS does not
    let the officer read the site — today, always (SPEC-021 open decision 1). */
export type OfficerAssignmentRow = {
    status: string;
    shifts: {
        id: string;
        starts_at: string;
        ends_at: string;
        status: string;
        notes: string | null;
        armed_level: string;
        jobs: {
            id: string;
            title: string;
            status: string;
            arrival_window: string | null;
            post_orders: string | null;
            onsite_contact_name: string | null;
            onsite_contact_phone: string | null;
            sites: OfficerSite | null;
        } | null;
    } | null;
};

export type OfficerShift = {
    id: string;
    starts_at: string;
    ends_at: string;
    notes: string | null;
    armed_level: string;
    title: string;
    arrival_window: string | null;
    post_orders: string | null;
    contact_name: string | null;
    contact_phone: string | null;
    site: OfficerSite | null;
    /** `live` is a shift the officer is expected on. The others are shown, marked, never "next". */
    state: 'live' | 'cancelled' | 'declined';
    onNow: boolean;
};

export type OfficerShiftPicture = { next: OfficerShift | null; upcoming: OfficerShift[]; past: OfficerShift[] };

export const UPCOMING_DAYS = 14;
export const PAST_DAYS = 60;
export const PAST_LIMIT = 10;
const DAY = 86_400_000;

function toShift(row: OfficerAssignmentRow, nowMs: number): OfficerShift | null {
    const s = row.shifts;
    if (!s) return null;
    const job = s.jobs;
    const cancelled = s.status === 'cancelled' || job?.status === 'cancelled';
    const state: OfficerShift['state'] = cancelled ? 'cancelled' : row.status === 'declined' ? 'declined' : 'live';
    return {
        id: s.id,
        starts_at: s.starts_at,
        ends_at: s.ends_at,
        notes: s.notes,
        armed_level: s.armed_level,
        title: job?.title ?? 'Assigned shift',
        arrival_window: job?.arrival_window ?? null,
        post_orders: job?.post_orders ?? null,
        contact_name: job?.onsite_contact_name ?? null,
        contact_phone: job?.onsite_contact_phone ?? null,
        site: job?.sites ?? null,
        state,
        onNow: state === 'live' && Date.parse(s.starts_at) <= nowMs && Date.parse(s.ends_at) > nowMs
    };
}

/**
 * Next = the soonest live shift that has not ended (a shift under way counts).
 * Upcoming = every other shift starting within 14 days, in start order —
 * cancelled and declined ones included, so an officer is told rather than left
 * to turn up. Past = ended shifts, newest first, capped.
 */
export function splitOfficerShifts(rows: OfficerAssignmentRow[], nowIso: string): OfficerShiftPicture {
    const nowMs = Date.parse(nowIso);
    const horizon = nowMs + UPCOMING_DAYS * DAY;
    const shifts = rows.map((r) => toShift(r, nowMs)).filter((s): s is OfficerShift => s !== null);

    const ahead = shifts
        .filter((s) => Date.parse(s.ends_at) > nowMs && Date.parse(s.starts_at) <= horizon)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const next = ahead.find((s) => s.state === 'live') ?? null;
    const upcoming = ahead.filter((s) => s !== next);
    const past = shifts
        .filter((s) => Date.parse(s.ends_at) <= nowMs)
        .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
        .slice(0, PAST_LIMIT);
    return { next, upcoming, past };
}

/* ---- Display ---- */

/* ICU puts a narrow no-break space before AM/PM; normalise so text compares. */
const clean = (s: string) => s.replace(/\u202f/g, ' ');
const dayOf = (iso: string) => clean(new Date(iso).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }));
const timeOf = (iso: string) => clean(new Date(iso).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }));

/** "Fri, Nov 27" · "9:00 PM – 3:00 AM", always in the business's timezone. */
export function shiftWhen(startsIso: string, endsIso: string): { day: string; time: string; overnight: boolean } {
    return { day: dayOf(startsIso), time: `${timeOf(startsIso)} – ${timeOf(endsIso)}`, overnight: dayOf(startsIso) !== dayOf(endsIso) };
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** How long until a shift, in the words a guard checks on a phone. */
export function startsIn(startsIso: string, endsIso: string, nowIso: string): string {
    const now = Date.parse(nowIso);
    if (Date.parse(endsIso) <= now) return 'Ended';
    const ms = Date.parse(startsIso) - now;
    if (ms <= 0) return 'On shift now';
    const minutes = Math.round(ms / 60_000);
    if (minutes < 60) return `Starts in ${plural(minutes, 'minute')}`;
    const hours = Math.floor(ms / 3_600_000);
    if (hours < 24) return `Starts in ${plural(hours, 'hour')}`;
    return `Starts in ${plural(Math.floor(hours / 24), 'day')}`;
}

/** One line, or null when there is nothing to navigate to. */
export function siteAddress(site: OfficerSite | null): string | null {
    if (!site) return null;
    const cityLine = [site.city, [site.state, site.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const parts = [site.address_line1, site.address_line2, cityLine].filter((p): p is string => Boolean(p && p.trim()));
    return parts.length ? parts.join(', ') : null;
}

/** A maps search that opens the native maps app on iOS and Android. */
export const mapsHref = (address: string): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

export const telHref = (phone: string): string => `tel:${phone.replace(/[^\d+]/g, '')}`;
