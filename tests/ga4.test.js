import assert from "node:assert/strict";
import test from "node:test";
import { attribution, controller, publicPath } from "../assets/ga4-consent.js";
import { ORIGIN, TAG, publish, recordOnePagerDownload } from "../assets/ga4-frame.js";

const receipt = "__Host-dt_ga4_lead";
const frameOrigin = "https://digitranshq.com";
const consent = "__Host-dt_ga4_consent";
const token = "01ad3e8b-57ce-4c25-b671-932efaa65de7";
const secret = "private-company-and-person";
const thankYou = "/intake-thank-you/";
const bankForm = "/readiness-check/bank/";
const bankReceipt = "/intake-thank-you/bank/";
const view = { type: "digitrans-marketing-view", page: thankYou,
  source: "openai_community", medium: "referral", campaign: "none", lead: false };

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

function browser(path = "/") {
  const cookies = new Map();
  const requests = [], frames = [], messages = [], events = new Map();
  const win = {
    location: new URL(path, ORIGIN),
    navigator: {},
    localStorage: storage(), sessionStorage: storage(),
    addEventListener: (name, listener) => events.set(name, listener),
    setTimeout: callback => callback(),
    async fetch(url, options) {
      requests.push({ url, options });
      return Response.json({ ad_measurement_allowed: true });
    },
    document: {
      referrer: "",
      get cookie() { return [...cookies].map(([name, value]) => name + "=" + value).join("; "); },
      set cookie(line) {
        const [pair, ...options] = line.split("; ");
        const [name, value] = pair.split("=");
        if (options.includes("Max-Age=0")) cookies.delete(name);
        else cookies.set(name, value);
      },
      createElement(name) {
        assert.equal(name, "iframe");
        return {
          contentWindow: { postMessage: (payload, origin) => messages.push({ payload, origin }) },
          addEventListener(event, callback) { assert.equal(event, "load"); this.load = callback; },
          remove() { this.removed = true; },
        };
      },
      body: { append: el => frames.push(el) },
    },
  };
  return { win, cookies, requests, frames, messages, events };
}

test("only canonical public pages and fixed attribution categories reach the frame", () => {
  for (const [path, expected] of [
    ["/get-started.html?email=" + secret + "#private", "/get-started"],
    [bankForm, bankForm], [bankReceipt, bankReceipt], ["/readiness-check/", "/readiness-check/"],
    ["/pricing/index.html", "/pricing/"], ["/government/?reference=" + secret, "/government/"],
    ["/workspace/" + secret, null], ["/evidence/" + secret, null],
    ["/api/intake", null], ["/analytics-frame/", null], ["https://preview.example/pricing/", null],
    ["https://app.digitranshq.com/", null],
  ]) assert.equal(publicPath(new URL(path, ORIGIN)), expected, path);
  assert.equal(publicPath(new URL("/readiness-check/?utm_campaign=bank_reviewer_pilot", ORIGIN), ORIGIN + bankForm), bankForm);
  assert.equal(publicPath(new URL("/readiness-check/", ORIGIN), "https://example.org" + bankForm), "/readiness-check/");
  const { win } = browser("/?name=" + secret + "&utm_source=" + secret + "&utm_medium=" + secret + "&utm_campaign=" + secret);
  win.document.referrer = "https://community.openai.com/t/" + secret;
  assert.deepEqual(attribution(win), { source: "other", medium: "other", campaign: "other" });
  win.location.search = "?email=" + secret;
  assert.deepEqual(attribution(win), { source: "openai_community", medium: "referral", campaign: "none" });
  win.sessionStorage.setItem("digitrust_measurement_session", JSON.stringify({
    lastSeen: 90, startedAt: 80, source: secret, medium: secret, campaign: secret, email: secret,
  }));
  assert.deepEqual(attribution(win, 100), { source: "other", medium: "other", campaign: "other" });
  assert.deepEqual(attribution(win, 86400100), { source: "openai_community", medium: "referral", campaign: "none" });
});

test("the SupplierOne invitation keeps its GA4 campaign from the bank form through the receipt", () => {
  const { win } = browser(bankForm + "?utm_source=supplierone&utm_medium=referral&utm_campaign=financial-services");
  const campaign = attribution(win);
  assert.deepEqual(campaign, { source: "supplierone", medium: "referral", campaign: "financial-services" });
  win.sessionStorage.setItem("digitrust_measurement_session", JSON.stringify({ ...campaign, startedAt: 100, lastSeen: 101 }));
  const frameWindow = { document: { createElement: () => ({}), head: { append() {} } } };
  for (const page of [bankForm, bankReceipt]) {
    if (page === bankReceipt) win.location = new URL(page, ORIGIN);
    assert.ok(publish(frameWindow, { type: view.type, page, ...attribution(win, 102), lead: page === bankReceipt }));
    const events = frameWindow.dataLayer.filter(command => command[0] === "event");
    assert.deepEqual(events.map(command => command[1]), page === bankReceipt ? ["page_view", "generate_lead"] : ["page_view"]);
    for (const [, , params] of events) {
      assert.equal(params.page_location, ORIGIN + page);
      assert.equal(params.campaign_source, "supplierone");
      assert.equal(params.campaign_medium, "referral");
      assert.equal(params.campaign_name, "financial-services");
    }
  }
});

test("consent and an affirmative first-party check are required, and withdrawal stops collection", async () => {
  const { win, cookies, requests, frames, messages, events } = browser();
  const manager = controller(win, "/");
  await manager.sync();
  manager.choose("no");
  assert.deepEqual([requests.length, frames.length], [0, 0]);
  manager.choose("yes");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], { url: "/api/intake", options: {
    cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
  } });
  assert.equal(frames.length, 1);
  const [frame] = frames;
  assert.equal(frame.src, frameOrigin + "/analytics-frame/");
  assert.notEqual(new URL(frame.src).origin, ORIGIN);
  assert.equal(frame.referrerPolicy, "no-referrer");
  frame.load();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].payload.lead, false);
  await events.get("pageshow")();
  assert.equal(frames.length, 1);
  for (const name of ["_ga", "_ga_ECV633X97Y", receipt]) cookies.set(name, "test");
  manager.choose("no");
  assert.equal(frame.removed, true);
  assert.deepEqual(messages[1], { payload: { type: "digitrans-marketing-stop" }, origin: frameOrigin });
  assert.deepEqual([...cookies.keys()], [consent]);
  frame.load();
  assert.equal(messages.length, 2);
  for (const modify of [
    w => { w.navigator.globalPrivacyControl = true; }, w => { w.navigator.doNotTrack = "1"; },
    w => { w.navigator.webdriver = true; }, w => { w.location.hash = "#analytics=off"; },
    w => { w.localStorage.setItem("digitrust_measurement_excluded", "1"); },
  ]) {
    const b = browser();
    b.cookies.set(consent, "yes");
    modify(b.win);
    await controller(b.win, "/").sync();
    assert.deepEqual([b.requests.length, b.frames.length], [0, 0]);
  }
  for (const response of [Response.json({ ad_measurement_allowed: false }), new Response(null, { status: 503 }), new Response("invalid")]) {
    const b = browser();
    b.cookies.set(consent, "yes");
    b.win.fetch = async () => response;
    await controller(b.win, "/").sync();
    assert.equal(b.frames.length, 0);
  }
});

test("a delayed edge response cannot resume tracking after the visitor declines", async () => {
  const { win, cookies, frames } = browser();
  cookies.set(consent, "yes");
  let complete;
  win.fetch = () => new Promise(resolve => { complete = resolve; });
  const manager = controller(win, "/");
  const pending = manager.sync();
  manager.choose("no");
  complete(Response.json({ ad_measurement_allowed: true }));
  await pending;
  assert.equal(frames.length, 0);
});

test("receipt pages send one lead only when the accepted-inquiry receipt can be consumed", async () => {
  const b = browser("/intake-thank-you/bank/?company=" + secret);
  b.cookies.set(consent, "yes");
  b.cookies.set(receipt, token);
  b.win.document.referrer = "https://community.openai.com/t/" + secret;
  b.win.navigator.locks = { request: async (_name, callback) => callback() };
  async function visit() {
    await controller(b.win, publicPath(b.win.location)).sync();
    b.frames.at(-1).load();
    return b.messages.at(-1);
  }
  const first = await visit();
  assert.deepEqual(first, { payload: { ...view, page: bankReceipt, lead: true }, origin: frameOrigin });
  assert.equal(b.cookies.has(receipt), false);
  assert.deepEqual(await visit(), { payload: { ...view, page: bankReceipt }, origin: frameOrigin });
  b.cookies.set(receipt, secret);
  assert.equal((await visit()).payload.lead, false);
  b.cookies.set(receipt, token);
  b.win.location = new URL("/pricing/", ORIGIN);
  assert.equal((await visit()).payload.lead, false);
});

test("the Google tag receives only allowlisted events and parameters with advertising disabled", () => {
  const scripts = [];
  const win = { document: {
    createElement: name => { assert.equal(name, "script"); return {}; },
    head: { append: s => scripts.push(s) },
  } };
  for (const bad of [
    { page: "/workspace/" + secret }, { page: "/?q=" + secret }, { source: secret }, { medium: secret },
    { campaign: secret }, { lead: "true" }, { page: "/", lead: true },
  ]) assert.equal(publish(win, { ...view, ...bad }), false);
  assert.equal(scripts.length, 0);
  assert.equal(publish(win, { ...view, lead: true, email: secret, page_referrer: secret, value: 12345 }), true);
  const commands = win.dataLayer.map(args => [...args]);
  const byName = name => commands.filter(c => c[0] === name);
  assert.deepEqual(byName("consent"), [["consent", "default", {
    analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
  }]]);
  const init = commands.findIndex(c => c[0] === "js");
  assert.ok(commands.slice(0, init).some(c => c[0] === "set" && c[1]?.send_page_view === false
    && c[1].page_location === ORIGIN + thankYou));
  const config = byName("config")[0][2];
  assert.equal(config.send_page_view, false);
  assert.equal(config.allow_google_signals, false);
  assert.equal(config.allow_ad_personalization_signals, false);
  assert.deepEqual(byName("event").map(c => c[1]), ["page_view", "generate_lead"]);
  for (const [, , payload] of byName("event")) {
    assert.deepEqual(payload, { send_to: TAG, page_location: ORIGIN + thankYou, page_title: thankYou,
      page_referrer: "", ignore_referrer: true, campaign_source: "openai_community",
      campaign_medium: "referral", campaign_name: "(not set)" });
  }
  assert.ok(!JSON.stringify(commands).includes(secret));
  assert.equal(scripts[0].src, "https://www.googletagmanager.com/gtag/js?id=" + TAG);
  assert.equal(scripts[0].referrerPolicy, "no-referrer");
  assert.equal(publish(win, view), true);
  assert.deepEqual(win.dataLayer.filter(args => args[0] === "event").map(args => args[1]), ["page_view"]);
  assert.equal(publish(win, { ...view, page: bankForm, lead: true }), false);
  assert.equal(publish(win, { ...view, page: bankReceipt, lead: true }), true);
  assert.deepEqual(win.dataLayer.filter(args => args[0] === "event").map(args => [args[1], args[2].page_location]),
    [["page_view", ORIGIN + bankReceipt], ["generate_lead", ORIGIN + bankReceipt]]);
});

test("the guide click requires consent and a ready frame, and never creates an inquiry", async () => {
  const { win, frames, messages } = browser("/readiness-check/");
  const manager = controller(win, "/readiness-check/");
  manager.recordOnePagerClick();
  manager.choose("yes");
  await new Promise(resolve => setImmediate(resolve));
  manager.recordOnePagerClick();
  assert.equal(messages.length, 0);
  frames[0].load();
  manager.recordOnePagerClick();
  assert.deepEqual(messages.map(x => x.payload.type), ["digitrans-marketing-view", "digitrans-one-pager-download"]);
  manager.choose("no");
  manager.recordOnePagerClick();
  assert.equal(messages.at(-1).payload.type, "digitrans-marketing-stop");
  const frame = { dataLayer: [] };
  const formView = { ...view, page: "/readiness-check/" };
  recordOnePagerDownload(frame, undefined);
  recordOnePagerDownload(frame, { ...formView, page: bankForm });
  assert.equal(frame.dataLayer.length, 0);
  recordOnePagerDownload(frame, formView);
  const [, name, params] = frame.dataLayer[0];
  assert.equal(name, "file_download");
  assert.deepEqual(params, { send_to: TAG, file_extension: "pdf", file_name: "/assets/resources/DigiTrans-DigiTrust-One-Pager.pdf",
    link_url: ORIGIN + "/assets/resources/DigiTrans-DigiTrust-One-Pager.pdf" });
});

test("PDF button and QR visits have distinct reporting categories", () => {
  for (const medium of ["referral", "qr"]) {
    const { win } = browser("/readiness-check/?utm_source=one_pager&utm_medium=" + medium + "&utm_campaign=digitrust_evidence_assurance");
    assert.deepEqual(attribution(win), { source: "one_pager", medium, campaign: "digitrust_evidence_assurance" });
  }
});
