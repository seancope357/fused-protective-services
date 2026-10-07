import { PageHead } from '@/components/ui';
import { StatusFromSearch, type SearchStatus } from '@/components/status-from-search';
import { OfficerFields } from '@/components/officer-form';
import { createOfficer } from '@/lib/actions/officers';

export default async function NewOfficerPage({ searchParams }: { searchParams: Promise<SearchStatus> }) {
    return (
        <>
            {/* Submit lives in the page's action bar on phone and tablet, via the form attribute. */}
            <PageHead eyebrow="Roster" title="Add officer" primary={<button type="submit" form="new-officer" className="btn btn--gold">Add officer</button>}>
                Someone you can put on a post. The DPS licence details are what let the portal warn you before a credential lapses.
            </PageHead>
            <StatusFromSearch params={await searchParams} />
            <form id="new-officer" action={createOfficer} className="card stack mt-4">
                <OfficerFields />
                <div className="row"><button className="btn btn--gold" type="submit">Add officer</button></div>
            </form>
        </>
    );
}
