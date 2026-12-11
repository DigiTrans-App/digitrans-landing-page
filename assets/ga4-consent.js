import { ONE_PAGER_PATH, BANK_CLAIM_PATH, GA_PUBLIC_PATHS, INQUIRY_RECEIPT_PATHS, SOURCES, MEDIUMS, CAMPAIGNS,
  SESSION_ID, SESSION_IDLE_MS, SESSION_MAX_MS, campaignCategories, category } from "./measurement-schema.js";

const ORIGIN = "https://www.digitranshq.com";
const FRAME_ORIGIN = "https://digitranshq.com";
const CHOICE = "__Host-dt_ga4_consent";
const RECEIPT = "__Host-dt_ga4_lead";
const SIGNAL = "digitrust_ga4_choice_changed";

export function publicPath(location, canonicalHref) {
  if (location.origin !== ORIGIN) return null;
  const path = location.pathname.replace(/\/index\.html$/, "/");
  // Paid pilot visits keep the ad URL while serving the bank form.
  if (path === "/readiness-check/" && canonicalHref === ORIGIN + BANK_CLAIM_PATH) return BANK_CLAIM_PATH;
  if (path === "/get-started.html" || path === "/get-started/") return "/get-started";
  return GA_PUBLIC_PATHS.includes(path) ? path : null;
}

function cookie(doc, name) {
  return doc.cookie.split(/; */).find((part) => part.startsWith(name + "="))?.slice(name.length + 1);
}

function store(doc, name, value, age) {
  doc.cookie = name + "=" + value + "; Path=/; Secure; SameSite=Lax; Max-Age=" + age;
}

export function excluded(win) {
  const nav = win.navigator;
  try {
    return Boolean(nav.globalPrivacyControl || nav.doNotTrack === "1" || win.doNotTrack === "1" || nav.webdriver
      || win.location.hash === "#analytics=off" || win.localStorage.getItem("digitrust_measurement_excluded") === "1");
  } catch { return true; }
}

export function attribution(win, now = Date.now()) {
  try {
    const saved = JSON.parse(win.sessionStorage.getItem("digitrust_measurement_session") || "null");
    if (saved && now >= saved.lastSeen && now - saved.lastSeen < SESSION_IDLE_MS
        && now >= saved.startedAt && now - saved.startedAt < SESSION_MAX_MS) {
      return { source: category(saved.source, SOURCES, "other"), medium: category(saved.medium, MEDIUMS, "other"),
        campaign: category(saved.campaign, CAMPAIGNS, "other") };
    }
  } catch { /* Derive the same fixed categories without session storage. */ }
  const query = new URLSearchParams(win.location.search);
  return campaignCategories({ utm_source: query.get("utm_source"), utm_medium: query.get("utm_medium"),
    utm_campaign: query.get("utm_campaign") }, win.document.referrer);
}

export function consumeReceipt(doc, page) {
  if (!INQUIRY_RECEIPT_PATHS.includes(page) || !SESSION_ID.test(cookie(doc, RECEIPT) || "")) return false;
  store(doc, RECEIPT, "", 0);
  return !cookie(doc, RECEIPT);
}

export function controller(win, page) {
  const doc = win.document;
  let frame;
  let checking = false;
  let ready = false;
  let revision = 0;
  const allowed = () => !excluded(win) && cookie(doc, CHOICE) === "yes";
  function stop() {
    revision++;
    ready = false;
    checking = false;
    if (frame) {
      const previous = frame;
      previous.contentWindow?.postMessage({ type: "digitrans-marketing-stop" }, FRAME_ORIGIN);
      win.setTimeout(() => previous.remove(), 80);
      frame = null;
    }
    for (const name of ["_ga", "_ga_ECV633X97Y"]) {
      doc.cookie = name + "=; Domain=digitranshq.com; Path=/analytics-frame/; Max-Age=0; Secure; SameSite=Lax";
    }
    store(doc, RECEIPT, "", 0);
  }
  async function start() {
    if (!allowed() || frame || checking) return;
    const attempt = ++revision;
    checking = true;
    try {
      const check = await win.fetch("/api/intake", { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
      if (!check.ok || (await check.json()).ad_measurement_allowed !== true || attempt !== revision || !allowed()) return;
      frame = doc.createElement("iframe");
      frame.hidden = true;
      frame.title = "Website analytics";
      frame.referrerPolicy = "no-referrer";
      frame.sandbox = "allow-scripts allow-same-origin";
      frame.src = FRAME_ORIGIN + "/analytics-frame/";
      frame.addEventListener("load", () => {
        const deliver = () => {
          if (attempt !== revision || !allowed() || !frame?.contentWindow) return;
          frame.contentWindow.postMessage({ type: "digitrans-marketing-view", page, ...attribution(win),
            lead: consumeReceipt(doc, page) }, FRAME_ORIGIN);
          ready = true;
        };
        if (INQUIRY_RECEIPT_PATHS.includes(page) && win.navigator.locks) {
          win.navigator.locks.request("digitrans-ga4-receipt", deliver).catch(() => {});
        } else deliver();
      }, { once: true });
      doc.body.append(frame);
    } catch { /* Website and forms work independently of optional measurement. */ }
    finally { if (attempt === revision) checking = false; }
  }
  function sync() {
    if (allowed()) return start();
    stop();
  }
  function choose(value) {
    if (value !== "yes" && value !== "no") return;
    store(doc, CHOICE, value, 15552000);
    try { win.localStorage.setItem(SIGNAL, String(Date.now())); } catch { /* Cookie remains authoritative. */ }
    sync();
  }
  win.addEventListener("storage", (event) => {
    if (event.key === SIGNAL || event.key === "digitrust_measurement_excluded" || event.key === null) sync();
  });
  win.addEventListener("hashchange", sync);
  win.addEventListener("pageshow", sync);
  function recordOnePagerClick() {
    if (page === "/readiness-check/" && ready && allowed()) {
      frame?.contentWindow?.postMessage({ type: "digitrans-one-pager-download" }, FRAME_ORIGIN);
    }
  }
  return { choose, sync, recordOnePagerClick };
}

function setup(win) {
  const doc = win.document;
  const page = publicPath(win.location, doc.querySelector('link[rel="canonical"]')?.href);
  const footer = doc.querySelector("footer");
  if (!page || !footer) return;
  const manager = controller(win, page);
  const onePager = doc.getElementById("one-pager");
  if (onePager?.getAttribute("href") === ONE_PAGER_PATH) {
    onePager.addEventListener("click", manager.recordOnePagerClick);
  }
  const style = doc.createElement("link");
  style.rel = "stylesheet";
  style.href = "/assets/ga4-consent.css";
  doc.head.append(style);
  const settings = doc.createElement("button");
  settings.type = "button";
  settings.className = "dt-ga4-settings";
  settings.textContent = "Analytics choices";
  (footer.querySelector(".footer-links, .bank-wrap") || footer).append(settings);
  const box = doc.createElement("section");
  box.className = "dt-ga4-panel";
  box.setAttribute("aria-label", "Optional website analytics");
  box.innerHTML = '<strong>Optional website analytics</strong><p>May we use Google Analytics to see which pages lead to inquiries? <a href="/privacy/#google-analytics">Privacy details</a></p><div><button type="button" data-choice="yes">Allow</button><button type="button" data-choice="no">Decline</button></div>';
  const adChoice = doc.getElementById("ad_measurement_consent");
  if (adChoice && !excluded(win)) {
    const link = doc.createElement("a");
    link.href = "#ad_measurement_consent";
    link.textContent = "OpenAI ad measurement choices";
    link.addEventListener("click", () => { box.hidden = true; adChoice.focus(); });
    const paragraph = doc.createElement("p");
    paragraph.append(link);
    box.append(paragraph);
  }
  const choice = cookie(doc, CHOICE);
  box.hidden = ["yes", "no"].includes(choice) || excluded(win);
  doc.body.append(box);
  settings.addEventListener("click", () => {
    if (excluded(win)) {
      box.querySelector("p").textContent = "Analytics is off because of your privacy settings.";
      box.querySelector('[data-choice="yes"]').hidden = true;
    }
    box.hidden = false;
    box.querySelector("button:not([hidden])").focus();
  });
  box.addEventListener("click", (event) => {
    const value = event.target.dataset.choice;
    if (!value) return;
    manager.choose(value);
    box.hidden = true;
    settings.focus({ preventScroll: true });
  });
  manager.sync();
}

if (typeof window !== "undefined" && typeof document !== "undefined") setup(window);
