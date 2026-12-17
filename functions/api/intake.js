import { SALES_CONFIGURATION, salesTags, withoutAdReference } from "../_lib/sales-attribution.js";
import { recordEvent } from "./events.js";
import { BANK_CLAIM_PATH, BANK_RECEIPT_PATH, BANK_REVIEWER_CAMPAIGN, BANK_OTHER_ENTRY, bankEntryFromUrl, campaignCategories, SESSION_ID } from "../../assets/measurement-schema.js";
import { readSession, requestMeasurementAllowed } from "../_lib/measurement.js";
import { turnstileConfigured, verifyTurnstile } from "../_lib/turnstile.js";

const AWS_SERVICE = "ses";
const AWS_TERMINATOR = "aws4_request";
const SES_PATH = "/v2/email/outbound-emails";
const INTAKE_RECIPIENT = "info@digitranshq.com";
const INTAKE_SENDER = "forms@notify.digitranshq.com";
const MAX_BODY_BYTES = 8192;
const AD_RECEIPT_COOKIE = "__Host-digitrust_readiness_conversion";
const CLEAR_AD_RECEIPT = `${AD_RECEIPT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
const GA_RECEIPT_COOKIE = "__Host-dt_ga4_lead";
const GA_CONSENT_COOKIE = "__Host-dt_ga4_consent";
const REGION_PATTERN = /^(?:af|ap|ca|cn|eu|il|me|mx|sa|us)(?:-gov)?-[a-z0-9-]+-\d$/;
const encoder = new TextEncoder();

const ALLOWED_KEYS = new Set([
  "business_goal",
  "company",
  "consent",
  "decision_date",
  "email",
  "form_variant",
  "full_name",
  "intent",
  "landing_page",
  "referrer",
  "role",
  "source_path",
  "utm_campaign",
  "utm_content",
  "utm_medium",
  "utm_source",
  "utm_term",
  "vendor_claim",
  "website_check",
  "workflow_type",
  "cf-turnstile-response",
  "measurement_session",
  "measurement_scope",
  "ad_measurement_consent",
  "sales_measurement_consent",
  "sales_click_ref",
  "review_experience",
]);

const ALLOWED_INTENTS = new Set([
  "architecture-review",
  "assisted-onboarding",
  "assistant-onboarding",
  "aws-cosell-pilot",
  "aws-marketplace-pilot",
  "aws-marketplace-purchasing",
  "aws-validated",
  "defense-safe-pilot",
  "engagement-guidance",
  "agent-assessment",
  "enterprise-pilot",
  "financial-services-pilot",
  "healthcare-pilot",
  "none",
  "post-payment",
  "press-release",
  "production-expansion",
  "quickstart",
  "readiness-check",
]);

const ALLOWED_WORKFLOWS = new Set([
  "AI assistant or copilot",
  "AI workflow or automated tool use",
  "Decision support",
  "Customer or patient-facing AI",
  "Fraud, risk, or security analytics",
  "Clinical or research support",
  "Operational automation",
  "Other",
]);

const EMAIL_PATTERN = /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/;
const SAFE_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function requestHasSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch (error) {
    return false;
  }
}

function cleanText(value, maximumLength) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  return cleaned.length <= maximumLength ? cleaned : null;
}

function validDecisionDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeFormBody(rawBody) {
  const params = rawBody instanceof URLSearchParams ? rawBody : new URLSearchParams(rawBody);
  const values = {};

  for (const [key, value] of params) {
    if (!ALLOWED_KEYS.has(key) || Object.hasOwn(values, key)) return null;
    values[key] = value;
  }

  const fullName = cleanText(values.full_name, 120);
  const email = cleanText(values.email, 180);
  const company = cleanText(values.company, 160);
  const role = cleanText(values.role || "", 160);
  const workflowType = cleanText(values.workflow_type, 120);
  const businessGoal = cleanText(values.business_goal || "", 1200);
  const intent = cleanText(values.intent || "none", 64)?.toLowerCase();
  const websiteCheck = cleanText(values.website_check || "", 200);
  const turnstileToken = values["cf-turnstile-response"] || "";
  const measurementSession = values.measurement_session || "";
  const measurementScope = values.measurement_scope || "unmeasured";
  if (values.ad_measurement_consent !== undefined && values.ad_measurement_consent !== "Agreed") return null;
  const adMeasurementConsent = values.ad_measurement_consent === "Agreed";
  if (values.sales_measurement_consent !== undefined && values.sales_measurement_consent !== "Agreed") return null;
  const salesConsent = values.sales_measurement_consent === "Agreed";
  const reviewExperience = values.review_experience || "unknown";
  if (!["unknown", "tried", "not_yet"].includes(reviewExperience)) return null;
  const salesClickRef = salesConsent && typeof values.sales_click_ref === "string"
    && /^[A-Za-z0-9_.~=-]{1,4096}$/.test(values.sales_click_ref) ? values.sales_click_ref : "";
  if (turnstileToken.length > 2048 || (measurementSession && !SESSION_ID.test(measurementSession))) return null;
  if (!["external", "internal", "unmeasured"].includes(measurementScope)) return null;

  if (!fullName || !email || !EMAIL_PATTERN.test(email) || !company) return null;
  if (role === null || businessGoal === null || websiteCheck === null) return null;
  const bankClaim = values.form_variant === "bank-claim";
  const vendorClaim = cleanText(values.vendor_claim || "", 1200);
  const decisionDate = values.decision_date || "";
  if (bankClaim) {
    if (intent !== "readiness-check" || !vendorClaim || (decisionDate && !validDecisionDate(decisionDate))) return null;
  } else {
    if (values.form_variant !== undefined || values.vendor_claim !== undefined || values.decision_date !== undefined) return null;
    if (!ALLOWED_WORKFLOWS.has(workflowType)) return null;
  }
  if (values.consent !== "Agreed") return null;
  if (!intent || !SAFE_SLUG.test(intent) || !ALLOWED_INTENTS.has(intent)) return null;

  const attribution = {};
  for (const [key, maximumLength] of [
    ["utm_source", 160],
    ["utm_medium", 160],
    ["utm_campaign", 160],
    ["utm_term", 160],
    ["utm_content", 160],
    ["referrer", 500],
    ["landing_page", 500],
    ["source_path", 250],
  ]) {
    const value = cleanText(values[key] || "", maximumLength);
    if (value === null) return null;
    attribution[key] = value;
  }

  return {
    fullName,
    email,
    company,
    role,
    bankClaim,
    vendorClaim,
    decisionDate,
    workflowType,
    businessGoal,
    intent,
    websiteCheck,
    attribution,
    turnstileToken,
    measurementSession,
    measurementScope,
    adMeasurementConsent, salesConsent, salesClickRef, reviewExperience,
  };
}

function buildMessageText(intake, submissionId, submittedAt) {
  const lines = [
    messageSubject(intake),
    "",
    `Submission ID: ${submissionId}`,
    `Submitted at: ${submittedAt}`,
    `Full name: ${intake.fullName}`,
    `Work email: ${intake.email}`,
    ...(intake.bankClaim ? [
      `Bank: ${intake.company}`,
      `Public vendor claim or link: ${intake.vendorClaim}`,
      `Decision date: ${intake.decisionDate || "Not provided"}`,
    ] : [
      `Company: ${intake.company}`,
      `Role or title: ${intake.role || "Not provided"}`,
      `Primary AI workflow: ${intake.workflowType}`,
      `Business goal: ${intake.businessGoal || "Not provided"}`,
    ]),
    `Intent: ${intake.intent}`,
    "Consent: Agreed",
    `Ad measurement: ${intake.adMeasurementConsent ? "Opted in" : "Not opted in"}`,
    `Sales measurement: ${intake.salesConsent ? "Opted in (sales_v1)" : "Not opted in"}`,
    ...(intake.intent === "quickstart" ? [`Fictional review (self-reported): ${intake.reviewExperience}`] : []),
    "",
    "Campaign attribution",
    `UTM source: ${intake.attribution.utm_source || "Not provided"}`,
    `UTM medium: ${intake.attribution.utm_medium || "Not provided"}`,
    `UTM campaign: ${intake.attribution.utm_campaign || "Not provided"}`,
    `UTM term: ${intake.attribution.utm_term || "Not provided"}`,
    `UTM content: ${intake.attribution.utm_content || "Not provided"}`,
    `Referrer: ${withoutAdReference(intake.attribution.referrer) || "Not provided"}`,
    `Landing page: ${withoutAdReference(intake.attribution.landing_page) || "Not provided"}`,
    `Source path: ${intake.attribution.source_path || "Not provided"}`,
  ];

  if (intake.bankClaim) {
    lines.push(
      "",
      "Written review reply template",
      "Copy the reply below into a new email to the reviewer, then fill in the findings.",
      "",
      "Thank you for sending the vendor claim. Here’s what I found.",
      "",
      "Claim and public source",
      "[Quote the claim and link to the source you reviewed.]",
      "",
      "What the evidence supports",
      "[State what the source establishes for this product or plan.]",
      "",
      "What’s still open",
      "[Identify any missing evidence or limits on what you could verify.]",
      "",
      "One question for the vendor",
      "[Write the question the buyer can send before sign-off.]",
      "",
      "If you’d like my team to apply this review to one real workflow, you can request a paid Evidence Packet QuickStart.",
      "https://www.digitranshq.com/get-started?intent=quickstart#intake",
    );
  }

  return lines.join("\n");
}

function messageSubject(intake) {
  if (intake.intent === "agent-assessment") return "New DigiTrust Agent Reliability Assessment Request";
  return intake.intent === "readiness-check"
    ? "New DigiTrust Readiness Check Request"
    : "New DigiTrust Onboarding or Engagement Request";
}

function buildMessage(intake, submissionId, submittedAt) {
  return {
    FromEmailAddress: INTAKE_SENDER,
    Destination: {
      ToAddresses: [INTAKE_RECIPIENT],
    },
    ReplyToAddresses: [intake.email],
    Content: {
      Simple: {
        Subject: {
          Charset: "UTF-8",
          Data: messageSubject(intake),
        },
        Body: {
          Text: {
            Charset: "UTF-8",
            Data: buildMessageText(intake, submissionId, submittedAt),
          },
        },
        Headers: [
          { Name: "Auto-Submitted", Value: "auto-generated" },
          { Name: "X-DigiTrust-Submission-ID", Value: submissionId },
        ],
      },
    },
  };
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

async function hmacSha256(key, value) {
  const keyBytes = typeof key === "string" ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value)));
}

function loadSesConfiguration(env = {}) {
  const region = typeof env.AWS_SES_REGION === "string" ? env.AWS_SES_REGION.trim() : "";
  const accessKeyId = typeof env.AWS_SES_ACCESS_KEY_ID === "string"
    ? env.AWS_SES_ACCESS_KEY_ID.trim()
    : "";
  const secretAccessKey = typeof env.AWS_SES_SECRET_ACCESS_KEY === "string"
    ? env.AWS_SES_SECRET_ACCESS_KEY.trim()
    : "";
  const sessionToken = typeof env.AWS_SES_SESSION_TOKEN === "string"
    ? env.AWS_SES_SESSION_TOKEN.trim()
    : "";

  if (!REGION_PATTERN.test(region) || !accessKeyId || !secretAccessKey) return null;
  return { region, accessKeyId, secretAccessKey, sessionToken };
}

function formatAmzDate(now) {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

async function signSesRequest(body, configuration, now = new Date()) {
  const { region, accessKeyId, secretAccessKey, sessionToken } = configuration;
  const host = `email.${region}.amazonaws.com`;
  const endpoint = `https://${host}${SES_PATH}`;
  const amzDate = formatAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256(body);
  const canonicalHeaderValues = {
    "content-type": "application/json",
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (sessionToken) canonicalHeaderValues["x-amz-security-token"] = sessionToken;

  const signedHeaders = Object.keys(canonicalHeaderValues).sort();
  const canonicalHeaders = signedHeaders
    .map((name) => `${name}:${canonicalHeaderValues[name]}\n`)
    .join("");
  const canonicalRequest = [
    "POST",
    SES_PATH,
    "",
    canonicalHeaders,
    signedHeaders.join(";"),
    payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${region}/${AWS_SERVICE}/${AWS_TERMINATOR}`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256(canonicalRequest),
  ].join("\n");
  const dateKey = await hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const regionKey = await hmacSha256(dateKey, region);
  const serviceKey = await hmacSha256(regionKey, AWS_SERVICE);
  const signingKey = await hmacSha256(serviceKey, AWS_TERMINATOR);
  const signature = bytesToHex(await hmacSha256(signingKey, stringToSign));
  const headers = {
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders.join(";")}, Signature=${signature}`,
    "Content-Type": "application/json",
    "X-Amz-Content-Sha256": payloadHash,
    "X-Amz-Date": amzDate,
  };
  if (sessionToken) headers["X-Amz-Security-Token"] = sessionToken;

  return { endpoint, headers };
}

function sanitizeProviderErrorCode(payload) {
  const rawCode = payload && (payload.code || payload.Code || payload.__type);
  if (typeof rawCode !== "string") return null;
  const code = rawCode.split("#").pop().split(":")[0];
  return /^[A-Za-z0-9_.-]{1,80}$/.test(code) ? code : null;
}

async function sendIntakeEmail(
  intake,
  configuration,
  submissionId,
  submittedAt,
  fetchImpl = fetch,
  now = new Date(),
  sales = null,
) {
  const message = buildMessage(intake, submissionId, submittedAt);
  if (sales) {
    message.ConfigurationSetName = SALES_CONFIGURATION;
    message.EmailTags = sales;
  }
  const body = JSON.stringify(message);
  const signedRequest = await signSesRequest(body, configuration, now);
  const response = await fetchImpl(signedRequest.endpoint, {
    method: "POST",
    headers: signedRequest.headers,
    body,
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch (error) {
    payload = null;
  }

  return {
    accepted: response.ok && payload && typeof payload.MessageId === "string" && payload.MessageId.length > 0,
    status: response.status,
    errorCode: sanitizeProviderErrorCode(payload)
      || sanitizeProviderErrorCode({ code: response.headers.get("x-amzn-errortype") }),
  };
}

function cookieValues(request, name) {
  const prefix = name + "=";
  return (request.headers.get("Cookie") || "").split(";").map(item => item.trim())
    .filter(item => item.startsWith(prefix)).map(item => item.slice(prefix.length));
}

function redirectTo(request, path, adReceipt = CLEAR_AD_RECEIPT, gaReceipt = null) {
  const response = new Response(null, {
    status: 303,
    headers: {
      Location: new URL(path, request.url).toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": adReceipt,
    },
  });
  if (gaReceipt) {
    response.headers.append("Set-Cookie", `${GA_RECEIPT_COOKIE}=${gaReceipt}; Path=/; Max-Age=120; Secure; SameSite=Lax`);
  } else if (cookieValues(request, GA_RECEIPT_COOKIE).length) {
    response.headers.append("Set-Cookie", `${GA_RECEIPT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`);
  }
  return response;
}

function intakeFailureResponse(request, status, form) {
  const intents = form.getAll("intent");
  const readiness = intents.length === 1 && intents[0] === "readiness-check";
  const params = new URLSearchParams({ status });
  // Keep the paid request type on retries even when the browser blocks storage.
  if (intents.length === 1 && intents[0] === "quickstart") params.set("intent", "quickstart");
  let path = readiness ? "/readiness-check/" : "/get-started";
  if (intents.length === 1 && intents[0] === "agent-assessment") path = "/agent-assessment/";
  if (readiness && form.get("form_variant") === "bank-claim") {
    path = BANK_CLAIM_PATH;
    const entry = bankEntryFromUrl(form.get("landing_page"), new URL(request.url).origin);
    if (entry) params.set("entry", entry);
    const campaign = form.get("utm_campaign")?.trim().toLowerCase();
    if (campaign === BANK_REVIEWER_CAMPAIGN) {
      params.set("utm_campaign", BANK_REVIEWER_CAMPAIGN);
      if (form.get("utm_source") === "chatgpt") params.set("utm_source", "chatgpt");
      if (form.get("utm_medium") === "paid") params.set("utm_medium", "paid");
    } else if (campaign === "financial-services" && form.get("utm_source") === "supplierone" && form.get("utm_medium") === "referral") {
      params.set("utm_source", "supplierone");
      params.set("utm_medium", "referral");
      params.set("utm_campaign", campaign);
    }
  }
  return redirectTo(request, `${path}?${params}#intake`);
}

function plainResponse(status, message) {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function onRequestGet(context) {
  const configuration = loadSesConfiguration(context.env);
  const verification = turnstileConfigured(context.env);
  return Response.json({
    status: configuration && verification ? "ok" : "configuration_required",
    delivery_provider: "aws_ses_v2",
    delivery_configured: Boolean(configuration),
    verification_configured: verification,
    turnstile_site_key: context.env?.TURNSTILE_SITE_KEY || null,
    schema_version: "2",
    ad_measurement_allowed: Boolean(context.request && requestMeasurementAllowed(context.request)),
  }, {
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function onRequestPost(context, runtime = {}) {
  const { request } = context;
  if (!requestHasSameOrigin(request)) return plainResponse(403, "Forbidden");

  const contentType = request.headers.get("Content-Type")?.toLowerCase().split(";", 1)[0].trim() || "";
  if (contentType !== "application/x-www-form-urlencoded") {
    return plainResponse(415, "Unsupported media type");
  }

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (declaredLength > MAX_BODY_BYTES) return plainResponse(413, "Payload too large");

  let rawBody;
  try {
    rawBody = await request.text();
  } catch (error) {
    return plainResponse(400, "Invalid request");
  }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return plainResponse(413, "Payload too large");
  }

  const form = new URLSearchParams(rawBody);
  const fail = (status) => intakeFailureResponse(request, status, form);
  const intake = normalizeFormBody(form);
  if (!intake) return fail("invalid");

  if (intake.websiteCheck) {
    return redirectTo(request, "/intake-thank-you/");
  }

  const sesConfiguration = loadSesConfiguration(context.env);
  if (!sesConfiguration) {
    console.error("AWS_SES_CONFIGURATION_MISSING");
    return fail("delivery-unavailable");
  }

  if (!await verifyTurnstile(intake.turnstileToken, request, context.env, runtime.verifyFetch || fetch)) {
    return fail("verification-failed");
  }

  const submissionId = crypto.randomUUID();
  const requestTime = runtime.now ? runtime.now() : new Date();
  const submittedAt = requestTime.toISOString();
  let session = null;
  if (intake.measurementScope === "external" && requestMeasurementAllowed(request)) {
    try { session = await readSession(context.env?.MEASUREMENT_DB, intake.measurementSession, requestTime.getTime()); }
    catch { console.error("INTAKE_MEASUREMENT_SESSION_UNAVAILABLE"); }
  }
  let sales = null;
  try { sales = await salesTags(intake, session, request, submissionId); }
  catch { console.error("SALES_MEASUREMENT_UNAVAILABLE"); }
  const send = (tags) => sendIntakeEmail(intake, sesConfiguration, submissionId, submittedAt,
    runtime.fetch || fetch, requestTime, tags);
  let delivery;
  try {
    delivery = await send(sales);
    // A definite rejection received no SES message ID. Preserve ordinary intake if
    // only the optional configuration set or its permissions are unavailable.
    if (sales && !delivery.accepted && [400, 403, 404].includes(delivery.status)
        && ["ConfigurationSetDoesNotExist", "ConfigurationSetDoesNotExistException", "NotFoundException",
            "AccessDeniedException", "BadRequestException"].includes(delivery.errorCode)) {
      console.error("SALES_MEASUREMENT_CONFIGURATION_REJECTED");
      delivery = await send(null);
    }
  } catch (error) {
    console.error("INTAKE_EMAIL_REQUEST_FAILED");
    return fail("delivery-unavailable");
  }

  if (!delivery.accepted) {
    console.error(JSON.stringify({
      type: "digitrust_intake_delivery",
      status: "rejected",
      provider_status: delivery.status,
      provider_error_code: delivery.errorCode,
      submission_id: submissionId,
    }));
    return fail("delivery-unavailable");
  }

  console.log(JSON.stringify({
    type: "digitrust_intake_delivery",
    status: "accepted",
    submission_id: submissionId,
  }));

  let adReceipt = CLEAR_AD_RECEIPT;
  let gaReceipt = null;
  try {
    const audience = intake.measurementScope === "internal" ? "internal" : session ? "external" : "unmeasured";
    if (audience === "external" && !intake.email.toLowerCase().endsWith("@digitranshq.com")) {
      if (intake.adMeasurementConsent && ["readiness-check", "engagement-guidance", "agent-assessment"].includes(intake.intent)) {
        const scope = intake.intent === "readiness-check" ? "" : "inquiry.";
        adReceipt = `${AD_RECEIPT_COOKIE}=${scope}${submissionId}.${requestTime.getTime()}; Path=/; Max-Age=120; Secure; SameSite=Lax`;
      }
      const choices = cookieValues(request, GA_CONSENT_COOKIE);
      if (choices.length === 1 && choices[0] === "yes" && new URL(request.url).origin === "https://www.digitranshq.com") {
        gaReceipt = crypto.randomUUID();
      }
    }
    recordEvent(context.env && context.env.CONVERSION_EVENTS, {
      event: "lead_submitted",
      page: "/intake-thank-you/",
      placement: "aws_ses_intake",
      bankEntry: audience === "external" && intake.bankClaim
        ? bankEntryFromUrl(intake.attribution.landing_page, new URL(request.url).origin) || BANK_OTHER_ENTRY : null,
      intent: intake.intent,
      schemaVersion: "2",
      ...(session || campaignCategories(intake.attribution)),
      audience,
    });
  } catch (error) {
    console.error("CONVERSION_ANALYTICS_WRITE_FAILED");
  }

  return redirectTo(request, intake.bankClaim ? BANK_RECEIPT_PATH : "/intake-thank-you/", adReceipt, gaReceipt);
}

export {
  AWS_SERVICE,
  INTAKE_RECIPIENT,
  INTAKE_SENDER,
  MAX_BODY_BYTES,
  SES_PATH,
  buildMessage,
  buildMessageText,
  loadSesConfiguration,
  normalizeFormBody,
  requestHasSameOrigin,
  sanitizeProviderErrorCode,
  sendIntakeEmail,
  signSesRequest,
};

