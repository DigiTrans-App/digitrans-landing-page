// Shared, fixed categories. Never put recipient names, emails, or arbitrary URLs here.
export const SCHEMA_VERSION = "2";
export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const SESSION_MAX_MS = 24 * 60 * 60 * 1000;
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const SOURCES = ["direct_or_unknown", "one_pager", "chatgpt", "openai_community", "supplierone", "linkedin", "aws", "google", "bing", "email", "partner", "other"];
export const MEDIUMS = ["unknown", "qr", "paid", "social", "email", "referral", "organic", "other"];
export const ONE_PAGER_PATH = "/assets/resources/DigiTrans-DigiTrust-One-Pager.pdf";
export const BANK_REVIEWER_CAMPAIGN = "bank_reviewer_pilot";
export const BANK_CLAIM_PATH = "/readiness-check/bank/";
export const BANK_RECEIPT_PATH = "/intake-thank-you/bank/";
export const BANK_ENTRIES = ["homepage_hero", "homepage_example", "financial_services"];
export const BANK_OTHER_ENTRY = "other_bank_form";
export const BANK_ENTRY_EVENTS = ["bank_form_viewed", "bank_form_started"];
export const BANK_FORM_PLACEMENTS = [...BANK_ENTRIES, BANK_OTHER_ENTRY];

export function bankEntryFromUrl(value, origin) {
  try {
    const url = new URL(value);
    if (url.origin !== origin || url.pathname !== BANK_CLAIM_PATH) return null;
    const entries = url.searchParams.getAll("entry");
    return entries.length === 1 && BANK_ENTRIES.includes(entries[0]) ? entries[0] : null;
  } catch {
    return null;
  }
}

export const CAMPAIGNS = ["none", "digitrust_evidence_assurance", BANK_REVIEWER_CAMPAIGN, "aws-cosell", "readiness-review", "healthcare", "financial-services", "evidence-assistant", "general", "other"];
export const PLACEMENTS = [...BANK_FORM_PLACEMENTS, "unknown", "page", "navigation", "hero", "pilot_summary", "pilot", "closing", "marketplace", "industry", "assistant_guide", "synthetic_demo", "assistant_news", "content", "homepage_assistant", "decision_review", "intake_form", "aws_ses_intake"];
export const PATHS = ["/", "/agent-assessment/", "/readiness-check/", "/get-started", "/pricing/", "/healthcare/", "/government/", "/financial-services/", "/aws-marketplace/", "/reference-architecture/", "/evidence-assistant/", "/privacy/", "/privacy/digitrust-evidence-assistant/", "/terms/", "/intake-thank-you/", "/thank-you/", "/news/aws-validated-software-path/", "/news/digitrust-evidence-assistant-chatgpt/"];
export const GA_PUBLIC_PATHS = [...PATHS, BANK_CLAIM_PATH, BANK_RECEIPT_PATH];
export const INQUIRY_RECEIPT_PATHS = ["/intake-thank-you/", BANK_RECEIPT_PATH];

export function category(value, allowed, fallback) {
  const normalized = typeof value === "string" ? value.toLowerCase().trim() : "";
  return allowed.includes(normalized) ? normalized : fallback;
}

const chatgptHosts = new Set(["chatgpt.com", "www.chatgpt.com", "chat.openai.com"]);

export function campaignCategories(values = {}, referrer = "") {
  const aliases = { "aws-seller": "aws", "aws-cosell": "aws", "amazon": "aws" };
  const rawSource = (values.utm_source || "").toLowerCase().trim();
  const taggedSource = chatgptHosts.has(rawSource) ? "chatgpt" : aliases[rawSource] || rawSource;
  let source = category(taggedSource, SOURCES, rawSource ? "other" : "direct_or_unknown");
  let medium = category(values.utm_medium, MEDIUMS, values.utm_medium ? "other" : "unknown");
  if (!rawSource && referrer) {
    try {
      const host = new URL(referrer).hostname.toLowerCase();
      const isHost = (domain) => host === domain || host.endsWith(`.${domain}`);
      if (chatgptHosts.has(host)) {
        source = "chatgpt";
        if (!values.utm_medium) medium = "referral";
      }
      else if (isHost("linkedin.com")) { source = "linkedin"; medium = "social"; }
      else if (isHost("google.com")) { source = "google"; medium = "organic"; }
      else if (isHost("bing.com")) { source = "bing"; medium = "organic"; }
      else if (host === "community.openai.com") {
        source = "openai_community";
        if (!values.utm_medium) medium = "referral";
      }
      else if (isHost("supplierone.co")) {
        source = "supplierone";
        if (!values.utm_medium) medium = "referral";
      }
      else if (isHost("aws.amazon.com")) { source = "aws"; medium = "referral"; }
      else if (!isHost("digitranshq.com") && !isHost("digitranshq.pages.dev")) { source = "other"; medium = "referral"; }
    } catch { /* Keep the unknown category. */ }
  }
  return { source, medium, campaign: category(values.utm_campaign, CAMPAIGNS, values.utm_campaign ? "other" : "none") };
}

