import { BANK_RECEIPT_PATH } from "./measurement-schema.js";

// Optional OpenAI Ads measurement. No SDK or ad event loads before consent.
const PIXEL_ID = "WLmDmui7WhvhS8rnX2p2he";
const CONSENT_KEY = "digitrust_ad_measurement_consent";
const INQUIRY_KEY = "digitrust_inquiry_ad_once";
const ACTION_CONSENT = "landing-actions-and-request";
const REVIEW_FIELDS = new Set([
  "full_name", "email", "company", "role", "workflow_type", "business_goal", "vendor_claim", "decision_date",
]);
const LANDING_PAGE_IDS = new Set(["homepage", "readiness-check", "bank-claim-review"]);
const RECEIPT_COOKIE = "__Host-digitrust_readiness_conversion";
const RECEIPT_MAX_AGE_MS = 120000;

function browserAllowed(win) {
  try {
    return ["www.digitranshq.com", "digitranshq.com"].includes(win.location.hostname)
      && win.navigator.globalPrivacyControl !== true && win.navigator.doNotTrack !== "1" && win.doNotTrack !== "1"
      && win.navigator.webdriver !== true && win.location.hash !== "#analytics=off"
      && win.localStorage.getItem("digitrust_measurement_excluded") !== "1";
  } catch { return false; }
}

function hasConsent(win, receiptPage) {
  try {
    const choice = win.sessionStorage.getItem(CONSENT_KEY);
    // Earlier choices cover in-flight receipts only. Ask again before measuring new actions.
    return choice === ACTION_CONSENT || (receiptPage && ["granted", "landing-and-request"].includes(choice));
  }
  catch { return false; }
}

function clearCookie(doc, name) {
  doc.cookie = `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
  if (!name.startsWith("__Host-")) {
    for (const domain of ["digitranshq.com", "www.digitranshq.com"]) {
      doc.cookie = `${name}=; Domain=${domain}; Path=/; Max-Age=0; Secure; SameSite=Lax`;
    }
  }
}

function readReceipt(doc, now, inquiry = false) {
  const value = doc.cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${RECEIPT_COOKIE}=`))?.slice(RECEIPT_COOKIE.length + 1);
  if (!value || inquiry !== value.startsWith("inquiry.")) return null;
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(\d{13})$/.exec(inquiry ? value.slice("inquiry.".length) : value);
  if (!match || now < Number(match[2]) || now - Number(match[2]) > RECEIPT_MAX_AGE_MS) return null;
  return match[1];
}

function setupAdConversions(win = window, doc = document, now = Date.now) {
  const choice = doc.getElementById("ad_measurement_consent");
  const optOut = doc.getElementById("ad-measurement-opt-out");
  const status = doc.getElementById("ad-measurement-status");
  const receiptPage = ["/intake-thank-you/", BANK_RECEIPT_PATH].includes(win.location.pathname);
  const pageId = choice?.dataset?.adLandingPage;
  // A landing-page grant never authorizes a general inquiry, or vice versa.
  const inquiry = doc.getElementById("inquiry-ad-choice");
  const inquiryBox = doc.getElementById("inquiry-measurement");
  function forgetInquiry() {
    try { win.sessionStorage.removeItem(INQUIRY_KEY); } catch { /* No optional storage. */ }
  }
  if (inquiry && inquiryBox && inquiry.form) {
    const intent = inquiry.form.elements.namedItem("intent");
    const eligible = () => intent?.value === "engagement-guidance" ||
      (intent?.value === "agent-assessment" && /^\/agent-assessment(?:\/|\/index\.html)?$/.test(win.location.pathname));
    function resetInquiry() {
      inquiry.checked = false;
      inquiry.disabled = !eligible() || !browserAllowed(win);
      inquiryBox.hidden = inquiry.disabled;
    }
    resetInquiry();
    win.addEventListener("pageshow", resetInquiry);
    inquiry.form.addEventListener("submit", (event) => {
      forgetInquiry();
      if (!event.isTrusted || event.defaultPrevented || !inquiry.checked || inquiry.disabled
          || !eligible() || !browserAllowed(win)) {
        inquiry.checked = false;
        return;
      }
      try { win.sessionStorage.setItem(INQUIRY_KEY, "once"); }
      catch { inquiry.checked = false; }
    });
  }
  let inquiryGranted = false;
  const allowed = () => browserAllowed(win) && (inquiryGranted || hasConsent(win, receiptPage));
  const reported = new Set();
  let revision = 0;
  let initializing;
  let sdkLoaded;

  function message(text) {
    if (status) status.textContent = text;
  }

  function revoke() {
    revision++;
    inquiryGranted = false;
    forgetInquiry();
    initializing = undefined;
    try { win.sessionStorage.removeItem(CONSENT_KEY); } catch { /* Optional storage. */ }
    if (choice) choice.checked = false;
    if (typeof win.oaiq === "function") win.oaiq("consent", false);
    for (const name of [RECEIPT_COOKIE, "__oppref", "__obref"]) clearCookie(doc, name);
    message("Ad measurement is off for this tab.");
  }

  function loadPixel() {
    if (win.oaiq) {
      win.oaiq("consent", true);
      return sdkLoaded || Promise.resolve(true);
    }
    const q = function () { q.q.push(arguments); };
    q.q = [];
    win.oaiq = q;
    q("consent", true);
    q("init", { pixelId: PIXEL_ID });
    sdkLoaded = new Promise((resolve) => {
      const script = doc.createElement("script");
      script.async = true;
      script.src = "https://bzrcdn.openai.com/sdk/oaiq.min.js";
      const slow = win.setTimeout?.(() => {
        if (allowed()) message("Ad measurement is still loading. You can continue without it.");
      }, 8000);
      script.onload = () => {
        win.clearTimeout?.(slow);
        resolve(true);
      };
      script.onerror = () => {
        win.clearTimeout?.(slow);
        if (win.oaiq === q) delete win.oaiq;
        resolve(false);
      };
      doc.head.appendChild(script);
    });
    return sdkLoaded;
  }

  async function initialize(attempt) {
    try {
      const response = await win.fetch("/api/intake", {
        credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        signal: win.AbortSignal?.timeout?.(8000),
      });
      const config = await response.json();
      if (!response.ok || config.ad_measurement_allowed !== true || attempt !== revision || !allowed()) return false;
      return await loadPixel() && attempt === revision && allowed();
    } catch { return false; } // Measurement never blocks the inquiry.
  }

  async function reportLandingView() {
    if (!LANDING_PAGE_IDS.has(pageId) || !allowed()) return false;
    const attempt = revision;
    message("Checking ad measurement availability…");
    initializing ??= initialize(attempt);
    const ready = await initializing;
    if (attempt !== revision || !allowed()) return false;
    if (!ready) {
      message("Ad measurement is unavailable. You can still request a review.");
      return false;
    }
    message("Ad measurement is on for this tab. Uncheck to turn it off.");
    if (reported.has("page_viewed")) return false;
    reported.add("page_viewed");
    win.oaiq("measure", "page_viewed", {
      type: "contents", contents: [{ id: pageId, content_type: "page" }],
    }, { opt_out: true });
    return true;
  }

  async function reportAction(name) {
    // Never queue actions taken before opt-in, or send field values, link targets or text.
    const attempt = revision;
    if (!allowed() || !await initializing || attempt !== revision || !allowed() || reported.has(name)) return;
    reported.add(name);
    win.oaiq("measure", "custom", { type: "custom" }, { custom_event_name: name, opt_out: true });
  }

  if (choice && LANDING_PAGE_IDS.has(pageId)) {
    function syncChoice() {
      choice.disabled = !browserAllowed(win);
      choice.checked = allowed();
      if (choice.disabled) message("Ad measurement is off in this browser.");
    }
    syncChoice();
    choice.addEventListener("change", (event) => {
      if (!choice.checked || !browserAllowed(win)) { revoke(); return; }
      if (!event.isTrusted) { syncChoice(); return; }
      try { win.sessionStorage.setItem(CONSENT_KEY, ACTION_CONSENT); }
      catch {
        choice.checked = false;
        message("Ad measurement is off because this tab cannot save your choice.");
        return;
      }
      void reportLandingView();
    });
    function refreshChoice() {
      if (!allowed() && choice.checked) revoke();
      syncChoice();
      if (choice.checked) void reportLandingView();
    }
    win.addEventListener?.("pageshow", (event) => { if (event.persisted) refreshChoice(); });
    win.addEventListener?.("storage", (event) => {
      if (event.key === "digitrust_measurement_excluded" || event.key === null) refreshChoice();
    });
    doc.addEventListener("click", (event) => {
      if (!event.isTrusted || event.defaultPrevented) return;
      const example = event.target.closest?.("a[data-ad-example]")?.dataset.adExample;
      if (example === "sample") void reportAction("sample_link_clicked");
      if (example === "demo") void reportAction("demo_link_clicked");
    });
    let started = false;
    choice.form?.addEventListener("input", (event) => {
      const field = event.target;
      if (started || !event.isTrusted || !REVIEW_FIELDS.has(field.name) || !field.value.trim()) return;
      started = true;
      void reportAction("review_form_started");
    });
    choice.form?.addEventListener("reset", revoke);
  }
  optOut?.addEventListener("click", revoke);
  win.addEventListener?.("hashchange", () => { if (!browserAllowed(win)) revoke(); });

  async function reportAcceptedRequest() {
    const time = now();
    let eventId = readReceipt(doc, time);
    if (!eventId && win.location.pathname === "/intake-thank-you/") {
      const inquiryId = readReceipt(doc, time, true);
      try { inquiryGranted = Boolean(inquiryId && win.sessionStorage.getItem(INQUIRY_KEY) === "once"); }
      catch { inquiryGranted = false; }
      if (inquiryGranted) eventId = inquiryId;
    }
    forgetInquiry();
    clearCookie(doc, RECEIPT_COOKIE); // A reload or direct page visit is not a new lead.
    if (!eventId || !allowed() || !await initialize(revision) || !allowed()) return false;
    win.oaiq("measure", "lead_created", { type: "customer_action" }, { event_id: eventId, opt_out: true });
    return true;
  }

  const result = receiptPage ? reportAcceptedRequest() : reportLandingView();
  return { result, revoke };
}

if (typeof window !== "undefined" && typeof document !== "undefined") setupAdConversions();

export { PIXEL_ID, CONSENT_KEY, ACTION_CONSENT, RECEIPT_COOKIE, browserAllowed, readReceipt, setupAdConversions };

