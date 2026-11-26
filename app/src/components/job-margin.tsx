import { Money } from '@/components/ui';
import type { Column } from '@/components/data-table';
import { loadJobMargins } from '@/lib/domain/margin-data';
import { billedBasisLabel, formatPct, labourBasisLabel, type JobMargin as Margin } from '@/lib/domain/margin';

/* SPEC-020. Billed minus labour, computed on the server from the rows. A
   missing pay rate reads "Pay rate not set" — a $0 labour line would report
   the whole bill as profit. */

const PAY_RATE_NOT_SET = 'Pay rate not set';

function marginValue(m: Margin) {
    if (m.marginCents === null) return <span className="status-warn">{PAY_RATE_NOT_SET}</span>;
    return (
        <span className={m.marginCents < 0 ? 'status-bad' : undefined}>
            <Money cents={m.marginCents} />
            {m.marginPct !== null ? <span className="small muted"> ({formatPct(m.marginPct)})</span> : null}
            {m.marginCents < 0 ? <span className="small"> — losing money</span> : null}
        </span>
    );
}

/** The Margin block on /portal/jobs/[id]. */
export async function JobMargin({ jobId }: { jobId: string }) {
    const margins = await loadJobMargins([jobId]);
    const m = margins?.get(jobId);
    return (
        <section className="card insight" aria-labelledby="h-margin">
            <div className="card__title"><h2 id="h-margin">Margin</h2><span className="small muted">Billed minus officer pay</span></div>
            {!margins || !m ? (
                <p className="small status-bad" role="status">Margin could not be worked out right now. Refresh to try again.</p>
            ) : !m.hasData ? (
                <p className="small muted">No billable shifts or issued invoices yet, so there is nothing to measure.</p>
            ) : (
                <dl className="kv insight__kv">
                    <dt>Billed</dt>
                    <dd><Money cents={m.billedCents} /><div className="small muted">{billedBasisLabel(m)}</div></dd>
                    <dt>Labour</dt>
                    <dd>
                        {m.labourCents !== null ? <Money cents={m.labourCents} /> : <span className="status-warn">{PAY_RATE_NOT_SET}</span>}
                        <div className="small muted">
                            {m.shiftCount === 0
                                ? 'No shifts on this job to cost.'
                                : m.missingPayRate > 0
                                    ? `${m.missingPayRate} of ${m.shiftCount} shifts have no pay rate, so labour and margin are unknown.`
                                    : labourBasisLabel(m)}
                        </div>
                    </dd>
                    <dt>Margin</dt>
                    <dd className="insight__margin">{marginValue(m)}</dd>
                </dl>
            )}
        </section>
    );
}

/** A desktop-only Margin column for the jobs list; one batch load for every row. */
export async function marginColumn<T extends { id: string }>(rows: T[]): Promise<Column<T>> {
    const margins = await loadJobMargins(rows.map((r) => r.id));
    return {
        key: 'margin',
        header: 'Margin',
        num: true,
        hide: 'tablet',
        cell: (row) => {
            const m = margins?.get(row.id);
            if (!margins || !m) return <span className="small muted">Open job</span>;
            if (!m.hasData) return <span className="small muted">—</span>;
            if (m.marginCents === null) return <span className="small status-warn">{PAY_RATE_NOT_SET}</span>;
            return <span className={m.marginCents < 0 ? 'status-bad' : undefined}><Money cents={m.marginCents} /></span>;
        }
    };
}
