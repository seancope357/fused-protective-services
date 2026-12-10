import Link from 'next/link';
import { Badge } from '@/components/ui';
import { assignOfficer, unassignOfficer } from '@/lib/actions/officers';
import { coverageLabel } from '@/lib/domain/coverage';
import { fmtDateTime, fmtTime } from '@/lib/format';
import type { JobAssignment } from '@/lib/domain/queries';
import type { Officer, Shift } from '@/lib/db/types';

/* SPEC-014 — who is on each shift, and the controls to change it.

   Assignment lives on the job (the spec's Design): Cameron's question is "who
   is covering this detail". Each shift is one block: its time, assigned /
   required with the gap spelled out, the officers on it (each removable), and
   a picker of active officers not already on it. Coverage is derived on every
   render from the rows, never stored. */

export function CoverageBadge({ assigned, required }: { assigned: number; required: number }) {
    const c = coverageLabel({ assigned, officers_required: required });
    return (
        <Badge tone={c.short ? 'bad' : 'good'}>
            <span className="num">{c.text}</span> · {c.detail}
        </Badge>
    );
}

export function ShiftStaffing({
    jobId,
    shifts,
    assignments,
    officers,
    editable
}: {
    jobId: string;
    shifts: Shift[];
    assignments: JobAssignment[];
    /** Active officers only: a deactivated officer is never offered (Acceptance 2). */
    officers: Officer[];
    editable: boolean;
}) {
    if (!shifts.length) return null;
    return (
        <ul className="staffing" role="list">
            {shifts.map((s) => {
                const on = assignments.filter((a) => a.shift_id === s.id);
                const onIds = new Set(on.map((a) => a.officer_id));
                const options = officers.filter((o) => !onIds.has(o.id));
                const when = `${fmtDateTime(s.starts_at)} – ${fmtTime(s.ends_at)}`;
                const cancelled = s.status === 'cancelled';
                return (
                    <li key={s.id} className="staffing__shift">
                        <div className="staffing__head">
                            <span className="mono">{when}</span>
                            {cancelled ? <Badge status="cancelled" /> : <CoverageBadge assigned={on.length} required={s.officers_required} />}
                        </div>
                        {s.notes ? <p className="small muted">{s.notes}</p> : null}
                        {on.length ? (
                            <ul className="staffing__officers" role="list" aria-label={`Officers on ${when}`}>
                                {on.map((a) => (
                                    <li key={a.officer_id}>
                                        <span>
                                            <Link href={`/portal/officers/${a.officer_id}`}>{a.full_name}</Link>
                                            {a.active ? null : <> <Badge>Inactive</Badge></>}
                                        </span>
                                        {editable ? (
                                            <form action={unassignOfficer}>
                                                <input type="hidden" name="job_id" value={jobId} />
                                                <input type="hidden" name="shift_id" value={s.id} />
                                                <input type="hidden" name="officer_id" value={a.officer_id} />
                                                <button className="btn btn--ghost btn--sm" type="submit" aria-label={`Remove ${a.full_name} from ${when}`}>Remove</button>
                                            </form>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                        ) : cancelled ? null : <p className="small muted">Nobody assigned yet.</p>}
                        {editable && !cancelled ? (
                            options.length ? (
                                <form action={assignOfficer} className="staffing__assign">
                                    <input type="hidden" name="job_id" value={jobId} />
                                    <input type="hidden" name="shift_id" value={s.id} />
                                    <label htmlFor={`assign-${s.id}`} className="visually-hidden">Officer to assign to {when}</label>
                                    <select id={`assign-${s.id}`} name="officer_id" required defaultValue="">
                                        <option value="" disabled>Choose an officer</option>
                                        {options.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
                                    </select>
                                    <button className="btn btn--ghost" type="submit">Assign</button>
                                </form>
                            ) : officers.length ? null : (
                                <p className="small muted">No active officers. <Link href="/portal/officers/new">Add one</Link> to staff this shift.</p>
                            )
                        ) : null}
                    </li>
                );
            })}
        </ul>
    );
}
