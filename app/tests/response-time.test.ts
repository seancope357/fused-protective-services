/* ==========================================================================
   SPEC-019 — time to first response, measured against the promise the site
   makes. Pure: every test supplies its own rows and its own `now`.
   ========================================================================== */

import { describe, expect, it } from 'vitest';
import { RESPONSE_WINDOW_DAYS, formatDuration, summariseResponseTimes, type LeadTiming } from '@/lib/domain/response-time';
import { responseWindows } from '@/lib/shared';
import { responseWindows as siteWindows } from '../shared/src/data/intake.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date('2026-11-26T18:00:00Z');

/** A lead created `agoMs` before NOW, answered `afterMs` after it was created (null = unanswered). */
const lead = (agoMs: number, afterMs: number | null, priority: LeadTiming['priority'] = 'standard'): LeadTiming => {
    const created = NOW.getTime() - agoMs;
    return {
        created_at: new Date(created).toISOString(),
        first_response_at: afterMs === null ? null : new Date(created + afterMs).toISOString(),
        priority
    };
};

describe('the promise comes from src/data', () => {
    it('the portal measures exactly the windows the site prints', () => {
        expect(responseWindows).toEqual(siteWindows);
        expect(responseWindows.standard).toEqual({ minutes: 120, label: '2 hours' });
        expect(responseWindows.emergency.minutes).toBeLessThan(responseWindows.standard.minutes);
    });
});

describe('summariseResponseTimes', () => {
    it('empty: no leads, no figures', () => {
        const s = summariseResponseTimes([], NOW);
        expect(s).toMatchObject({ total: 0, answered: 0, unanswered: 0, medianMs: null, worstMs: null, withinPromise: 0, decided: 0, oldestUnansweredMs: null });
    });

    it('single answered lead: median and worst are that lead', () => {
        const s = summariseResponseTimes([lead(3 * DAY, 42 * MIN)], NOW);
        expect(s).toMatchObject({ total: 1, answered: 1, unanswered: 0, medianMs: 42 * MIN, worstMs: 42 * MIN, withinPromise: 1, decided: 1 });
    });

    it('many: odd count takes the middle, worst is the slowest', () => {
        const s = summariseResponseTimes([lead(DAY, 10 * MIN), lead(2 * DAY, 3 * HOUR), lead(3 * DAY, 40 * MIN), lead(4 * DAY, 90 * MIN), lead(5 * DAY, 5 * MIN)], NOW);
        expect(s.medianMs).toBe(40 * MIN);
        expect(s.worstMs).toBe(3 * HOUR);
        expect(s.withinPromise).toBe(4);
        expect(s.decided).toBe(5);
    });

    it('many: even count averages the two middle values', () => {
        const s = summariseResponseTimes([lead(DAY, 10 * MIN), lead(DAY, 20 * MIN), lead(DAY, 30 * MIN), lead(DAY, 60 * MIN)], NOW);
        expect(s.medianMs).toBe(25 * MIN);
    });

    it('unanswered and still inside its promise: waiting, not a miss', () => {
        const s = summariseResponseTimes([lead(30 * MIN, null), lead(DAY, 15 * MIN)], NOW);
        expect(s).toMatchObject({ total: 2, answered: 1, unanswered: 1, unansweredPastPromise: 0, waiting: 1, decided: 1, withinPromise: 1 });
        expect(s.oldestUnansweredMs).toBe(30 * MIN);
    });

    it('unanswered past its promise: a miss, and the oldest wait is reported', () => {
        const s = summariseResponseTimes([lead(5 * HOUR, null), lead(3 * HOUR, null), lead(DAY, 15 * MIN)], NOW);
        expect(s).toMatchObject({ unanswered: 2, unansweredPastPromise: 2, waiting: 0, decided: 3, withinPromise: 1 });
        expect(s.oldestUnansweredMs).toBe(5 * HOUR);
        // The slowest *answered* time does not pretend the unanswered ones are faster.
        expect(s.worstMs).toBe(15 * MIN);
    });

    it('no answered lead at all: no median, but the misses still count', () => {
        const s = summariseResponseTimes([lead(DAY, null)], NOW);
        expect(s).toMatchObject({ answered: 0, medianMs: null, worstMs: null, decided: 1, withinPromise: 0 });
    });

    it('boundary: exactly the window keeps the promise, a minute over breaks it', () => {
        const std = responseWindows.standard.minutes * MIN;
        expect(summariseResponseTimes([lead(DAY, std)], NOW).withinPromise).toBe(1);
        expect(summariseResponseTimes([lead(DAY, std + MIN)], NOW).withinPromise).toBe(0);
    });

    it('boundary: an unanswered lead exactly at its window is past it', () => {
        const std = responseWindows.standard.minutes * MIN;
        expect(summariseResponseTimes([lead(std - 1, null)], NOW).waiting).toBe(1);
        expect(summariseResponseTimes([lead(std, null)], NOW).unansweredPastPromise).toBe(1);
    });

    it('emergencies are judged against the emergency window', () => {
        const em = responseWindows.emergency.minutes * MIN;
        const s = summariseResponseTimes([lead(DAY, em, 'emergency'), lead(DAY, em + MIN, 'emergency'), lead(DAY, em + MIN, 'priority')], NOW);
        expect(s.withinPromise).toBe(2);
        expect(s.decided).toBe(3);
    });

    it('boundary: the trailing window includes exactly 30 days ago and nothing older', () => {
        const edge = RESPONSE_WINDOW_DAYS * DAY;
        const s = summariseResponseTimes([lead(edge, 10 * MIN), lead(edge + 1, 10 * MIN), lead(90 * DAY, null)], NOW);
        expect(s.total).toBe(1);
    });

    it('ignores leads from the future and clamps a response stamped before arrival', () => {
        const future = { created_at: new Date(NOW.getTime() + HOUR).toISOString(), first_response_at: null, priority: 'standard' as const };
        const skewed = lead(DAY, -5 * MIN);
        const s = summariseResponseTimes([future, skewed], NOW);
        expect(s.total).toBe(1);
        expect(s.medianMs).toBe(0);
    });

    it('a custom day window is honoured', () => {
        expect(summariseResponseTimes([lead(8 * DAY, MIN), lead(2 * DAY, MIN)], NOW, { days: 7 }).total).toBe(1);
    });
});

describe('formatDuration', () => {
    it('speaks like an owner, not a stopwatch', () => {
        expect(formatDuration(20_000)).toBe('under 1 min');
        expect(formatDuration(42 * MIN)).toBe('42 min');
        expect(formatDuration(2 * HOUR)).toBe('2 h');
        expect(formatDuration(3 * HOUR + 10 * MIN)).toBe('3 h 10 min');
        expect(formatDuration(2 * DAY + 5 * HOUR)).toBe('2 days 5 h');
        expect(formatDuration(DAY)).toBe('1 day');
    });
});
