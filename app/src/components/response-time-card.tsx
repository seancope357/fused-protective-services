import Link from 'next/link';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { Empty } from '@/components/ui';
import { responseWindows } from '@/lib/shared';
import { RESPONSE_WINDOW_DAYS, formatDuration, summariseResponseTimes, type LeadTiming } from '@/lib/domain/response-time';

/* SPEC-019. Is the promise on the site being kept? Production leads only
   (SPEC-002), the same scope as Today's lead list: a preview test lead must not
   move the median. The query reads the clock; the maths does not. */

const DAY = 86_400_000;

export async function ResponseTimeCard() {
    const now = new Date();
    const since = new Date(now.getTime() - RESPONSE_WINDOW_DAYS * DAY).toISOString();
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
        .from('client_quotes')
        .select('created_at, first_response_at, priority')
        .eq('source_env', 'production')
        .gte('created_at', since)
        .limit(5000);
    const s = summariseResponseTimes((data ?? []) as LeadTiming[], now);
    const promise = `the site promises ${responseWindows.standard.label}, ${responseWindows.emergency.label} for emergencies`;
    const kept = s.decided > 0 && s.withinPromise === s.decided;

    return (
        <section className="card insight" aria-labelledby="h-response">
            <div className="card__title">
                <h2 id="h-response">Response time</h2>
                <span className="small muted">Last {RESPONSE_WINDOW_DAYS} days</span>
            </div>
            {error ? (
                <p className="small status-bad" role="status">Response times could not be loaded right now. Refresh to try again.</p>
            ) : s.total === 0 ? (
                <Empty>No leads in the last {RESPONSE_WINDOW_DAYS} days.</Empty>
            ) : (
                <>
                    <p className="insight__headline">
                        {s.medianMs !== null ? <>Median first response <strong>{formatDuration(s.medianMs)}</strong></> : 'No lead answered yet'}
                    </p>
                    <ul className="insight__facts list-plain">
                        {s.decided > 0 ? (
                            <li>
                                <span className={kept ? 'status-good' : 'status-warn'}>
                                    {s.withinPromise} of {s.decided} answered within the promise
                                </span>{' '}
                                <span className="muted">({promise})</span>
                            </li>
                        ) : null}
                        {s.worstMs !== null && s.answered > 1 ? <li>Slowest first response: {formatDuration(s.worstMs)}</li> : null}
                        {s.unanswered > 0 ? (
                            <li>
                                {s.unanswered} still waiting for a first response, longest {formatDuration(s.oldestUnansweredMs ?? 0)}
                                {s.unansweredPastPromise > 0 ? <> — <span className="status-bad">{s.unansweredPastPromise} already past the promise</span></> : null}
                                . <Link href="/portal/leads?stage=new">Answer leads</Link>
                            </li>
                        ) : null}
                    </ul>
                </>
            )}
        </section>
    );
}
