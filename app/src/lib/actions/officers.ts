'use server';

/* ==========================================================================
   SPEC-014 — the officer roster and shift assignment.

   Before this file the `officers` table had no write path at all: a
   security-staffing portal in which you could not add a guard. Coverage is
   derived in `@/lib/domain/coverage`; this module is the write side.

   Both tables are audited by database trigger
   (20261007010000_audit_officers_assignments.sql), so nothing here writes an
   audit row by hand.
   ========================================================================== */

import { z } from 'zod';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { conflictingShift, assignFailureMessage } from '@/lib/domain/coverage';
import { report } from '@/lib/observability';
import { fmtDateTime, fmtDateOnly, todayYmd, TZ } from '@/lib/format';
import { done, str, optStr, bool } from './util';

/* The database constrains dps_license_level to level-2 | level-3 | level-4.
   `mixed` is a detail composition, not a licence an officer can hold. */
const LICENCE_LEVELS = ['level-2', 'level-3', 'level-4'] as const;

const officerSchema = z.object({
    full_name: z.string().min(1).max(200),
    email: z.email().nullable(),
    phone: z.string().max(40).nullable(),
    dps_license_level: z.enum(LICENCE_LEVELS).nullable(),
    dps_license_number: z.string().max(60).nullable(),
    /* A DATE column. Keep it a y-m-d string end to end so no timezone can
       move an expiry across a day boundary. */
    dps_license_expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    active: z.boolean()
});

function readOfficer(fd: FormData) {
    const level = optStr(fd, 'dps_license_level', 20);
    return officerSchema.safeParse({
        full_name: str(fd, 'full_name', 200),
        email: optStr(fd, 'email', 254)?.toLowerCase() ?? null,
        phone: optStr(fd, 'phone', 40),
        dps_license_level: level && (LICENCE_LEVELS as readonly string[]).includes(level) ? level : null,
        dps_license_number: optStr(fd, 'dps_license_number', 60),
        dps_license_expires_on: optStr(fd, 'dps_license_expires_on', 10),
        active: bool(fd, 'active')
    });
}

const BAD_FORM = 'Check the form: a name is required, and the email and licence expiry must be valid.';

/* A failed write is reported to ops with its real cause (SPEC-003) and shown
   to the operator as a sentence: a Postgres message is not something Cameron
   can act on from a phone. Only the code and table go to the report, never the
   officer's details. */
async function failed(source: string, error: { code?: string; message?: string } | null): Promise<void> {
    await report(new Error(error?.message ?? 'no row returned'), { severity: 'warn', source: `action/${source}`, context: { code: error?.code ?? null } });
}
const SAVE_FAILED = 'Could not save the officer. Nothing was changed. Reload the page and try again.';

export async function createOfficer(formData: FormData): Promise<void> {
    await requireStaff();
    const parsed = readOfficer(formData);
    if (!parsed.success) done('/portal/officers/new', BAD_FORM, 'bad');
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from('officers').insert(parsed.data).select('id').single();
    if (error || !data) {
        await failed('createOfficer', error);
        done('/portal/officers/new', SAVE_FAILED, 'bad');
    }
    redirect(`/portal/officers/${data.id}?msg=${encodeURIComponent('Officer added.')}&tone=good`);
}

export async function updateOfficer(formData: FormData): Promise<void> {
    await requireStaff();
    const id = str(formData, 'id');
    const parsed = readOfficer(formData);
    if (!parsed.success) done(`/portal/officers/${id}`, BAD_FORM, 'bad');
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('officers').update(parsed.data).eq('id', id);
    if (error) {
        await failed('updateOfficer', error);
        done(`/portal/officers/${id}`, SAVE_FAILED, 'bad');
    }
    done(`/portal/officers/${id}`, 'Saved.', 'good');
}

/**
 * Deactivating takes an officer out of the assignment picker. It deliberately
 * does NOT touch their existing assignments (Acceptance 2): history stands,
 * and silently emptying a covered post would turn an administrative edit into
 * an operational incident.
 */
export async function setOfficerActive(formData: FormData): Promise<void> {
    await requireStaff();
    const id = str(formData, 'id');
    const active = bool(formData, 'active');
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('officers').update({ active }).eq('id', id);
    if (error) {
        await failed('setOfficerActive', error);
        done(`/portal/officers/${id}`, SAVE_FAILED, 'bad');
    }
    done(
        `/portal/officers/${id}`,
        active ? 'Officer reactivated.' : 'Officer deactivated. Existing assignments are unchanged.',
        'good'
    );
}

type HeldAssignment = { shift_id: string; shifts: { starts_at: string; ends_at: string; jobs: { title: string } | null } | null };

export async function assignOfficer(formData: FormData): Promise<void> {
    await requireStaff();
    const shiftId = str(formData, 'shift_id');
    const officerId = str(formData, 'officer_id');
    const jobId = str(formData, 'job_id');
    const back = jobId ? `/portal/jobs/${jobId}` : '/portal/jobs';
    if (!shiftId || !officerId) done(back, 'Pick an officer to assign.', 'bad');

    const supabase = await createSupabaseServerClient();

    const [{ data: shift }, { data: officer }] = await Promise.all([
        supabase.from('shifts').select('id, starts_at, ends_at, status').eq('id', shiftId).maybeSingle(),
        supabase.from('officers').select('id, full_name, active, dps_license_expires_on').eq('id', officerId).maybeSingle()
    ]);
    if (!shift) done(back, 'That shift no longer exists.', 'bad');
    if (!officer) done(back, 'That officer no longer exists.', 'bad');
    if (!officer.active) done(back, `${officer.full_name} is deactivated. Reactivate them before assigning.`, 'bad');
    if (shift.status === 'cancelled') done(back, 'That shift is cancelled, so it needs no officers.', 'bad');

    /* Overlap across every other shift this officer holds (Acceptance 6). Read
       the times from the shifts rather than trusting the form. */
    const { data: held } = await supabase
        .from('shift_assignments')
        .select('shift_id, shifts(starts_at, ends_at, jobs(title))')
        .eq('officer_id', officerId);

    const spans = ((held ?? []) as unknown as HeldAssignment[])
        .filter((h) => h.shifts)
        .map((h) => ({ shift_id: h.shift_id, starts_at: h.shifts!.starts_at, ends_at: h.shifts!.ends_at, title: h.shifts!.jobs?.title ?? 'another detail' }));

    const clash = conflictingShift({ id: shiftId, starts_at: shift.starts_at, ends_at: shift.ends_at }, spans);
    if (clash) {
        done(back, `${officer.full_name} is already on ${clash.title} from ${fmtDateTime(clash.starts_at)}. One officer cannot cover two overlapping shifts.`, 'bad');
    }

    const { error } = await supabase.from('shift_assignments').insert({ shift_id: shiftId, officer_id: officerId, status: 'assigned' });
    if (error) {
        /* UNIQUE (shift_id, officer_id) already exists in the schema. Surface it
           as the operator's sentence, never as a Postgres message. */
        if (error.code !== '23505') await failed('assignOfficer', error);
        done(back, assignFailureMessage(error, officer.full_name), 'bad');
    }

    /* Licence expiry: SPEC-014 warns, SPEC-015 decides whether to block. The
       assignment stands, and the warning says exactly why it matters. */
    const expires = officer.dps_license_expires_on as string | null;
    /* Compare calendar dates in the business's timezone: a shift ending at
       1 AM Chicago time ends on that Chicago date, not the UTC one. */
    const endsOn = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(shift.ends_at));
    if (expires && expires < endsOn) {
        const verb = expires < todayYmd() ? 'expired' : 'expires';
        done(back, `Assigned — but ${officer.full_name}'s DPS licence ${verb} ${fmtDateOnly(expires)}, before this shift ends. Check it before they go on post.`, 'warn');
    }
    done(back, `${officer.full_name} assigned.`, 'good');
}

export async function unassignOfficer(formData: FormData): Promise<void> {
    await requireStaff();
    const shiftId = str(formData, 'shift_id');
    const officerId = str(formData, 'officer_id');
    const jobId = str(formData, 'job_id');
    const back = jobId ? `/portal/jobs/${jobId}` : '/portal/jobs';
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from('shift_assignments').delete().eq('shift_id', shiftId).eq('officer_id', officerId);
    if (error) {
        await failed('unassignOfficer', error);
        done(back, 'Could not remove the officer from the shift. Nothing was changed. Reload the page and try again.', 'bad');
    }
    done(back, 'Officer removed from the shift.', 'good');
}
