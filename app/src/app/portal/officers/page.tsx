import Link from 'next/link';
import { listOfficers } from '@/lib/domain/queries';
import { PageHead, Empty, Badge } from '@/components/ui';
import { DataTable, type Column } from '@/components/data-table';
import { StatusFromSearch, type SearchStatus } from '@/components/status-from-search';
import { armedLevels } from '@/lib/shared';
import { fmtDateOnly, todayYmd } from '@/lib/format';
import type { Officer } from '@/lib/db/types';

export const dynamic = 'force-dynamic';

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
const levelLabel = (id: string | null) => armedLevels.find((l) => l.id === id)?.label ?? '—';

/* SPEC-014 displays expiry; SPEC-015 adds the alerting and the assignment
   block. The tone here is deliberately quiet for a date that is simply in the
   future, and loud only when it is past or inside 30 days. */
function LicenceState({ officer, today }: { officer: Officer; today: string }) {
    const on = officer.dps_license_expires_on;
    if (!on) return <span className="small muted">Not recorded</span>;
    const days = Math.round((new Date(`${on}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
    if (days < 0) return <Badge tone="bad">Expired {fmtDateOnly(on)}</Badge>;
    if (days <= 30) return <Badge tone="gold">Expires {fmtDateOnly(on)}</Badge>;
    return <span className="small">{fmtDateOnly(on)}</span>;
}

export default async function OfficersPage({ searchParams }: { searchParams: Promise<SearchStatus> }) {
    const officers = await listOfficers();
    const today = todayYmd();

    const columns: Column<Officer>[] = [
        {
            key: 'name',
            header: 'Officer',
            primary: true,
            cell: (o) => (
                <>
                    <Link href={`/portal/officers/${o.id}`}>{o.full_name}</Link>
                    <div className="small muted">{levelLabel(o.dps_license_level)}</div>
                </>
            )
        },
        { key: 'phone', header: 'Mobile', cell: (o) => o.phone ? <a href={telHref(o.phone)} className="small">{o.phone}</a> : <span className="small">—</span> },
        { key: 'email', header: 'Email', hide: 'phone', cell: (o) => <span className="small wrap-anywhere">{o.email ?? '—'}</span> },
        { key: 'licence', header: 'Licence number', hide: 'tablet', cell: (o) => <span className="mono small">{o.dps_license_number ?? '—'}</span> },
        { key: 'expires', header: 'Licence expires', cell: (o) => <LicenceState officer={o} today={today} /> },
        { key: 'active', header: 'Roster', cell: (o) => o.active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge> }
    ];

    return (
        <>
            <PageHead eyebrow="Roster" title="Officers" primary={<Link href="/portal/officers/new" className="btn btn--gold">Add officer</Link>}>
                Everyone you can put on a post. Only active officers appear when assigning a shift.
            </PageHead>
            <StatusFromSearch params={await searchParams} />
            {officers.length ? (
                <DataTable caption="Officers" columns={columns} rows={officers} rowKey={(o) => o.id} />
            ) : <Empty>No officers yet. Add one, then assign them to a shift from any job.</Empty>}
        </>
    );
}
