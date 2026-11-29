import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const { emergency } = JSON.parse(html.match(/id="fps-config">([\s\S]*?)<\/script>/)[1]);

// One request on an OS-assigned loopback port. Replace the storage boundary
// before importing the real handler; the child gets no DB/provider environment.
function post(payload, storageExit = 0) {
    const child = spawnSync('python3', ['-B', '-c', `
import http.client, json, sys, threading
from unittest.mock import patch
from subprocess import CompletedProcess
payload, code = json.load(sys.stdin)
with patch('subprocess.run', return_value=CompletedProcess([], code, '', 'mock storage')) as storage:
    from serve import PreviewServer, Handler
    with PreviewServer(('127.0.0.1', 0), Handler) as server:
        worker = threading.Thread(target=server.handle_request, daemon=True)
        worker.start()
        conn = http.client.HTTPConnection(*server.server_address, timeout=3)
        conn.request('POST', '/api/intake', json.dumps(payload), {'Content-Type': 'application/json'})
        response = conn.getresponse()
        body = json.load(response)
        conn.close()
        worker.join(3)
        storage.assert_called_once()
        print(json.dumps([response.status, body]))
`], { cwd: root, env: { PATH: process.env.PATH }, input: JSON.stringify([payload, storageExit]), encoding: 'utf8', timeout: 8000 });
    assert.equal(child.status, 0, child.error?.message || child.stderr);
    return JSON.parse(child.stdout.trim().split('\n').at(-1));
}

function assertSafety(message) {
    assert.ok(message.startsWith(emergency.guidance), message);
    assert.match(message, /^[^.]*call 911\./i);
    assert.doesNotMatch(message, /\b(?:minutes?|hours?|within)\b/i);
}

test('preview emergency divisions lead with the published 911/dispatch guidance, not a callback time', () => {
    for (const formDivision of [...emergency.divisions, 'tAcTiCaL dIsPaTcH']) {
        const [status, body] = post({ formDivision, refCode: 'TEST-EMERGENCY' });
        assert.equal(status, 200);
        assert.equal(body.priority, 'emergency');
        assert.match(body.message, /TEST-EMERGENCY/);
        assertSafety(body.message);
    }
});

test('preview routine quote keeps its acknowledgement; urgent notes alone are priority, not emergency', () => {
    for (const formNotes of ['', 'urgent', 'THREAT', 'immediate']) {
        const [status, body] = post({ formDivision: 'Patrol', formNotes, refCode: 'TEST-ROUTINE', formPhone: 'test-phone' });
        assert.equal(status, 200);
        assert.equal(body.priority, formNotes ? 'priority' : 'standard');
        assert.equal(body.message, 'Request received — dispatch reference TEST-ROUTINE. A commanding officer will contact test-phone within 2 hours.');
    }
});

test('preview candidate does not receive quote triage or emergency instructions', () => {
    const [status, body] = post({ type: 'candidate', formDivision: emergency.divisions[0], formNotes: 'urgent' });
    assert.equal(status, 200);
    assert.equal(body.type, 'candidate');
    assert.equal(body.priority, 'standard');
    assert.equal(body.message, 'Candidate application received and logged for command review.');
});

test('preview emergency storage failure leads with safety and admits nothing was recorded', () => {
    const [status, body] = post({ formDivision: 'Emergency Tactical Dispatch' }, 1);
    assert.equal(status, 503);
    assert.equal(body.ok, false);
    assert.equal(body.error, 'not_delivered');
    assert.match(body.message, /nothing was recorded/);
    assertSafety(body.message);
});
