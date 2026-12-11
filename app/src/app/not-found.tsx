import Link from 'next/link';
import { getDispatchPhone } from '@/lib/dispatch-line';
import { DispatchLink } from '@/components/dispatch-link';

export default async function NotFound() {
    const phone = await getDispatchPhone();
    return (
        <div className="auth-shell">
            <div className="card card--gold auth-card stack">
                <h1>Not found</h1>
                <p>That link is not valid or has expired. If you followed it from an email, sign in to the portal to find the document.</p>
                <div className="row"><Link href="/login" className="btn btn--gold">Sign in</Link><DispatchLink phone={phone} className="btn btn--ghost" label={(d) => `Call ${d}`} /></div>
            </div>
        </div>
    );
}
