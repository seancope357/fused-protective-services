import { beforeEach, describe, expect, it, vi } from 'vitest';

/* The "connect my phone" bot: webhook authentication and what each update means. */

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('no database in this test'); } }));

const telegram = await import('@/lib/telegram');
const { handleUpdate, hashCode, REPLIES, secretMatches, webhookSecret } = telegram;

const CODE = 'abcdefghijklmnopqrstuvwxyz012345';
const dm = (text: string, type = 'private') => ({ message: { text, chat: { id: 42, type } } });

beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = '123456:test-token-for-unit-tests';
});

describe('webhook secret', () => {
    it('accepts only the secret derived from the bot token', () => {
        expect(secretMatches(webhookSecret())).toBe(true);
        expect(secretMatches(null)).toBe(false);
        expect(secretMatches('')).toBe(false);
        expect(secretMatches(webhookSecret().slice(1))).toBe(false);
        expect(secretMatches(`${webhookSecret().slice(0, -1)}0`.replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toBe(false);
    });

    it('never matches without a bot token, and never contains the token', () => {
        const secret = webhookSecret();
        expect(secret).not.toContain('test-token');
        expect(secret).toMatch(/^[0-9a-f]{64}$/);
        delete process.env.TELEGRAM_BOT_TOKEN;
        expect(secretMatches(secret)).toBe(false);
    });
});

describe('updates', () => {
    it('a valid /start code connects the chat, redeeming only the hash', async () => {
        const redeem = vi.fn(async () => ({ label: 'Cameron Harrell' }));
        expect(await handleUpdate(dm(`/start ${CODE}`), redeem)).toEqual({ chatId: 42, text: REPLIES.connected('Cameron Harrell') });
        expect(redeem).toHaveBeenCalledWith(hashCode(CODE), 42);
    });

    it('an expired or reused code says so and connects nothing', async () => {
        const redeem = vi.fn(async () => null);
        expect(await handleUpdate(dm(`/start ${CODE}`), redeem)).toEqual({ chatId: 42, text: REPLIES.expired });
    });

    it('a bare /start or a malformed code is told how to get a link, without a lookup', async () => {
        const redeem = vi.fn();
        expect((await handleUpdate(dm('/start'), redeem))?.text).toBe(REPLIES.expired);
        expect((await handleUpdate(dm('/start short'), redeem))?.text).toBe(REPLIES.expired);
        expect((await handleUpdate(dm(`/start ${CODE}!`), redeem))?.text).toBe(REPLIES.expired);
        expect(redeem).not.toHaveBeenCalled();
    });

    it('a group chat is never connected, even with a valid code', async () => {
        const redeem = vi.fn();
        expect((await handleUpdate(dm(`/start ${CODE}`, 'group'), redeem))?.text).toBe(REPLIES.group);
        expect(redeem).not.toHaveBeenCalled();
    });

    it('anything else gets the one-line explanation; updates without a chat are ignored', async () => {
        const redeem = vi.fn();
        expect((await handleUpdate(dm('hello'), redeem))?.text).toBe(REPLIES.other);
        expect(await handleUpdate({}, redeem)).toBeNull();
    });
});

describe('webhook route', () => {
    it('refuses a request without our secret header, before reading anything', async () => {
        const { POST } = await import('@/app/api/telegram/webhook/route');
        const res = await POST(new Request('https://portal.example.test/api/telegram/webhook', {
            method: 'POST', body: JSON.stringify(dm(`/start ${CODE}`)), headers: { 'x-telegram-bot-api-secret-token': 'wrong' }
        }) as never);
        expect(res.status).toBe(403);
    });
});
