// No server, real accounts or network: Chromium requests are fulfilled from the public tree.
// Run from the repo root with Node 22 and app's installed Playwright.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from '../app/node_modules/playwright/index.mjs';
import handler from '../api/intake.mjs';
import {makeReq, makeRes, stubFetch, withEnv} from '../tests/helpers/http.mjs';
import {site} from '../src/data/site.mjs';
import {aerial} from '../src/data/aerial.mjs';
const origin = 'http://127.0.0.1:5050';
const env = withEnv({VERCEL_ENV:'preview', SUPABASE_URL:'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY:'fixture'});
let saved=[];
const fake = stubFetch((url,init) => {
    if (url.endsWith('/rpc/intake_gate')) return {json:{allowed:true}};
    if (url.includes('/client_quotes')) {const row=JSON.parse(init.body); saved.push(row); return {json:[{...row,id:'fixture'}]};}
    if (url.includes('/notifications')) return {json:[]};
    throw Error('Unexpected backend request');
});
const policy=JSON.parse(await readFile('vercel.json','utf8')).headers.find(r=>r.source==='/(.*)').headers;
const browser=await chromium.launch();
try {
    const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
    let offline=true, replies=[];
    await page.route('**/*',async route=>{
        const u=new URL(route.request().url());
        if (u.origin!==origin) return route.abort();
        if (u.pathname==='/api/intake') {
            if (offline) return route.abort('internetdisconnected');
            const res=makeRes(); await handler(makeReq({body:route.request().postDataJSON()}),res);
            replies.push(res.body); return route.fulfill({status:res.statusCode,json:res.body});
        }
        const p=u.pathname==='/'?'index.html':u.pathname.slice(1);
        // Mirror .vercelignore: src/data and src/lib are published (the API and browser import them).
        if (!/^(index\.html$|(assets|js|css|src\/data|src\/lib)\/)/.test(p)||p.includes('..')) return route.abort();
        try {return await route.fulfill({path:p,headers:Object.fromEntries(policy.map(h=>[h.key,h.value])),...(p.endsWith('.mjs')?{contentType:'text/javascript'}:{})});} catch {return route.abort();}
    });
    await page.goto(origin+'/?service='+encodeURIComponent(aerial.inquiry.service));
    await page.locator('[data-quiz-step="environment"]').first().click();
    await page.getByRole('button',{name:/Immediate Known Threat/i}).click();
    assert.match(await page.locator('#quizDanger').innerText(),/911/);
    await page.locator('[data-action="apply-assessment"]').click();
    // The assessment answered the service question, so the guided form opens on step 2.
    assert.equal(await page.locator('[data-step="details"]').isVisible(),true,'assessment hand-off skips the service step');
    for(const [id,value] of Object.entries({formLocation:'Fixture site',formSchedule:'Test window'})) await page.locator('#'+id).fill(value);
    await page.locator('[data-step="details"] [data-action="step-next"]').click();
    for(const [id,value] of Object.entries({formName:'Local rehearsal',formPhone:'5125550100',formEmail:'local@example.invalid'})) await page.locator('#'+id).fill(value);
    const submit=page.locator('#securityQuoteForm [type=submit]'), status=page.locator('#formStatus');
    await submit.click(); await status.filter({hasText:/could not/i}).waitFor();
    const fail=await status.innerText(); assert.match(fail,/^[^.]*911/,'offline emergency response leads with 911'); assert.equal(fail.includes(site.phone.display), !site.phone.placeholder, 'names the dispatch line only once it is verified');
    assert.equal(await page.locator('#formName').inputValue(),'Local rehearsal');
    offline=false; await submit.click(); await status.filter({hasText:/TX-FPS-/}).waitFor();
    assert.equal(saved.length,1); assert.equal(replies[0].priority,'emergency'); assert.equal(replies[0].delivery.skipped.pushAlerted,'non_production_env');
    const success=await status.innerText(); assert.match(success,/^[^.]*911/,'aerial context cannot override emergency guidance'); assert.ok(success.includes(replies[0].refCode));
    assert.equal(await page.locator('#formName').inputValue(),'');
    console.log('PASS mobile assessment → 911 → emergency form → offline retry → real preview handler with mocked storage → 911 and same reference; no provider traffic.');
} finally {await browser.close(); fake.restore(); env.restore();}
