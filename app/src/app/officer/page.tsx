import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession, homeFor } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { site, logoSrc, armedLevels } from '@/lib/shared';
import { PageHead, Badge, Empty, PlaceholderFlag } from '@/components/ui';
import { report } from '@/lib/observability';
import {
    splitOfficerShifts, shiftWhen, startsIn, siteAddress, mapsHref, telHref,
    PAST_DAYS, UPCOMING_DAYS, type OfficerAssignmentRow, type OfficerShift
} from '@/lib/domain/officer-shifts';

export const dynamic = 'force-dynamic';

/* SPEC-021 — the officer's home, built for a guard on a phone.

   Read-only by design: no clock-in, no checkpoints (OPERATIONS-PLAN item 3 is
   deferred). Every read goes through the officer's OWN session client, so the
   existing policies (assignments_officer_read, shifts_officer_read,
   jobs_officer_read) decide what comes back. The service-role client is never
   used here.

   The `sites` embed is deliberate: officers have no read policy on `sites`
   today, so it returns null and the page says so plainly. If a later
   migration grants it (SPEC-021 open decision 1), the address and the maps
   link appear with no change here. It has no Shell: one screen needs no tab
   bar, so it draws its own top bar and <main>. */

const SELECT = `status,
    shifts!inner(id, starts_at, ends_at, status, notes, armed_level,
        jobs(id, title, status, arrival_window, post_orders, onsite_contact_name, onsite_contact_phone,
            sites(name, address_line1, address_line2, city, state, postal_code)))`;

const levelLabel = (id: string) => armedLevels.find((l) => l.id === id)?.label ?? id;

function StateBadge({ shift }: { shift: OfficerShift }) {
    if (shift.state === 'cancelled') return <Badge status="cancelled">Cancelled</Badge>;
    if (shift.state === 'declined') return <Badge tone="bad">Declined</Badge>;
    return null;
}

function NextShift({ shift, now }: { shift: OfficerShift; now: string }) {
    const when = shiftWhen(shift.starts_at, shift.ends_at);
    const address = siteAddress(shift.site);
    return (
        <section className="card card--gold officer-next" aria-labelledby="h-next">
            <div className="officer-next__eyebrow">
                <h2 id="h-next">Next shift</h2>
                <Badge tone={shift.onNow ? 'good' : 'gold'}>{startsIn(shift.starts_at, shift.ends_at, now)}</Badge>
            </div>
            <p className="officer-next__title">{shift.title}</p>
            <p className="officer-next__when">
                <span>{when.day}</span>
                <span className="mono">{when.time}</span>
                {when.overnight ? <span className="small muted">Overnight, ends the next morning</span> : null}
            </p>
            <dl className="kv">
                <dt>Where</dt>
                <dd>
                    {address ? (
                        <>
                            {shift.site?.name ? <>{shift.site.name}{'\n'}</> : null}
                            {address}{'\n'}
                            <a href={mapsHref(address)} target="_blank" rel="noopener noreferrer">Open in maps</a>
                        </>
                    ) : (
                        <span className="muted">The site address is not shown here yet. Dispatch sends it with your brief; call if you do not have it.</span>
                    )}
                </dd>
                {shift.arrival_window ? <><dt>Arrival</dt><dd>{shift.arrival_window}</dd></> : null}
                <dt>Post</dt><dd>{levelLabel(shift.armed_level)}</dd>
                {shift.post_orders ? <><dt>Post orders</dt><dd>{shift.post_orders}</dd></> : null}
                {shift.notes ? <><dt>Shift notes</dt><dd>{shift.notes}</dd></> : null}
                {shift.contact_name || shift.contact_phone ? (
                    <>
                        <dt>On-site contact</dt>
                        <dd>
                            {shift.contact_name ?? 'On-site contact'}
                            {shift.contact_phone ? <>{'\n'}<a href={telHref(shift.contact_phone)}>{shift.contact_phone}</a></> : null}
                        </dd>
                    </>
                ) : null}
            </dl>
        </section>
    );
}

function ShiftList({ shifts, label }: { shifts: OfficerShift[]; label: string }) {
    return (
        <ul className="officer-list" role="list" aria-label={label}>
            {shifts.map((s) => {
                const when = shiftWhen(s.starts_at, s.ends_at);
                return (
                    <li key={s.id} className="officer-list__item" data-state={s.state}>
                        <div className="officer-list__when">
                            <span>{when.day}</span>
                            <span className="mono small">{when.time}</span>
                        </div>
                        <div className="officer-list__what">
                            <span>{s.title}</span>
                            <StateBadge shift={s} />
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}

export default async function OfficerHome() {
    const session = await getSession();
    if (!session) redirect('/login?next=/officer');
    if (session.role !== 'officer') redirect(homeFor(session.role));

    const now = new Date();
    const nowIso = now.toISOString();
    let rows: OfficerAssignmentRow[] = [];
    let loadFailed = false;
    /* An officer login not linked to a roster entry has nothing to read: say
       so as the empty state rather than querying for nobody. */
    if (session.officerId) {
        const supabase = await createSupabaseServerClient();
        const { data, error } = await supabase
            .from('shift_assignments')
            .select(SELECT)
            .eq('officer_id', session.officerId)
            .gte('shifts.ends_at', new Date(now.getTime() - PAST_DAYS * 86_400_000).toISOString())
            .lte('shifts.starts_at', new Date(now.getTime() + UPCOMING_DAYS * 86_400_000).toISOString());
        if (error) {
            loadFailed = true;
            await report(new Error(error.message), { severity: 'error', source: 'page/officer', context: { code: error.code ?? null } });
        } else {
            rows = (data ?? []) as unknown as OfficerAssignmentRow[];
        }
    }
    const { next, upcoming, past } = splitOfficerShifts(rows, nowIso);
    const dispatch = `tel:${site.phone.e164}`;
    const firstName = session.fullName?.split(' ')[0];

    return (
        <div className="officer">
            <a href="#main" className="skip-link">Skip to content</a>
            <header className="topbar officer__top">
                <Link href="/officer" className="brand">
                    <img src={logoSrc} alt="" width={34} height={34} />
                    <div>
                        <div className="brand__title">{site.shortName}</div>
                        <div className="brand__sub">Officer</div>
                    </div>
                </Link>
                <form action="/auth/signout" method="post" className="officer__signout">
                    <button type="submit" className="btn btn--ghost btn--sm">Sign out</button>
                </form>
            </header>
            <main id="main" className="officer__main">
                <PageHead
                    eyebrow={firstName ? `Officer · ${firstName}` : 'Officer'}
                    title="My shifts"
                    primary={<a href={dispatch} className="btn btn--gold">Call dispatch · {site.phone.display}</a>}
                >
                    Times are Austin time (Central). This page is read-only; dispatch makes every change.
                </PageHead>

                <div className="stack mt-4">
                    {loadFailed ? (
                        <p className="alert alert--bad" role="status" aria-live="polite">
                            Your shifts could not be loaded just now. Reload the page, or call dispatch at <a href={dispatch}>{site.phone.display}</a>.
                        </p>
                    ) : null}

                    {next ? <NextShift shift={next} now={nowIso} /> : loadFailed ? null : (
                        <Empty>
                            <p>No shifts assigned yet; dispatch will contact you.</p>
                            <p className="mt-2">Dispatch: <a href={dispatch}>{site.phone.display}</a> <PlaceholderFlag fact={site.phone} what="number" /></p>
                        </Empty>
                    )}

                    {upcoming.length ? (
                        <section className="card" aria-labelledby="h-upcoming">
                            <h2 id="h-upcoming" className="mb-2">Coming up · next {UPCOMING_DAYS} days</h2>
                            <ShiftList shifts={upcoming} label={`Shifts in the next ${UPCOMING_DAYS} days`} />
                        </section>
                    ) : next ? <p className="small muted">Nothing else assigned in the next {UPCOMING_DAYS} days.</p> : null}

                    {past.length ? (
                        <section className="card" aria-labelledby="h-past">
                            <h2 id="h-past" className="mb-2">Recent shifts</h2>
                            <ShiftList shifts={past} label="Recent shifts" />
                        </section>
                    ) : null}

                    <p className="small muted">Clock-in and checkpoint scans are not in the portal yet. Dispatch: <a href={dispatch}>{site.phone.display}</a> <PlaceholderFlag fact={site.phone} what="number" /></p>
                </div>
            </main>
        </div>
    );
}
