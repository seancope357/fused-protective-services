import { NextResponse, type NextRequest } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { RECOVERY_COOKIE, SESSION_COOKIES } from '@/lib/security/entry';

export async function POST(_request: NextRequest) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    /* Relative Location: stays on the host the browser used. */
    const response = new NextResponse(null, { status: 303, headers: { Location: '/login?notice=signed_out' } });
    /* Nothing from this session may shape the next one: an old start mark
       would cut the next session's 72 hours short (SPEC-022). */
    for (const name of [...SESSION_COOKIES, RECOVERY_COOKIE]) response.cookies.delete(name);
    return response;
}
