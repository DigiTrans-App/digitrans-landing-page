import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { salesTags, withoutAdReference } from "../functions/_lib/sales-attribution.js";
import { setupSalesMeasurement } from "../assets/sales-attribution.js";
import { normalizeFormBody } from "../functions/api/intake.js";

const intake = { email:"Ada@Example.invalid", intent:"quickstart", salesConsent:true, reviewExperience:"tried", salesClickRef:"A_-.~a=" };
const paid = {source:"chatgpt", medium:"paid", campaign:"bank_reviewer_pilot"};
const request = new Request("https://www.digitranshq.com/api/intake");
const id = "4507ea25-71ee-443f-a0d4-f793cf69144b";
test("SES tags carry only consented values and round-trip the click reference, without clinical or financial material", async () => {
  const ref = "a".repeat(4090) + "._~=-";
  const tags = await salesTags({...intake,salesClickRef:ref,company:"private-name",businessGoal:"private-goal"},paid,request,id);
  const data = Object.fromEntries(tags.map(t=>[t.Name,t.Value]));
  assert.equal(data.dt_contact,createHash("sha256").update("ada@example.invalid").digest("hex"));
  assert.ok(tags.every(t=>/^[\w-]{1,256}$/.test(t.Value)));
  assert.equal(Buffer.from(Array.from({length:Number(data.dt_parts)},(_,i)=>data["dt_ref_"+i]).join(""),"base64url").toString(),ref);
  assert.doesNotMatch(JSON.stringify(tags),/private-name|private-goal|@/);
  assert.equal(data.dt_review,"tried");
});
test("separate opt-in, host, campaign and external work address restrict intake", async () => {
  for (const [i,s,r] of [[{...intake,salesConsent:false},paid,request],[intake,null,request],
    [intake,paid,new Request("https://preview.pages.dev/api/intake")],[{...intake,email:"info@digitranshq.com"},paid,request],
    [intake,{...paid,medium:"referral"},request],[{...intake,intent:"post-payment"},paid,request],
    [{...intake,intent:"readiness-check"},{source:"direct_or_unknown"},request]]) {
    assert.equal(await salesTags(i,s,r,id),null);
  }
  const back=await salesTags(intake,{source:"direct_or_unknown"},request,id);
  assert.ok(back.some(t=>t.Value==="returning"));
  assert.ok(!back.some(t=>t.Name.startsWith("dt_ref_")));
  assert.equal(withoutAdReference("https://www.digitranshq.com/?oppref=private&utm_source=chatgpt"),"https://www.digitranshq.com/?utm_source=chatgpt");
});
test("a click reference enters the sales form only on explicit permission",()=>{
  const fields={intent:{value:"quickstart"},sales_measurement_consent:{checked:false},sales_click_ref:{value:""}};
  let submit;
  const form={elements:{namedItem:n=>fields[n]},addEventListener:(k,cb)=>{if(k==="submit")submit=cb;}};
  const options={hidden:true,disabled:true},review={hidden:true,disabled:true};
  const doc={cookie:"__oppref=fallback",getElementById:n=>({"digitrust-intake":form,"sales-options":options,"sales-review":review})[n]};
  const win={location:new URL("https://www.digitranshq.com/get-started?oppref=real-looking-test"),navigator:{},localStorage:{getItem:()=>null}};
  setupSalesMeasurement(win,doc);
  submit(); assert.equal(fields.sales_click_ref.value,"");
  fields.sales_measurement_consent.checked=true; submit(); assert.equal(fields.sales_click_ref.value,"real-looking-test");
  win.navigator.globalPrivacyControl=true; submit(); assert.equal(fields.sales_click_ref.value,"");
  assert.equal(review.disabled,false);
  assert.equal(options.disabled,false);
});
test("normal QuickStart routes use the same accepted intake and an optional review answer",()=>{
  const demo=readFileSync(new URL("../evidence-assistant/index.html",import.meta.url),"utf8");
  assert.match(demo,/href="\/get-started\?intent=quickstart#intake"/);
  const params=new URLSearchParams({full_name:"Example Reviewer",email:"person@example.invalid",company:"Fictional",
    workflow_type:"Other",intent:"quickstart",consent:"Agreed",review_experience:"tried",sales_click_ref:"abc"});
  assert.equal(normalizeFormBody(params).salesClickRef,"");
  params.set("sales_measurement_consent","Agreed");
  assert.equal(normalizeFormBody(params).salesClickRef,"abc");
  params.set("review_experience","unknown-input");
  assert.equal(normalizeFormBody(params),null);
});
