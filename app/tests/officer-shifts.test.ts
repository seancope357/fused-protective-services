/* ==========================================================================
   SPEC-021 — the officer's "My shifts" split and display helpers.

   Pure: no database, no clock. `now` is always passed in.
   ========================================================================== */

import { describe, expect, it } from 'vitest';
import {
    splitOfficerShifts, shiftWhen, startsIn, siteAddress, mapsHref, telHref,
    type OfficerAssignmentRow
} from '@/lib/domain/officer-shifts';

const NOW = '2026-11-26T18:00:00Z'; // Thu Nov 26, 12:00 PM in Chicago (CST, UTC-6)
const H = 3600_000;
const iso = (offsetHours: number) => new Date(Date.parse(NOW) + offsetHours * H).toISOString();

let n = 0;
const row = (startH: number, lenH = 6, over: { shift?: Partial<OfficerAssignmentRow['shifts']>; job?: Partial<NonNullable<OfficerAssignmentRow['shifts']>['jobs']>; status?: string } = {}): OfficerAssignmentRow => {
    n += 1;
    return {
        status: over.status ?? 'assigned',
        shifts: {
            id: `s${n}`,
            starts_at: iso(startH),
            ends_at: iso(startH + lenH),
            status: 'scheduled',
            notes: null,
            armed_level: 'level-3',
            ...over.shift,
            jobs: {
                id: `j${n}`,
                title: `Job ${n}`,
                status: 'scheduled',
                arrival_window: null,
                post_orders: null,
                onsite_contact_name: null,
                onsite_contact_phone: null,
                sites: null,
                ...over.job
            }
        }
    };
};

describe('splitOfficerShifts', () => {
    it('puts the soonest live shift first, the rest of 14 days next, history newest first', () => {
        const later = row(48);
        const soon = row(6);
        const past1 = row(-48);
        const past2 = row(-100);
        const beyond = row(24 * 15); // outside the 14-day window
        const out = splitOfficerShifts([later, past2, beyond, soon, past1], NOW);
        expect(out.next?.id).toBe(soon.shifts!.id);
        expect(out.upcoming.map((s) => s.id)).toEqual([later.shifts!.id]);
        expect(out.past.map((s) => s.id)).toEqual([past1.shifts!.id, past2.shifts!.id]);
    });

    it('treats a shift under way as the next shift', () => {
        const now = row(-2, 6);
        const out = splitOfficerShifts([row(10), now], NOW);
        expect(out.next?.id).toBe(now.shifts!.id);
        expect(out.next?.onNow).toBe(true);
    });

    it('never makes a cancelled shift, cancelled job or declined assignment the next shift', () => {
        const cancelledShift = row(2, 4, { shift: { status: 'cancelled' } });
        const cancelledJob = row(3, 4, { job: { status: 'cancelled' } });
        const declined = row(4, 4, { status: 'declined' });
        const real = row(30);
        const out = splitOfficerShifts([cancelledShift, cancelledJob, declined, real], NOW);
        expect(out.next?.id).toBe(real.shifts!.id);
        // ...but the officer still sees them, marked, in the upcoming list.
        expect(out.upcoming.map((s) => [s.id, s.state])).toEqual([
            [cancelledShift.shifts!.id, 'cancelled'],
            [cancelledJob.shifts!.id, 'cancelled'],
            [declined.shifts!.id, 'declined']
        ]);
    });

    it('caps history at 10 and returns an empty picture for no rows', () => {
        const many = Array.from({ length: 14 }, (_, i) => row(-24 * (i + 1)));
        expect(splitOfficerShifts(many, NOW).past).toHaveLength(10);
        expect(splitOfficerShifts([], NOW)).toEqual({ next: null, upcoming: [], past: [] });
    });

    it('skips a row whose shift RLS did not return', () => {
        expect(splitOfficerShifts([{ status: 'assigned', shifts: null }], NOW)).toEqual({ next: null, upcoming: [], past: [] });
    });
});

describe('shiftWhen — America/Chicago, whatever the phone says', () => {
    it('formats an overnight shift with its day and both times', () => {
        // Fri Nov 27 9:00 PM CST → Sat 3:00 AM CST
        expect(shiftWhen('2026-11-28T03:00:00Z', '2026-11-28T09:00:00Z')).toEqual({
            day: 'Fri, Nov 27',
            time: '9:00 PM – 3:00 AM',
            overnight: true
        });
    });

    it('uses daylight time across the DST boundary', () => {
        // Sun Mar 8 2026 is DST start; 7:00 PM CDT = 00:00Z next day
        expect(shiftWhen('2026-03-09T00:00:00Z', '2026-03-09T04:00:00Z')).toEqual({ day: 'Sun, Mar 8', time: '7:00 PM – 11:00 PM', overnight: false });
    });
});

describe('startsIn', () => {
    it('words the gap to a shift', () => {
        expect(startsIn(iso(-1), iso(3), NOW)).toBe('On shift now');
        expect(startsIn(iso(0.5), iso(6), NOW)).toBe('Starts in 30 minutes');
        expect(startsIn(iso(1), iso(6), NOW)).toBe('Starts in 1 hour');
        expect(startsIn(iso(5.5), iso(9), NOW)).toBe('Starts in 5 hours');
        expect(startsIn(iso(30), iso(36), NOW)).toBe('Starts in 1 day');
        expect(startsIn(iso(24 * 3 + 2), iso(24 * 3 + 8), NOW)).toBe('Starts in 3 days');
        expect(startsIn(iso(-10), iso(-4), NOW)).toBe('Ended');
    });
});

describe('site address and links', () => {
    it('joins only the parts that exist, and is null with no site', () => {
        expect(siteAddress({ name: 'Rooftop', address_line1: '1100 E 6th St', address_line2: null, city: 'Austin', state: 'TX', postal_code: '78702' }))
            .toBe('1100 E 6th St, Austin, TX 78702');
        expect(siteAddress({ name: 'Ranch', address_line1: null, address_line2: null, city: 'Dripping Springs', state: 'TX', postal_code: null })).toBe('Dripping Springs, TX');
        expect(siteAddress({ name: 'Nowhere', address_line1: null, address_line2: null, city: null, state: null, postal_code: null })).toBeNull();
        expect(siteAddress(null)).toBeNull();
    });

    it('builds an encoded maps search link', () => {
        expect(mapsHref('1100 E 6th St, Austin, TX 78702')).toBe('https://www.google.com/maps/search/?api=1&query=1100%20E%206th%20St%2C%20Austin%2C%20TX%2078702');
    });

    it('sanitises a tel: link', () => {
        expect(telHref('(512) 555-0143')).toBe('tel:5125550143');
        expect(telHref('+1 512 555 0143')).toBe('tel:+15125550143');
    });
});
