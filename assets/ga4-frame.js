import { ONE_PAGER_PATH, GA_PUBLIC_PATHS, INQUIRY_RECEIPT_PATHS, SOURCES, MEDIUMS, CAMPAIGNS } from "./measurement-schema.js";

export const ORIGIN = "https://www.digitranshq.com";
const FRAME_ORIGIN = "https://digitranshq.com";
export const TAG = "G-ECV633X97Y";

export function validView(view) {
  return view?.type === "digitrans-marketing-view" && GA_PUBLIC_PATHS.includes(view.page)
    && SOURCES.includes(view.source) && MEDIUMS.includes(view.medium)
    && CAMPAIGNS.includes(view.campaign) && typeof view.lead === "boolean"
    && (!view.lead || INQUIRY_RECEIPT_PATHS.includes(view.page));
}

// The Google tag runs in an empty document with a fixed address and no referrer.
// No form, raw landing URL, or visitor-provided value is passed into this frame.
export function publish(win, view) {
  if (!validView(view)) return false;
  const context = {
    page_location: ORIGIN + view.page,
    page_title: view.page,
    page_referrer: "",
    ignore_referrer: true,
    campaign_source: view.source === "direct_or_unknown" ? "(direct)" : view.source,
    campaign_medium: view.medium === "unknown" ? "(none)" : view.medium,
    campaign_name: view.campaign === "none" ? "(not set)" : view.campaign,
  };
  win.dataLayer = [];
  function gtag() { win.dataLayer.push(arguments); }
  gtag("consent", "default", {
    analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
  });
  gtag("set", "ads_data_redaction", true);
  // Set defaults before the SDK initialization can generate its own page view.
  gtag("set", { ...context, send_page_view: false });
  gtag("js", new Date());
  gtag("config", TAG, {
    ...context, send_page_view: false, cookie_domain: "digitranshq.com", cookie_path: "/analytics-frame/",
    cookie_expires: 15552000,
    allow_google_signals: false, allow_ad_personalization_signals: false,
  });
  const parameters = { ...context, send_to: TAG };
  gtag("event", "page_view", parameters);
  if (view.lead) gtag("event", "generate_lead", parameters);
  const tag = win.document.createElement("script");
  tag.async = true;
  tag.referrerPolicy = "no-referrer";
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + TAG;
  win.document.head.append(tag);
  return true;
}

export function recordOnePagerDownload(win, view) {
  if (!validView(view) || view.page !== "/readiness-check/" || !win.dataLayer) return;
  function gtag() { win.dataLayer.push(arguments); }
  gtag("event", "file_download", { send_to: TAG, file_extension: "pdf",
    file_name: ONE_PAGER_PATH, link_url: ORIGIN + ONE_PAGER_PATH });
}

if (typeof window !== "undefined" && window.parent !== window && window.location.origin === FRAME_ORIGIN
    && window.location.pathname === "/analytics-frame/" && !window.location.search && !window.location.hash) {
  let activeView;
  let stopped = false;
  window.addEventListener("message", (event) => {
    if (event.origin !== ORIGIN || event.source !== window.parent) return;
    if (event.data?.type === "digitrans-marketing-stop") {
      stopped = true;
      activeView = undefined;
      window["ga-disable-" + TAG] = true;
      for (const name of ["_ga", "_ga_ECV633X97Y"]) {
        window.document.cookie = name + "=; Domain=digitranshq.com; Path=/analytics-frame/; Max-Age=0; Secure; SameSite=Lax";
      }
      return;
    }
    if (stopped || window.navigator.globalPrivacyControl || window.navigator.doNotTrack === "1" || window.navigator.webdriver) return;
    if (event.data?.type === "digitrans-one-pager-download") {
      recordOnePagerDownload(window, activeView);
    } else if (!activeView && publish(window, event.data)) {
      activeView = event.data;
    }
  });
}
