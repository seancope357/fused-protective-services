import { site } from '@/lib/shared';
import type { DispatchPhone } from '@/lib/dispatch-line';

/** A call link to dispatch, or the dispatch email when the number is unavailable.
 *  `label` receives the display number, e.g. (d) => `Call dispatch · ${d}`. */
export function DispatchLink({ phone, label, className }: { phone: DispatchPhone | null; label?: (display: string) => string; className?: string }) {
    if (!phone) return <a href={`mailto:${site.email}`} className={className}>{site.email}</a>;
    return <a href={`tel:${phone.e164}`} className={className}>{label ? label(phone.display) : phone.display}</a>;
}
