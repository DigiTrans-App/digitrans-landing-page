import { BANK_REVIEWER_CAMPAIGN } from "../../assets/measurement-schema.js";

export const SALES_CONFIGURATION = "digitrans-sales-attribution";
const CONSENT = "sales_v1";
const paidCampaigns = new Set([BANK_REVIEWER_CAMPAIGN, "digitrust_evidence_assurance"]);
const validReference = /^[A-Za-z0-9_.~=-]{1,4096}$/;

// SES publishes these tags only for accepted mail in the dedicated configuration set.
// The email body and reply address never form part of the sales event.
export async function salesTags(intake, session, request, submissionId) {
  const host = new URL(request.url).hostname;
  if (!intake.salesConsent || !session || !["www.digitranshq.com", "digitranshq.com"].includes(host)
      || intake.email.toLowerCase().endsWith("@digitranshq.com")
      || !["readiness-check", "quickstart"].includes(intake.intent)) return null;

  const paid = session.source === "chatgpt" && session.medium === "paid" && paidCampaigns.has(session.campaign);
  const returning = intake.intent === "quickstart" && session.source === "direct_or_unknown";
  if (!paid && !returning) return null;

  const emailBytes = new TextEncoder().encode(intake.email.trim().toLowerCase());
  const digest = await crypto.subtle.digest("SHA-256", emailBytes);
  const emailHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const tags = {
    dt_consent: CONSENT, dt_receipt: submissionId, dt_contact: emailHash,
    dt_campaign: paid ? session.campaign : "returning", dt_stage: intake.intent,
    dt_review: intake.reviewExperience || "unknown",
  };
  // SES tag values allow letters, digits, underscores and hyphens, up to 256 bytes.
  // Preserve the original opaque reference, including padding, across that boundary.
  if (paid && validReference.test(intake.salesClickRef || "")) {
    const encoded = btoa(intake.salesClickRef).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const chunks = encoded.match(/.{1,200}/g);
    tags.dt_parts = String(chunks.length);
    chunks.forEach((part, i) => { tags["dt_ref_" + i] = part; });
  }
  return Object.entries(tags).map(([Name, Value]) => ({ Name, Value }));
}

export function withoutAdReference(value) {
  if (!value || !/[?&](?:oppref|__oppref|__obref)=/i.test(value)) return value;
  try {
    const url = new URL(value);
    for (const key of Array.from(url.searchParams.keys())) {
      if (["oppref", "__oppref", "__obref"].includes(key.toLowerCase())) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return ""; }
}
