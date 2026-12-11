import { NextResponse, type NextRequest } from 'next/server';
import { handleUpdate, redeemCode, reply, secretMatches, type TelegramUpdate } from '@/lib/telegram';

export const dynamic = 'force-dynamic';

/**
 * Telegram Bot API webhook (registered by Settings → Connect my phone).
 * Only requests carrying our derived secret are accepted. Telegram retries
 * anything but a 2xx, so every authenticated update is answered 200, even one
 * we ignore, to keep a bad update from being redelivered forever.
 */
export async function POST(request: NextRequest) {
    if (!secretMatches(request.headers.get('x-telegram-bot-api-secret-token'))) {
        return new NextResponse('forbidden', { status: 403 });
    }
    const update = (await request.json().catch(() => ({}))) as TelegramUpdate;
    const answer = await handleUpdate(update, redeemCode);
    if (answer) await reply(answer.chatId, answer.text);
    return NextResponse.json({ ok: true });
}
