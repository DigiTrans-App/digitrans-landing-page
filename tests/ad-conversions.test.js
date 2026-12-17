import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CONSENT_KEY, ACTION_CONSENT, RECEIPT_COOKIE, PIXEL_ID, setupAdConversions } from "../assets/ad-conversions.js";

const NOW = 1794750000000;
const ID = "12345678-1234-4123-8123-123456789abc";
function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}
function browser({ receipt = `${ID}.${NOW}`, consent = true, path = "/intake-thank-you/", pageId } = {}) {
  const cookies = new Map(receipt ? [[RECEIPT_COOKIE, receipt]] : []);
  const scripts = []; const requests = []; const listeners = {};
  const choice = { checked: false, disabled: false, dataset: { adLandingPage: pageId }, addEventListener: (name, fn) => { listeners[name] = fn; } };
  if (pageId && pageId !== "homepage") choice.form = { addEventListener: choice.addEventListener };
  const status = { textContent: "" };
  const win = {
    location: new URL(`https://www.digitranshq.com${path}`), navigator: {}, localStorage: storage(), sessionStorage: storage(),
    addEventListener: choice.addEventListener,
    fetch: async (...args) => { requests.push(args); return Response.json({ ad_measurement_allowed: true }); },
  };
  if (consent) win.sessionStorage.setItem(CONSENT_KEY, consent === true ? ACTION_CONSENT : consent);
  const doc = {
    get cookie() { return [...cookies].map(([key, value]) => `${key}=${value}`).join("; "); },
    set cookie(value) { const [pair] = value.split(";"); const index = pair.indexOf("="); const key = pair.slice(0, index); if (value.includes("Max-Age=0")) cookies.delete(key); else cookies.set(key, pair.slice(index + 1)); },
    addEventListener: choice.addEventListener,
    head: { appendChild: (node) => { scripts.push(node); queueMicrotask(node.onload); } }, createElement: () => ({}),
    getElementById: (id) => id === "ad_measurement_consent" && pageId ? choice : id === "ad-measurement-status" ? status : null,
  };
  return { win, doc, scripts, requests, choice, listeners, cookies, status };
}

test("only a fresh accepted receipt plus consent emits one lead with an event ID and no form values", async () => {
  const b = browser();
  assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, true);
  assert.equal(b.scripts.length, 1);
  assert.equal(b.scripts[0].src, "https://bzrcdn.openai.com/sdk/oaiq.min.js");
  assert.deepEqual(b.win.oaiq.q.map((args) => [...args]), [
    ["consent", true], ["init", { pixelId: PIXEL_ID }],
    ["measure", "lead_created", { type: "customer_action" }, { event_id: ID, opt_out: true }],
  ]);
  assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, false);
  assert.equal(b.win.oaiq.q.filter((args) => args[0] === "measure").length, 1);
});

test("direct, malformed, expired, future, and unconsented visits never load the SDK or create leads", async () => {
  for (const options of [{ receipt: "" }, { receipt: "forged" }, { receipt: `${ID}.${NOW - 120001}` }, { receipt: `${ID}.${NOW + 1}` }, { consent: false }]) {
    const b = browser(options);
    assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, false);
    assert.equal(b.scripts.length, 0); assert.equal(b.requests.length, 0);
  }
});

test("internal, automated, privacy-signaled and preview browsers do not contact the Pixel", async () => {
  for (const change of [
    (b) => { b.win.navigator.globalPrivacyControl = true; },
    (b) => { b.win.navigator.doNotTrack = "1"; },
    (b) => { b.win.doNotTrack = "1"; },
    (b) => { b.win.navigator.webdriver = true; },
    (b) => { b.win.location.hash = "#analytics=off"; },
    (b) => b.win.localStorage.setItem("digitrust_measurement_excluded", "1"),
    (b) => { b.win.location.hostname = "preview.digitranshq.pages.dev"; },
  ]) {
    for (const options of [{}, { path: "/", pageId: "homepage" }]) {
      const b = browser(options); change(b);
      assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, false);
      assert.equal(b.scripts.length, 0); assert.equal(b.requests.length, 0);
    }
  }
});

test("regional denial and unavailable checks fail closed without blocking the page", async () => {
  for (const fetch of [async () => Response.json({ ad_measurement_allowed: false }), async () => { throw new Error("offline"); }]) {
    for (const options of [{}, { path: "/", pageId: "homepage" }]) {
      const b = browser(options); b.win.fetch = fetch;
      assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, false);
      assert.equal(b.scripts.length, 0);
    }
  }
});

test("revocation while the regional check is pending prevents script loading", async () => {
  for (const options of [{}, { path: "/", pageId: "homepage" }]) {
    const b = browser(options); let resolve;
    b.win.fetch = () => new Promise((done) => { resolve = done; });
    const state = setupAdConversions(b.win, b.doc, () => NOW);
    state.revoke(); resolve(Response.json({ ad_measurement_allowed: true }));
    assert.equal(await state.result, false); assert.equal(b.scripts.length, 0);
  }
});

test("the landing checkbox grants and revokes measurement without repeating the view", async () => {
  const b = browser({ path: "/readiness-check/", pageId: "readiness-check", consent: false, receipt: "" });
  const state = setupAdConversions(b.win, b.doc, () => NOW);
  await state.result;
  assert.equal(b.choice.checked, false); assert.equal(b.scripts.length, 0); assert.equal(b.requests.length, 0);
  b.choice.checked = true; b.listeners.change({ isTrusted: true }); b.listeners.change({ isTrusted: true }); await new Promise((done) => setImmediate(done));
  assert.equal(b.scripts.length, 1); assert.equal(b.win.sessionStorage.getItem(CONSENT_KEY), ACTION_CONSENT);
  b.choice.checked = false; b.listeners.change({ isTrusted: true });
  assert.equal(b.win.sessionStorage.getItem(CONSENT_KEY), null);
  assert.deepEqual([...b.win.oaiq.q.at(-1)], ["consent", false]);
  b.choice.checked = true; b.listeners.change({ isTrusted: true }); await new Promise((done) => setImmediate(done));
  assert.equal(b.scripts.length, 1);
  assert.deepEqual([...b.win.oaiq.q.at(-1)], ["consent", true]);
  assert.deepEqual(b.win.oaiq.q.filter((args) => args[0] === "measure").map((args) => args[1]), ["page_viewed"]);
});

test("each deployed landing template queues a single view with only its fixed page label", async () => {
  for (const [file, path, pageId] of [
    ["index.html", "/?utm_source=chatgpt", "homepage"],
    ["readiness-check/index.html", "/readiness-check/", "readiness-check"],
    ["readiness-check/bank/index.html", "/readiness-check/?utm_campaign=bank_reviewer_pilot", "bank-claim-review"],
    ["readiness-check/bank/index.html", "/readiness-check/bank/", "bank-claim-review"],
  ]) {
    const html = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.equal(html.match(/src="\/assets\/ad-conversions\.js[^"]*"/g)?.length, 1);
    const input = html.match(/<input\b[^>]*id="ad_measurement_consent"[^>]*>/)?.[0] || "";
    assert.ok(input.includes(`data-ad-landing-page="${pageId}"`));
    assert.doesNotMatch(input, /\b(?:checked|required)\b/);
    assert.equal(html.match(/id="ad_measurement_consent"/g)?.length, 1);
    assert.ok(html.indexOf(input) < html.indexOf(pageId === "homepage" ? "<aside " : "<form "));
    assert.match(html, /data-ad-example="sample"/);
    if (pageId !== "homepage") {
      assert.match(input, /form="digitrust-intake"/);
      assert.match(input, /name="ad_measurement_consent" value="Agreed"/);
    }
    const b = browser({ path, pageId, receipt: "" });
    assert.equal(await setupAdConversions(b.win, b.doc).result, true);
    assert.equal(b.scripts.length, 1);
    assert.deepEqual(b.win.oaiq.q.map((args) => [...args]), [
      ["consent", true], ["init", { pixelId: PIXEL_ID }],
      ["measure", "page_viewed", { type: "contents", contents: [{ id: pageId, content_type: "page" }] }, { opt_out: true }],
    ]);
  }
});

test("request-only consent still covers a fresh receipt and cannot enable page views", async () => {
  const landing = browser({ path: "/", pageId: "homepage", consent: "granted" });
  assert.equal(await setupAdConversions(landing.win, landing.doc).result, false);
  assert.equal(landing.choice.checked, false);
  assert.equal(landing.requests.length, 0);
  assert.equal(landing.scripts.length, 0);
  const receipt = browser({ consent: "granted" });
  assert.equal(await setupAdConversions(receipt.win, receipt.doc, () => NOW).result, true);
  assert.equal(receipt.win.oaiq.q.at(-1)[1], "lead_created");
});

test("the bank receipt reports the existing event once, only with consent and a fresh receipt", async () => {
  for (const [options, expected] of [[{}, true], [{ consent: false }, false], [{ receipt: "" }, false]]) {
    const b = browser({ path: "/intake-thank-you/bank/", ...options });
    assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, expected);
    assert.equal(await setupAdConversions(b.win, b.doc, () => NOW).result, false);
    const measures = b.win.oaiq?.q.filter((args) => args[0] === "measure") || [];
    assert.equal(measures.length, Number(expected));
    if (expected) assert.equal(measures[0][1], "lead_created");
  }
});

const tick = () => new Promise((done) => setImmediate(done));
const input = (b, name, value, isTrusted = true) => b.listeners.input({ isTrusted, target: { name, value } });
const click = (b, adExample, isTrusted = true, defaultPrevented = false) => b.listeners.click({
  isTrusted, defaultPrevented, target: { closest: () => ({ dataset: { adExample } }) },
});
const events = (b) => (b.win.oaiq?.q || []).filter((args) => args[0] === "measure").map((args) => [...args]);

test("old landing grants do not authorize an expanded scope and still cover a pending receipt", async () => {
  const b = browser({ pageId: "readiness-check", path: "/readiness-check/", consent: "landing-and-request" });
  assert.equal(await setupAdConversions(b.win, b.doc).result, false);
  assert.equal(b.choice.checked, false);
  input(b, "email", "example@example.invalid");
  click(b, "demo");
  assert.equal(b.requests.length, 0);
  b.choice.checked = true;
  b.listeners.change({ isTrusted: true });
  await tick();
  input(b, "company", "Example");
  await tick();
  assert.deepEqual(events(b).map((e) => e[1]), ["page_viewed"]);
  const receipt = browser({ consent: "landing-and-request" });
  assert.equal(await setupAdConversions(receipt.win, receipt.doc, () => NOW).result, true);
  assert.equal(events(receipt)[0][1], "lead_created");
});

test("only genuine clicks and the first real edit produce fixed opt-out events on either form", async () => {
  for (const pageId of ["bank-claim-review", "readiness-check"]) {
    const b = browser({ pageId, path: "/readiness-check/", receipt: "" });
    assert.equal(await setupAdConversions(b.win, b.doc).result, true);
    for (const name of ["consent", "ad_measurement_consent", "sales_measurement_consent", "utm_campaign", "website_check"]) {
      input(b, name, "Agreed");
    }
    input(b, "email", "  ");
    input(b, "email", "example@example.invalid", false);
    click(b, "demo", false);
    click(b, "sample", true, true);
    click(b, "unexpected");
    await tick();
    assert.equal(events(b).length, 1);
    input(b, pageId === "bank-claim-review" ? "vendor_claim" : "workflow_type", "Fictional review");
    input(b, "email", "example@example.invalid");
    for (const action of ["demo", "demo", "sample", "sample"]) click(b, action);
    await tick();
    assert.deepEqual(events(b).slice(1), ["review_form_started", "demo_link_clicked", "sample_link_clicked"]
      .map((name) => ["measure", "custom", { type: "custom" }, { custom_event_name: name, opt_out: true }]));
  }
});

test("a blocked SDK never reports a view or active status and a fresh opt-in can retry", async () => {
  const b = browser({ pageId: "homepage", path: "/" });
  const success = b.doc.head.appendChild;
  b.doc.head.appendChild = (node) => queueMicrotask(node.onerror);
  const state = setupAdConversions(b.win, b.doc);
  assert.equal(await state.result, false);
  assert.match(b.status.textContent, /unavailable/);
  click(b, "demo");
  await tick();
  assert.deepEqual(events(b), []);
  state.revoke();
  b.doc.head.appendChild = success;
  b.choice.checked = true;
  b.listeners.change({ isTrusted: true });
  await tick();
  assert.equal(events(b).length, 1);
  assert.match(b.status.textContent, /is on/);
});

test("withdrawal while the SDK loads discards all pending actions and later clicks", async () => {
  const b = browser({ pageId: "bank-claim-review", path: "/readiness-check/bank/" });
  b.doc.head.appendChild = (node) => b.scripts.push(node);
  const state = setupAdConversions(b.win, b.doc);
  await tick();
  assert.doesNotMatch(b.status.textContent, /is on/);
  input(b, "vendor_claim", "Fictional");
  click(b, "demo");
  b.listeners.reset();
  b.scripts[0].onload();
  assert.equal(await state.result, false);
  click(b, "sample");
  await tick();
  assert.deepEqual(events(b), []);
  assert.equal(b.choice.checked, false);
  assert.equal(b.win.sessionStorage.getItem(CONSENT_KEY), null);
});

test("back navigation respects withdrawal on the privacy page", async () => {
  const b = browser({ pageId: "homepage", path: "/" });
  await setupAdConversions(b.win, b.doc).result;
  b.win.sessionStorage.removeItem(CONSENT_KEY);
  b.listeners.pageshow({ persisted: true });
  click(b, "sample");
  await tick();
  assert.equal(b.choice.checked, false);
  assert.deepEqual([...b.win.oaiq.q.at(-1)], ["consent", false]);
  assert.deepEqual(events(b).map((e) => e[1]), ["page_viewed"]);
});

test("untrusted grants and blocked storage cannot initialize measurement", async () => {
  const b = browser({ pageId: "homepage", path: "/", consent: false });
  await setupAdConversions(b.win, b.doc).result;
  b.choice.checked = true;
  b.listeners.change({ isTrusted: false });
  assert.equal(b.choice.checked, false);
  b.win.sessionStorage.setItem = () => { throw Error("blocked"); };
  b.choice.checked = true;
  b.listeners.change({ isTrusted: true });
  assert.match(b.status.textContent, /cannot save/);
  assert.equal(b.choice.checked, false);
  assert.equal(b.requests.length, 0);
});

test("internal exclusion set in another tab stops an opted-in page", async () => {
  const b = browser({ pageId: "homepage", path: "/" });
  await setupAdConversions(b.win, b.doc).result;
  b.win.localStorage.setItem("digitrust_measurement_excluded", "1");
  b.listeners.storage({ key: "digitrust_measurement_excluded" });
  click(b, "demo");
  await tick();
  assert.equal(b.choice.disabled, true);
  assert.equal(b.choice.checked, false);
  assert.equal(b.win.sessionStorage.getItem(CONSENT_KEY), null);
  assert.deepEqual([...b.win.oaiq.q.at(-1)], ["consent", false]);
  assert.deepEqual(events(b).map((e) => e[1]), ["page_viewed"]);
});


function inquiryFixture(intent = "engagement-guidance") {
  const b = browser({ path: "/get-started", receipt: "", consent: false });
  b.choice.form = {
    addEventListener: b.choice.addEventListener,
    elements: { namedItem: () => ({ value: intent }) },
  };
  b.box = { hidden: true };
  b.doc.getElementById = id => id === "inquiry-ad-choice" ? b.choice : id === "inquiry-measurement" ? b.box : null;
  return b;
}

test("general inquiries report only a scoped accepted receipt once, without loading the Pixel on the form", async () => {
  const html = readFileSync(new URL("../get-started.html", import.meta.url), "utf8");
  const input = html.match(/<input id="inquiry-ad-choice"[^>]+>/)[0];
  assert.match(input, /form="digitrust-intake".*name="ad_measurement_consent".*disabled/);
  assert.doesNotMatch(input, /checked|required/);
  const b = inquiryFixture();
  assert.equal(await setupAdConversions(b.win, b.doc).result, false);
  assert.equal(b.box.hidden, false);
  assert.equal(b.choice.checked, false);
  b.choice.checked = true;
  b.listeners.submit({ isTrusted: true });
  assert.equal(b.scripts.length + b.requests.length, 0);
  const receipt = browser({ receipt: `inquiry.${ID}.${NOW}`, consent: false });
  receipt.win.sessionStorage = b.win.sessionStorage;
  assert.equal(await setupAdConversions(receipt.win, receipt.doc, () => NOW).result, true);
  assert.deepEqual([...receipt.win.oaiq.q.at(-1)], ["measure", "lead_created", { type: "customer_action" }, { event_id: ID, opt_out: true }]);
  receipt.cookies.set(RECEIPT_COOKIE, `inquiry.${ID}.${NOW}`);
  assert.equal(await setupAdConversions(receipt.win, receipt.doc, () => NOW).result, false);
  assert.equal(receipt.win.oaiq.q.filter(args => args[0] === "measure").length, 1);
});

test("landing consent cannot authorize an inquiry and unrelated intents stay disabled", async () => {
  for (const intent of ["assisted-onboarding", "quickstart", "enterprise-pilot", "post-payment"]) {
    const b = inquiryFixture(intent);
    await setupAdConversions(b.win, b.doc).result;
    assert.equal(b.choice.disabled, true);
    assert.equal(b.box.hidden, true);
  }
  for (const state of ["unchecked", "untrusted", "withdrawn", "GPC"]) {
    const b = inquiryFixture();
    b.win.sessionStorage.setItem(CONSENT_KEY, ACTION_CONSENT);
    const setup = setupAdConversions(b.win, b.doc);
    b.choice.checked = state !== "unchecked";
    if (state === "GPC") b.win.navigator.globalPrivacyControl = true;
    b.listeners.submit({ isTrusted: state !== "untrusted" });
    if (state === "withdrawn") setup.revoke();
    const receipt = browser({ receipt: `inquiry.${ID}.${NOW}` });
    receipt.win.sessionStorage = b.win.sessionStorage;
    assert.equal(await setupAdConversions(receipt.win, receipt.doc, () => NOW).result, false);
    assert.equal(receipt.scripts.length, 0);
  }
});

test("the dedicated assessment form requires a new opt-in before reporting an accepted request", async () => {
  const html = readFileSync(new URL("../agent-assessment/index.html", import.meta.url), "utf8");
  assert.match(html, /value="agent-assessment" data-fixed-intent="true"/);
  assert.match(html, /id="inquiry-ad-choice"[^>]*form="digitrust-intake"[^>]*disabled/);
  assert.doesNotMatch(html, /\$\s*\d|priceCurrency|name="sales_measurement_consent"/);
  for (const optedIn of [false, true]) {
    const b = inquiryFixture("agent-assessment");
    b.win.location = new URL("https://www.digitranshq.com/agent-assessment/");
    b.win.sessionStorage.setItem(CONSENT_KEY, ACTION_CONSENT);
    await setupAdConversions(b.win, b.doc).result;
    assert.equal(b.choice.disabled, false);
    assert.equal(b.choice.checked, false);
    b.choice.checked = optedIn;
    b.listeners.submit({ isTrusted: true });
    assert.equal(b.scripts.length, 0);
    const receipt = browser({ receipt: `inquiry.${ID}.${NOW}` });
    receipt.win.sessionStorage = b.win.sessionStorage;
    assert.equal(await setupAdConversions(receipt.win, receipt.doc, () => NOW).result, optedIn);
  }
});
