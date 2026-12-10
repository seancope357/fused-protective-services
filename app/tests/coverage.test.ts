/* ==========================================================================
   SPEC-014 — coverage derivation and the assignment conflict rule.

   Pure functions, tested without a database or a clock. Coverage is computed,
   never stored: a denormalised assigned_count would drift the moment an
   assignment is deleted.
   ========================================================================== */

import { describe, expect, it } from 'vitest';
import {
    coverageForShifts, shortStaffedJobs, shiftsOverlap, conflictingShift,
    coverageByJob, assignFailureMessage, coverageLabel,
    type CoverableShift, type CoverableShiftWithJob
} from '@/lib/domain/coverage';

const shift = (over: Partial<CoverableShift> = {}): CoverableShift => ({
    id: 's1',
    starts_at: '2026-10-10T22:00:00Z',
    ends_at: '2026-10-11T04:00:00Z',
    officers_required: 2,
    status: 'scheduled',
    ...over
});

const withJob = (over: Partial<CoverableShiftWithJob> = {}): CoverableShiftWithJob => ({
    ...shift(),
    jobs: { id: 'j1', title: 'Door detail', job_number: 'J-1', status: 'scheduled' },
    ...over
});

describe('coverage per shift', () => {
    it('counts only the assignments belonging to each shift', () => {
        const rows = coverageForShifts(
            [shift({ id: 's1' }), shift({ id: 's2', officers_required: 1 })],
            [{ shift_id: 's1' }, { shift_id: 's1' }, { shift_id: 's2' }, { shift_id: 'other' }]
        );
        expect(rows.map((r) => [r.shift_id, r.assigned, r.covered])).toEqual([
            ['s1', 2, true],
            ['s2', 1, true]
        ]);
    });

    it('reports how many more officers a short shift needs', () => {
        const [r] = coverageForShifts([shift({ officers_required: 3 })], [{ shift_id: 's1' }]);
        expect(r.assigned).toBe(1);
        expect(r.short_by).toBe(2);
        expect(r.covered).toBe(false);
    });

    it('treats nobody assigned as short by the full requirement', () => {
        const [r] = coverageForShifts([shift({ officers_required: 2 })], []);
        expect(r).toMatchObject({ assigned: 0, short_by: 2, covered: false });
    });

    /* Over-assignment is a real situation (a supervisor doubling up). It must
       read as covered, and short_by must never go negative — a negative would
       subtract from the job total and hide a genuine shortfall elsewhere. */
    it('never reports a negative shortfall when over-assigned', () => {
        const [r] = coverageForShifts(
            [shift({ officers_required: 1 })],
            [{ shift_id: 's1' }, { shift_id: 's1' }, { shift_id: 's1' }]
        );
        expect(r.assigned).toBe(3);
        expect(r.short_by).toBe(0);
        expect(r.covered).toBe(true);
    });

    it('excludes a cancelled shift entirely — it needs no one', () => {
        expect(coverageForShifts([shift({ status: 'cancelled' })], [])).toEqual([]);
    });
});

describe('short-staffed jobs for Today', () => {
    it('surfaces a job when any one of its shifts is short', () => {
        const out = shortStaffedJobs(
            [
                withJob({ id: 's1', starts_at: '2026-10-10T22:00:00Z' }),
                withJob({ id: 's2', starts_at: '2026-10-12T22:00:00Z', officers_required: 2 })
            ],
            [{ shift_id: 's1' }, { shift_id: 's1' }]   // s1 covered, s2 has nobody
        );
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ id: 'j1', short_shifts: 1, short_by: 2 });
    });

    it('reports the earliest shift start as the job\'s next_start', () => {
        const out = shortStaffedJobs(
            [
                withJob({ id: 's2', starts_at: '2026-10-12T22:00:00Z' }),
                withJob({ id: 's1', starts_at: '2026-10-10T22:00:00Z' })
            ],
            []
        );
        expect(out[0].next_start).toBe('2026-10-10T22:00:00Z');
        expect(out[0].short_shifts).toBe(2);
        expect(out[0].short_by).toBe(4);
    });

    /* The card's time column is where Cameron looks first, so it must point at
       the first shift that is actually short, not an earlier covered one. */
    it('dates the job by its first SHORT shift, not an earlier covered one', () => {
        const out = shortStaffedJobs(
            [
                withJob({ id: 's1', starts_at: '2026-10-10T22:00:00Z' }),
                withJob({ id: 's2', starts_at: '2026-10-11T22:00:00Z' })
            ],
            [{ shift_id: 's1' }, { shift_id: 's1' }]
        );
        expect(out[0].next_start).toBe('2026-10-11T22:00:00Z');
    });

    it('says nothing when every shift is covered', () => {
        expect(shortStaffedJobs([withJob()], [{ shift_id: 's1' }, { shift_id: 's1' }])).toEqual([]);
    });

    it('ignores cancelled shifts and shifts with no job', () => {
        expect(shortStaffedJobs([withJob({ status: 'cancelled' })], [])).toEqual([]);
        expect(shortStaffedJobs([withJob({ jobs: null })], [])).toEqual([]);
    });

    it('ignores jobs that are not active', () => {
        const done = withJob({ jobs: { id: 'j9', title: 'Old', job_number: 'J-9', status: 'completed' } });
        expect(shortStaffedJobs([done], [])).toEqual([]);
    });
});

describe('the overlap rule (Acceptance 6)', () => {
    const a = { starts_at: '2026-10-10T22:00:00Z', ends_at: '2026-10-11T04:00:00Z' };

    it('is true for identical, partial and contained overlaps', () => {
        expect(shiftsOverlap(a, a)).toBe(true);
        expect(shiftsOverlap(a, { starts_at: '2026-10-11T02:00:00Z', ends_at: '2026-10-11T06:00:00Z' })).toBe(true);
        expect(shiftsOverlap(a, { starts_at: '2026-10-10T23:00:00Z', ends_at: '2026-10-11T01:00:00Z' })).toBe(true);
    });

    /* Back-to-back is NOT a conflict: a shift ending at 04:00 and another
       starting at 04:00 is a handover, which is normal on a standing detail.
       Half-open comparison is what makes that work. */
    it('is false for back-to-back and disjoint shifts', () => {
        expect(shiftsOverlap(a, { starts_at: '2026-10-11T04:00:00Z', ends_at: '2026-10-11T08:00:00Z' })).toBe(false);
        expect(shiftsOverlap(a, { starts_at: '2026-10-10T18:00:00Z', ends_at: '2026-10-10T22:00:00Z' })).toBe(false);
        expect(shiftsOverlap(a, { starts_at: '2026-10-20T22:00:00Z', ends_at: '2026-10-21T04:00:00Z' })).toBe(false);
    });

    it('finds the officer\'s clashing shift, and ignores the shift being assigned', () => {
        const target = { id: 's-new', starts_at: '2026-10-10T23:00:00Z', ends_at: '2026-10-11T02:00:00Z' };
        const held = [
            { shift_id: 's-new', starts_at: target.starts_at, ends_at: target.ends_at },
            { shift_id: 's-far', starts_at: '2026-11-01T22:00:00Z', ends_at: '2026-11-02T04:00:00Z' }
        ];
        /* Already on this very shift -> that is the duplicate rule's job, not
           the overlap rule's; the overlap check must not trip on itself. */
        expect(conflictingShift(target, held)).toBeNull();

        const clash = [{ shift_id: 's-other', starts_at: '2026-10-11T01:00:00Z', ends_at: '2026-10-11T05:00:00Z' }];
        expect(conflictingShift(target, clash)?.shift_id).toBe('s-other');
    });
});

describe('coverage per job, for the jobs list', () => {
    const NOW = '2026-10-10T12:00:00Z';
    const js = (over: Partial<CoverableShift & { job_id: string }> = {}) => ({ ...shift(), job_id: 'j1', ...over });

    it('sums required and assigned across a job\'s upcoming live shifts', () => {
        const map = coverageByJob(
            [js({ id: 's1' }), js({ id: 's2', officers_required: 3 }), js({ id: 's3', job_id: 'j2', officers_required: 1 })],
            [{ shift_id: 's1' }, { shift_id: 's1' }, { shift_id: 's2' }, { shift_id: 's3' }],
            NOW
        );
        expect(map.get('j1')).toEqual({ shifts: 2, required: 5, assigned: 3, short_by: 2, short_shifts: 1 });
        expect(map.get('j2')).toEqual({ shifts: 1, required: 1, assigned: 1, short_by: 0, short_shifts: 0 });
    });

    /* A standing detail's past nights were worked (or not) already; an empty
       assignment list on a shift that has ended is history, not a gap to fill. */
    it('ignores shifts that have already ended, and cancelled ones', () => {
        const map = coverageByJob(
            [
                js({ id: 'past', starts_at: '2026-10-01T22:00:00Z', ends_at: '2026-10-02T04:00:00Z' }),
                js({ id: 'gone', status: 'cancelled' }),
                js({ id: 'now', starts_at: '2026-10-10T10:00:00Z', ends_at: '2026-10-10T14:00:00Z', officers_required: 1 })
            ],
            [{ shift_id: 'now' }],
            NOW
        );
        expect(map.get('j1')).toEqual({ shifts: 1, required: 1, assigned: 1, short_by: 0, short_shifts: 0 });
    });

    it('has no entry for a job with nothing upcoming', () => {
        expect(coverageByJob([js({ status: 'cancelled' })], [], NOW).has('j1')).toBe(false);
    });

    it('does not let an over-assigned shift hide a short one', () => {
        const map = coverageByJob(
            [js({ id: 'a', officers_required: 1 }), js({ id: 'b', officers_required: 2 })],
            [{ shift_id: 'a' }, { shift_id: 'a' }, { shift_id: 'a' }],
            NOW
        );
        expect(map.get('j1')).toMatchObject({ assigned: 3, required: 3, short_by: 2, short_shifts: 1 });
    });
});

describe('coverage wording', () => {
    it('reads as assigned / required with the gap spelled out, never colour alone', () => {
        expect(coverageLabel({ assigned: 1, officers_required: 3 })).toEqual({ text: '1 / 3', short: true, detail: 'Short 2' });
        expect(coverageLabel({ assigned: 2, officers_required: 2 })).toEqual({ text: '2 / 2', short: false, detail: 'Covered' });
        expect(coverageLabel({ assigned: 3, officers_required: 2 })).toEqual({ text: '3 / 2', short: false, detail: 'Covered' });
    });
});

describe('assignment failures in operator wording (Acceptance 6)', () => {
    it('turns the unique-violation into a sentence about the officer', () => {
        expect(assignFailureMessage({ code: '23505', message: 'duplicate key value violates unique constraint "shift_assignments_shift_id_officer_id_key"' }, 'Marcus Reyes'))
            .toBe('Marcus Reyes is already assigned to this shift.');
        expect(assignFailureMessage({ message: 'duplicate key value violates unique constraint' }, 'Marcus Reyes'))
            .toBe('Marcus Reyes is already assigned to this shift.');
    });

    it('never leaks a database message for anything else', () => {
        const msg = assignFailureMessage({ code: '42501', message: 'new row violates row-level security policy for table "shift_assignments"' }, 'Marcus Reyes');
        expect(msg).not.toMatch(/row-level|policy|violates|shift_assignments/);
        expect(msg).toBe('Could not assign Marcus Reyes. Nothing was changed. Reload the page and try again.');
    });
});
