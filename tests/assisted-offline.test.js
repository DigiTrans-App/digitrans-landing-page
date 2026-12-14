import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { onRequestGet, onRequestPost } from '../functions/api/intake.js';
import { setupSalesMeasurement } from '../assets/sales-attribution.js';
import { setupIntakeVerification } from '../assets/intake-verification.js';
import { testDatabase } from './d1-helper.js';

const local = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8');
const origin = 'https://www.digitranshq.com';
const bank = '/readiness-check/bank/';
const quick = '/get-started?intent=quickstart#intake';
const sample = { full_name:'Demo Reviewer', email:'reviewer@example.invalid', company:'Fictional Example' };
const env = { AWS_SES_REGION:'us-east-1', AWS_SES_ACCESS_KEY_ID:'fixture', AWS_SES_SECRET_ACCESS_KEY:'fixture',
  TURNSTILE_HOSTNAMES:'www.digitranshq.com', TURNSTILE_SITE_KEY:'mock-public', TURNSTILE_SECRET:'mock-private' };

// Extract actual page controls, run the navigation scripts with storage unavailable and
// inject only synthetic check and mail callbacks. No browser, network or real credentials.
async function page(route) {
  const location = new URL(route, origin);
  const html = local(location.pathname === bank ? 'readiness-check/bank/index.html' : 'get-started.html');
  const formMarkup = html.match(/<form[^>]*id="digitrust-intake"[^>]*>[\s\S]*?<\/form>/)[0];
  assert.match(formMarkup, /action="\/api\/intake" method="POST"/);
  const fields = {}, byId = {}, listeners = [];
  for (const [tag] of formMarkup.matchAll(/<(?:input|textarea|select|fieldset|button|p|div)\b[^>]*>/g)) {
    const get = name => tag.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'))?.[1] ?? null;
    const node = {getAttribute:get, checked:/\schecked\b/.test(tag), disabled:/\sdisabled\b/.test(tag),
      hidden:/\shidden\b/.test(tag), type:get('type'), value:get('value')||''};
    if (get('id')) byId[get('id')] = node;
    if (get('name')) fields[get('name')] = node;
    if (get('type') === 'submit') byId.submitButton = node;
  }
  assert.match(formMarkup, /name="consent"[^>]*required/);
  assert.equal(fields.consent.checked, false);
  assert.equal(fields.sales_measurement_consent.checked, false);
  if (fields.ad_measurement_consent) assert.equal(fields.ad_measurement_consent.checked, false);
  const form = byId['digitrust-intake'] = {elements:{namedItem:k=>fields[k]},
    querySelector:()=>byId.submitButton, addEventListener:(type,fn,capture)=>{if(type==='submit')capture?listeners.unshift(fn):listeners.push(fn);}};
  const document = {cookie:'', getElementById:key=>byId[key], querySelector:()=>null, querySelectorAll:()=>[]};
  let widget;
  const window = {location, navigator:{}, localStorage:{getItem:()=>null}, addEventListener:()=>{},
    sessionStorage:{getItem(){throw Error('unavailable');},setItem(){throw Error('unavailable');}},
    turnstile:{render(_container,cfg){widget=cfg;return 'fixture';},getResponse:()=> 'offline-token'},
    fetch:async url=>{assert.equal(url, '/api/intake');return onRequestGet({request:new Request(origin+url),env});}};
  runInNewContext(local('assets/site.js'),{window,document,URL,URLSearchParams});
  setupSalesMeasurement(window,document);
  await setupIntakeVerification(window,document);
  assert.equal(byId.submitButton.disabled, true);
  assert.equal(widget.action, 'intake');
  widget.callback();
  assert.equal(byId.submitButton.disabled, false);
  for (const [key,value] of Object.entries(sample)) fields[key].value = value;
  if (fields.vendor_claim) fields.vendor_claim.value = 'Fictional training claim';
  else {
    assert.match(formMarkup, /<option>Decision support<\/option>/);
    fields.workflow_type.value = 'Decision support';
    fields.business_goal.value = 'Review one fictional case';
    fields.review_experience.value = 'tried';
  }
  fields.consent.checked = true;
  return {fields,byId,async send({consent=true,verify=true,mail=true}={}){
    fields.consent.checked = consent;
    for (const fn of listeners) fn({preventDefault:()=>assert.fail('blocked in client')});
    const data = new URLSearchParams();
    for (const [key,f] of Object.entries(fields)) {
      if (f.disabled || (f.type==='checkbox' && !f.checked)) continue;
      if (key==='review_experience' && byId['sales-review'].disabled) continue;
      data.append(key,f.value);
    }
    data.set('cf-turnstile-response','offline-token');
    const messages = [];
    let checks=0;
    const request = new Request(origin+'/api/intake',{method:'POST',headers:{Origin:origin},body:data});
    const response=await onRequestPost({request,env:{...env,MEASUREMENT_DB:testDatabase()}},{
      verifyFetch:async (url,opts)=>{checks++;assert.equal(new URL(url).hostname,'challenges.cloudflare.com');
        assert.equal(opts.body.get('response'),'offline-token');return Response.json({success:verify,hostname:location.hostname,action:'intake'});},
      fetch:async(url,opts)=>{assert.equal(url,'https://email.us-east-1.amazonaws.com/v2/email/outbound-emails');
        messages.push(JSON.parse(opts.body)); return mail?Response.json({MessageId:'synthetic'}):Response.json({},{status:503});},
    });
    assert.equal(response.status,303);
    return {redirect:new URL(response.headers.get('Location')),messages,checks};
  }};
}

for(const [label,route] of [['bank',bank],['QuickStart',quick]]) {
  test(label+' without optional measurement reaches the single internal mailbox and expected receipt',async()=>{
    const p=await page(route);
    if (route===quick) assert.equal(p.byId['sales-review'].disabled,false);
    const {redirect,messages,checks}=await p.send();
    assert.equal(checks,1);
    assert.equal(messages.length,1);
    const [m]=messages;
    assert.deepEqual(m.Destination,{ToAddresses:['info@digitranshq.com']});
    assert.equal(m.FromEmailAddress,'forms@notify.digitranshq.com');
    assert.deepEqual(m.ReplyToAddresses,[sample.email]);
    assert.equal(m.EmailTags,undefined);
    const {Subject,Body}=m.Content.Simple;
    if (route===bank) {
      assert.equal(redirect.pathname,'/intake-thank-you/bank/');
      assert.equal(Subject.Data,'New DigiTrust Readiness Check Request');
      assert.ok(Body.Text.Data.includes(origin+quick));
      assert.ok(local('intake-thank-you/bank/index.html').includes('href="'+quick+'"'));
      assert.match(Body.Text.Data,/Fictional training claim/);
    } else {
      assert.equal(redirect.pathname,'/intake-thank-you/');
      assert.equal(Subject.Data,'New DigiTrust Onboarding or Engagement Request');
      assert.match(Body.Text.Data,/Intent: quickstart/);
      assert.match(Body.Text.Data,/Fictional review \(self-reported\): tried/);
    }
  });
  test(label+' without required consent never reaches verification or mail',async()=>{
    const {redirect,messages,checks}=await (await page(route)).send({consent:false});
    assert.equal(redirect.searchParams.get('status'),'invalid');
    assert.equal(checks,0);
    assert.equal(messages.length,0);
  });
  for(const status of ['verification-failed','delivery-unavailable']) {
    test(label+' preserves the chosen service on '+status+' retry with session storage denied',async()=>{
      const {redirect,messages,checks}=await (await page(route)).send({verify:status!=='verification-failed',mail:false});
      assert.equal(checks,1);
      assert.equal(messages.length,status==='verification-failed'?0:1);
      assert.equal(redirect.searchParams.get('status'),status);
      assert.equal(redirect.origin,origin);
      assert.equal(redirect.hash,'#intake');
      assert.doesNotMatch(redirect.href,/reviewer|example|fictional|token|@/i);
      const retry=await page(redirect);
      assert.equal(retry.fields.intent.value,route===quick?'quickstart':'readiness-check');
      assert.equal((await retry.send()).messages.length,1);
    });
  }
}

test('retry never copies duplicate or unexpected intent values', async()=>{
  for (const values of [['quickstart','quickstart'], ['quickstart','different'], ['private-value']]) {
    const data = new URLSearchParams();
    for(const v of values) data.append('intent', v);
    const request = new Request(origin+'/api/intake',{method:'POST',headers:{Origin:origin},body:data});
    const response=await onRequestPost({request,env},{fetch:()=>assert.fail('mail'),verifyFetch:()=>assert.fail('verify')});
    assert.equal(response.headers.get('Location'),origin+'/get-started?status=invalid#intake');
  }
});
