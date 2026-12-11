import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { cache } from 'react';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { site } from '@/lib/shared';
import { isPublishableE164, phoneFact } from '../../shared/src/lib/dispatch-phone.mjs';

/* ==========================================================================
   THE PUBLIC DISPATCH NUMBER, AS THE PORTAL SHOWS IT

   Stored once in public.dispatch_line (owner-editable in Settings). Every
   portal surface — sign-in, client and officer pages, pay links, proposals,
   invoices and outbound messages — reads it here, per request, so a change
   shows everywhere at once without a redeploy.

   If the lookup fails, the answer is `null` and callers show the dispatch
   email instead. Never fall back to the committed seed number: after Cameron
   changes the line, the seed is exactly the number nobody should call.
   ========================================================================== */

export type DispatchPhone = { display: string; e164: string; placeholder: false };

/** Reads the stored number. One read per request (React cache). */
export const getDispatchPhone = cache(async (): Promise<DispatchPhone | null> => {
    try {
        const { data, error } = await supabaseAdmin().from('dispatch_line').select('phone_e164').limit(1).maybeSingle();
        if (error || !isPublishableE164(data?.phone_e164)) {
            console.error('[dispatch-line] no valid stored number:', error?.code ?? 'missing');
            return null;
        }
        return phoneFact(data!.phone_e164) as DispatchPhone;
    } catch (err) {
        console.error('[dispatch-line] lookup failed:', (err as Error)?.name ?? 'Error');
        return null;
    }
});

/* Outbound messages are rendered by synchronous templates deep inside the
   notification engine. The dispatcher resolves the number once and runs the
   engine inside this store, so every template in that send reads the same,
   current value — safely, even with concurrent requests on one instance. */
const store = new AsyncLocalStorage<{ phone: DispatchPhone | null }>();

export const withDispatchPhone = <T>(phone: DispatchPhone | null, fn: () => T): T => store.run({ phone }, fn);

/** For templates. Outside a dispatch (unit tests), the committed seed. */
export function currentDispatchPhone(): DispatchPhone | null {
    const scoped = store.getStore();
    if (scoped) return scoped.phone;
    return site.phone.placeholder ? null : (site.phone as DispatchPhone);
}

/** "Dispatch: (210) 422-9994 · dispatch@…", or the email alone when unknown. */
export const dispatchContactText = (phone: DispatchPhone | null = currentDispatchPhone()) =>
    phone ? `${phone.display} · ${site.email}` : site.email;
