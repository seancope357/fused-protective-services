import Link from 'next/link';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PageHead, Badge, Empty, LinkButton, Chips } from '@/components/ui';
import { DataTable, type Column } from '@/components/data-table';
import { StatusFromSearch, type SearchStatus } from '@/components/status-from-search';
import { fmtDateTime } from '@/lib/format';
import { divisionByQuoteValue } from '@/lib/shared';
import type { Job } from '@/lib/db/types';
import { coverageByJob, type JobCoverage, type CoverableShift } from '@/lib/domain/coverage';
import { marginColumn } from '@/components/job-margin';

export const dynamic = 'force-dynamic';

type JobRow = Job & { clients: { name: string } | null; coverage?: JobCoverage | null };

/* SPEC-014 — the short-staffed indicator per job. Counts only shifts that have
   not ended: a standing detail's past nights are history, not a gap. The
   wording carries the state, so it is never colour alone. */
function CoverageCell({ c }: { c: JobCoverage | null | undefined }) {
    if (!c) return <span className="small muted">No upcoming shifts</span>;
    if (c.short_by > 0) {
        return (
            <span className="small status-bad">
                Short {c.short_by} <span className="muted">· {c.short_shifts} of {c.shifts} shift{c.shifts === 1 ? '' : 's'}</span>
            </span>
        );
    }
    return <span className="small status-good">Covered <span className="muted">· {c.shifts} shift{c.shifts === 1 ? '' : 's'}</span></span>;
}

/* On a phone the job title is the card; start, client, status and whether the
   brief went out are what an operator checks before a shift. Division waits
   for a desktop. */
const columns: Column<JobRow>[] = [
    { key: 'starts', header: 'Starts', cell: (j) => <span className="mono small">{fmtDateTime(j.starts_at)}</span> },
    {
        key: 'job',
        header: 'Job',
        primary: true,
        cell: (j) => (
            <>
                <Link href={`/portal/jobs/${j.id}`}>{j.title}</Link>
                <div className="small muted">{j.job_number}</div>
            </>
        )
    },
    { key: 'client', header: 'Client', cell: (j) => j.clients?.name ?? '—' },
    { key: 'division', header: 'Division', hide: 'tablet', cell: (j) => <span className="small">{divisionByQuoteValue(j.division_quote_value)?.heading ?? j.division_quote_value}</span> },
    { key: 'status', header: 'Status', cell: (j) => <Badge status={j.status} /> },
    { key: 'coverage', header: 'Staffing', cell: (j) => <CoverageCell c={j.coverage} /> },
    { key: 'brief', header: 'Brief', cell: (j) => <span className="small">{j.confirmed_at ? `Sent ${fmtDateTime(j.confirmed_at)}` : <span className="status-warn">Not sent</span>}</span> }
];

export default async function JobsPage({ searchParams }: { searchParams: Promise<SearchStatus & { show?: string }> }) {
    const params = await searchParams;
    const past = params.show === 'past';
    const supabase = await createSupabaseServerClient();
    let query = supabase.from('jobs').select('*, clients(name)').order('starts_at', { ascending: !past }).limit(200);
    query = past ? query.in('status', ['completed', 'cancelled']) : query.in('status', ['scheduled', 'in_progress']);
    const { data } = await query;
    const jobs = (data ?? []) as JobRow[];

    /* One extra query for the upcoming list only: past jobs have nothing left to
       staff. Jobs and shifts carry no source_env (only intake tables do,
       SPEC-002), so every row here is a production row (Acceptance 7). */
    if (!past && jobs.length) {
        const nowIso = new Date().toISOString();
        const { data: shiftRows } = await supabase
            .from('shifts')
            .select('id, job_id, starts_at, ends_at, officers_required, status, shift_assignments(shift_id)')
            .in('job_id', jobs.map((j) => j.id))
            .neq('status', 'cancelled')
            .gte('ends_at', nowIso)
            .limit(1000);
        type Row = CoverableShift & { job_id: string; shift_assignments: { shift_id: string }[] | null };
        const rows = (shiftRows ?? []) as unknown as Row[];
        const byJob = coverageByJob(rows, rows.flatMap((r) => r.shift_assignments ?? []), nowIso);
        for (const j of jobs) j.coverage = byJob.get(j.id) ?? null;
    }

    const margin = await marginColumn(jobs);
    return (
        <>
            <PageHead
                eyebrow="Operations"
                title="Jobs"
                actions={<LinkButton href="/portal/jobs/calendar">Calendar</LinkButton>}
                primary={<Link href="/portal/jobs/new" className="btn btn--gold">New job</Link>}
            >
                Jobs from accepted proposals appear here on their own. A weekly detail is one job with a shift on every date it runs.
            </PageHead>
            <StatusFromSearch params={params} />
            <Chips
                label="Filter jobs"
                items={[
                    { href: '/portal/jobs', label: 'Upcoming', active: !past },
                    { href: '/portal/jobs?show=past', label: 'Past', active: past }
                ]}
            />
            {jobs.length ? (
                <DataTable caption={past ? 'Past jobs' : 'Upcoming jobs'} columns={[...(past ? columns.filter((c) => c.key !== 'coverage') : columns), margin]} rows={jobs} rowKey={(j) => j.id} />
            ) : <Empty>No {past ? 'past' : 'upcoming'} jobs.</Empty>}
        </>
    );
}
