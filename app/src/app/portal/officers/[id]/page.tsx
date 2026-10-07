import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getOfficer } from '@/lib/domain/queries';
import { PageHead, Badge, Notice } from '@/components/ui';
import { StatusFromSearch, type SearchStatus } from '@/components/status-from-search';
import { OfficerFields } from '@/components/officer-form';
import { updateOfficer, setOfficerActive } from '@/lib/actions/officers';
import { fmtDateOnly, todayYmd } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function OfficerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchStatus> }) {
    const { id } = await params;
    const officer = await getOfficer(id);
    if (!officer) notFound();

    const expires = officer.dps_license_expires_on;
    const today = todayYmd();
    const expired = Boolean(expires && expires < today);

    return (
        <>
            <PageHead
                eyebrow="Roster"
                title={officer.full_name}
                primary={<button type="submit" form="edit-officer" className="btn btn--gold">Save</button>}
            >
                {officer.active ? <Badge tone="good">Active</Badge> : <Badge>Inactive — not offered when assigning</Badge>}
            </PageHead>
            <StatusFromSearch params={await searchParams} />

            {expired ? (
                <Notice
                    tone="bad"
                    message={`This officer's DPS licence expired on ${fmtDateOnly(expires!)}. Assigning them to a shift will warn you; confirm the renewal before they go on post.`}
                />
            ) : null}

            <form id="edit-officer" action={updateOfficer} className="card stack mt-4">
                <input type="hidden" name="id" value={officer.id} />
                <OfficerFields officer={officer} />
                <div className="row"><button className="btn btn--gold" type="submit">Save</button></div>
            </form>

            {/* Separate form: deactivating is not a field edit, and must not be
                something you do by accident while saving a phone number. */}
            <form action={setOfficerActive} className="card stack mt-4">
                <input type="hidden" name="id" value={officer.id} />
                <input type="hidden" name="active" value={officer.active ? 'false' : 'true'} />
                <h2 className="card__title">{officer.active ? 'Take off the roster' : 'Put back on the roster'}</h2>
                <p className="small muted">
                    {officer.active
                        ? 'They stop appearing when you assign a shift. Shifts they are already on are left exactly as they are.'
                        : 'They will appear again when you assign a shift.'}
                </p>
                <div className="row">
                    <button className="btn btn--ghost" type="submit">{officer.active ? 'Deactivate' : 'Reactivate'}</button>
                    <Link href="/portal/officers" className="btn btn--ghost">All officers</Link>
                </div>
            </form>
        </>
    );
}
