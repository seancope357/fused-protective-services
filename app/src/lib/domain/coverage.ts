/* ==========================================================================
   SPEC-014 — coverage derivation and the assignment conflict rule.

   Coverage is computed, never stored. A denormalised `assigned_count` would
   drift the moment an assignment is deleted, and a coverage number that lies
   is worse than none: the whole point is that Cameron can trust "2/2" to mean
   the post is covered tonight.

   Everything here is pure so it can be tested without a database or a clock.
   The query that feeds it lives in the page; the rules live here.
   ========================================================================== */

/** The shift fields coverage needs. A subset of `Shift`, so tests need no full row. */
export type CoverableShift = {
    id: string;
    starts_at: string;
    ends_at: string;
    officers_required: number;
    status: string;
};

export type CoverableShiftWithJob = CoverableShift & {
    jobs: { id: string; title: string; job_number: string; status: string } | null;
};

/** Only the link matters for counting; who it is matters on the screen. */
export type AssignmentRef = { shift_id: string };

export type ShiftCoverage = {
    shift_id: string;
    starts_at: string;
    ends_at: string;
    officers_required: number;
    assigned: number;
    /** How many more officers this shift needs. Never negative. */
    short_by: number;
    covered: boolean;
};

export type ShortStaffedJob = {
    id: string;
    title: string;
    job_number: string;
    status: string;
    /** Start of the job's first short shift — what Cameron sorts by and acts on. */
    next_start: string;
    short_shifts: number;
    short_by: number;
};

export type TimeSpan = { starts_at: string; ends_at: string };

/* A cancelled shift needs nobody, so it is not "short" — it is not coverage at
   all. Mirrors the ACTIVE set in domain/upcoming.ts. */
const ACTIVE_JOB = new Set(['scheduled', 'in_progress']);
const isLive = (shift: CoverableShift) => shift.status !== 'cancelled';

const countByShift = (assignments: AssignmentRef[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const a of assignments) counts.set(a.shift_id, (counts.get(a.shift_id) ?? 0) + 1);
    return counts;
};

/** One coverage row per live shift, in the order given. */
export function coverageForShifts(shifts: CoverableShift[], assignments: AssignmentRef[]): ShiftCoverage[] {
    const counts = countByShift(assignments);
    return shifts.filter(isLive).map((shift) => {
        const assigned = counts.get(shift.id) ?? 0;
        /* Clamped: over-assignment is legitimate (a supervisor doubling up) and
           must not subtract from the job's total shortfall. */
        const short_by = Math.max(0, shift.officers_required - assigned);
        return {
            shift_id: shift.id,
            starts_at: shift.starts_at,
            ends_at: shift.ends_at,
            officers_required: shift.officers_required,
            assigned,
            short_by,
            covered: short_by === 0
        };
    });
}

/**
 * Jobs with at least one short shift, earliest first. This is the Today card:
 * the question is "which details are not covered", not "list every shift".
 */
export function shortStaffedJobs(shifts: CoverableShiftWithJob[], assignments: AssignmentRef[]): ShortStaffedJob[] {
    const counts = countByShift(assignments);
    const byJob = new Map<string, ShortStaffedJob>();

    for (const shift of shifts) {
        const job = shift.jobs;
        if (!job || !ACTIVE_JOB.has(job.status) || !isLive(shift)) continue;

        const short_by = Math.max(0, shift.officers_required - (counts.get(shift.id) ?? 0));
        /* Only short shifts count toward the card, and the job is dated by its
           first SHORT shift: an earlier covered night is not the gap. Callers
           need not order the shifts. */
        if (short_by === 0) continue;
        const entry = byJob.get(job.id);
        if (!entry) {
            byJob.set(job.id, { id: job.id, title: job.title, job_number: job.job_number, status: job.status, next_start: shift.starts_at, short_shifts: 1, short_by });
            continue;
        }
        entry.short_shifts += 1;
        entry.short_by += short_by;
        if (shift.starts_at < entry.next_start) entry.next_start = shift.starts_at;
    }

    return [...byJob.values()]
        .filter((j) => j.short_shifts > 0)
        .sort((a, b) => a.next_start.localeCompare(b.next_start));
}

/**
 * Half-open overlap. Back-to-back shifts (one ends exactly as the next starts)
 * are a handover, not a clash — normal on a standing detail — so the
 * comparison must be strict at the boundary.
 */
export function shiftsOverlap(a: TimeSpan, b: TimeSpan): boolean {
    return a.starts_at < b.ends_at && b.starts_at < a.ends_at;
}

/**
 * The officer's first shift clashing with `target`, or null.
 *
 * A held assignment for `target` itself is skipped: being already on this very
 * shift is the duplicate rule's business (Acceptance 6, first half), and the
 * overlap check must never trip on itself or it could never report the real
 * reason.
 *
 * ISO-8601 UTC strings compare correctly as strings, which also keeps this
 * free of timezone handling.
 */
export function conflictingShift<T extends TimeSpan & { shift_id: string }>(
    target: { id: string } & TimeSpan,
    held: T[]
): T | null {
    for (const h of held) {
        if (h.shift_id === target.id) continue;
        if (shiftsOverlap(target, h)) return h;
    }
    return null;
}

/* ---- Per-job coverage, for the jobs list ---- */

export type JobCoverage = {
    /** Live shifts that have not ended yet — the ones staffing can still change. */
    shifts: number;
    required: number;
    assigned: number;
    /** Sum of per-shift shortfalls, so over-assigning one shift never hides another. */
    short_by: number;
    short_shifts: number;
};

/**
 * Coverage per job across its shifts that have not ended. A standing detail
 * carries weeks of past nights; an empty assignment list on a shift that has
 * already ended is history, not a gap anyone can fill, so it is not counted.
 * `nowIso` is passed in so this stays clock-free.
 */
export function coverageByJob(
    shifts: (CoverableShift & { job_id: string })[],
    assignments: AssignmentRef[],
    nowIso: string
): Map<string, JobCoverage> {
    const counts = countByShift(assignments);
    const byJob = new Map<string, JobCoverage>();
    for (const shift of shifts) {
        if (!isLive(shift) || shift.ends_at <= nowIso) continue;
        const assigned = counts.get(shift.id) ?? 0;
        const short = Math.max(0, shift.officers_required - assigned);
        const entry = byJob.get(shift.job_id) ?? { shifts: 0, required: 0, assigned: 0, short_by: 0, short_shifts: 0 };
        entry.shifts += 1;
        entry.required += shift.officers_required;
        entry.assigned += assigned;
        entry.short_by += short;
        if (short > 0) entry.short_shifts += 1;
        byJob.set(shift.job_id, entry);
    }
    return byJob;
}

/**
 * The words a coverage figure is shown with. Short-staffed is carried in the
 * text ("Short 2"), not only in a colour, so it survives a screen reader and a
 * sunlit phone (WCAG 1.4.1).
 */
export function coverageLabel({ assigned, officers_required }: { assigned: number; officers_required: number }): { text: string; short: boolean; detail: string } {
    const short = Math.max(0, officers_required - assigned);
    return { text: `${assigned} / ${officers_required}`, short: short > 0, detail: short > 0 ? `Short ${short}` : 'Covered' };
}

/**
 * Operator wording for a failed assignment insert. The UNIQUE (shift_id,
 * officer_id) constraint is the duplicate rule (Acceptance 6); anything else is
 * reported in plain words and never as the Postgres message.
 */
export function assignFailureMessage(error: { code?: string | null; message?: string | null }, officerName: string): string {
    const duplicate = error.code === '23505' || /duplicate key/i.test(error.message ?? '');
    return duplicate
        ? `${officerName} is already assigned to this shift.`
        : `Could not assign ${officerName}. Nothing was changed. Reload the page and try again.`;
}
