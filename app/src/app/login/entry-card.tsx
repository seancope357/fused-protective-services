import { site, logoSrc } from '@/lib/shared';
import { entryNotice, type EntryParams } from '@/lib/security/entry';

const publicHost = site.url.replace(/^https?:\/\//, '').replace(/\/$/, '');

/** The frame every entry screen shares (SPEC-022): which surface this is, one
    heading, the coded notice for the URL, dispatch contact and the way back
    to the public site. No inline styles: all of it is app.css. */
export function EntryCard({ eyebrow, title, params, children }: { eyebrow?: string; title: string; params?: EntryParams; children: React.ReactNode }) {
    const notice = params ? entryNotice(params) : null;
    return (
        <main id="main" className="auth-shell">
            <div className="card card--gold auth-card stack">
                <div className="entry-brand">
                    <img className="entry-brand__logo" src={logoSrc} alt="" width={44} height={44} />
                    <div>
                        <div className="brand__title">{site.shortName}</div>
                        <div className="brand__sub">Operations Portal</div>
                    </div>
                </div>
                <div className="entry-head">
                    {eyebrow ? <p className="entry-eyebrow">{eyebrow}</p> : null}
                    <h1>{title}</h1>
                </div>
                <p className={`alert alert--${notice?.tone ?? 'good'}`} role="status" aria-live="polite">
                    {notice?.text ?? ''}
                </p>
                {children}
                <footer className="entry-foot small">
                    <p>
                        Need help? Dispatch: <a href={`tel:${site.phone.e164}`}>{site.phone.display}</a> ·{' '}
                        <a href={`mailto:${site.email}`}>{site.email}</a>
                    </p>
                    <p>
                        <a href={site.url} className="entry-foot__back">
                            <span aria-hidden="true">←</span> Back to {publicHost}
                        </a>
                    </p>
                </footer>
            </div>
        </main>
    );
}
