import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsPhone, displayFromE164, phoneFact, isPublishableE164 } from '../src/lib/dispatch-phone.mjs';
import { site } from '../src/data/site.mjs';

test('the usual ways of typing a US number all normalise to the same E.164', () => {
    for (const input of ['(210) 422-9994', '210-422-9994', '210.422.9994', '2104229994', '+1 210 422 9994', '1 (210) 422-9994', ' +12104229994 ']) {
        assert.equal(normalizeUsPhone(input), '+12104229994', input);
    }
});

test('extensions, letters, wrong lengths and misplaced + are rejected', () => {
    for (const input of ['', '   ', '422-9994', '210422999', '21042299941', '210-422-9994 ext 2', '210-422-9994 x2', '210-422-9994#2',
        '210-CALL-NOW', '210+4229994', '++12104229994', '+44 20 7946 0958', null, undefined, 2104229994]) {
        assert.equal(normalizeUsPhone(input), null, String(input));
    }
});

test('area codes and exchanges starting 0 or 1 are not dialable', () => {
    assert.equal(normalizeUsPhone('010-422-9994'), null);
    assert.equal(normalizeUsPhone('110-422-9994'), null);
    assert.equal(normalizeUsPhone('210-022-9994'), null);
    assert.equal(normalizeUsPhone('210-122-9994'), null);
});

test('the NANPA fictitious range 555-0100..0199 is never publishable', () => {
    assert.equal(normalizeUsPhone('(512) 555-0199'), null);
    assert.equal(normalizeUsPhone('(512) 555-0100'), null);
    // Outside the reserved block, 555 exchanges are ordinary numbers.
    assert.equal(normalizeUsPhone('(512) 555-0200'), '+15125550200');
    assert.equal(isPublishableE164('+15125550150'), false);
});

test('display and fact are derived from E.164 alone', () => {
    assert.equal(displayFromE164('+12104229994'), '(210) 422-9994');
    assert.deepEqual(phoneFact('+12104229994'), { display: '(210) 422-9994', e164: '+12104229994', placeholder: false });
    assert.throws(() => displayFromE164('+15125550199'));
    assert.throws(() => displayFromE164('2104229994'));
});

test('the committed seed in src/data/site.mjs obeys the same rule and format', () => {
    assert.equal(site.phone.placeholder, false);
    assert.deepEqual(phoneFact(site.phone.e164), site.phone);
});
