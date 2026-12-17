import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { testDatabase } from "./d1-helper.js";
import { acceptSessionEvent } from "../functions/_lib/measurement.js";
import { campaignCategories } from "../assets/measurement-schema.js";
import { onRequestPost as postMeasurement } from "../functions/api/events.js";

import {
  INTAKE_RECIPIENT,
  INTAKE_SENDER,
  MAX_BODY_BYTES,
  SES_PATH,
  loadSesConfiguration,
  normalizeFormBody,
  onRequestGet,
  onRequestPost as handlePost,
  sendIntakeEmail,
} from "../functions/api/intake.js";

const FIXED_TIME = new Date("2026-09-01T16:00:00.000Z");
const SES_ENV = Object.freeze({
  TURNSTILE_SITE_KEY: "test-sitekey",
  TURNSTILE_SECRET: "test-turnstile-secret",
  TURNSTILE_HOSTNAMES: "www.digitranshq.com",
  AWS_SES_REGION: "us-east-1",
  AWS_SES_ACCESS_KEY_ID: "AKIDEXAMPLE12345678",
  AWS_SES_SECRET_ACCESS_KEY: "test-secret-access-key-not-used-outside-tests",
});

for (const intent of ["readiness-check", "engagement-guidance", "agent-assessment"]) {
  test(`ad receipts require an accepted, opted-in, measured ${intent} request`, async () => {
    const id = "12345678-1234-4123-8123-123456789abc";
    const makeEnvironment = async () => {
      const db = testDatabase();
      await acceptSessionEvent(db, { sessionId: id, event: "session_started", source: "chatgpt", medium: "paid", campaign: "digitrust_evidence_assurance" }, FIXED_TIME.getTime());
      return { ...SES_ENV, MEASUREMENT_DB: db };
    };
    const input = { intent, email: "reviewer@example.com", ad_measurement_consent: "Agreed", measurement_scope: "external", measurement_session: id };
    const success = async () => Response.json({ MessageId: "accepted" });
    const response = await onRequestPost({ request: makeRequest(validForm(input)), env: await makeEnvironment() }, { fetch: success });
    const receipt = response.headers.get("Set-Cookie");
    const prefix = intent === "readiness-check" ? "" : "inquiry.";
    assert.ok(receipt.startsWith("__Host-digitrust_readiness_conversion=" + prefix));
    assert.match(receipt.replace(prefix, ""), /^__Host-digitrust_readiness_conversion=[0-9a-f-]{36}\.1788278400000; Path=\/; Max-Age=120; Secure; SameSite=Lax$/);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
    const withoutConsent = new URLSearchParams(validForm(input));
    withoutConsent.delete("ad_measurement_consent");
    const unmeasured = await onRequestPost({ request: makeRequest(withoutConsent), env: await makeEnvironment() }, { fetch: success });
    assert.equal(unmeasured.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
    assert.match(unmeasured.headers.get("Set-Cookie"), /Max-Age=0/);
    for (const overrides of [
      { ad_measurement_consent: "" }, { intent: "enterprise-pilot" }, { measurement_scope: "internal" },
      { measurement_scope: "unmeasured" }, { measurement_session: "" }, { email: "info@digitranshq.com" },
      { website_check: "bot" },
    ]) {
      const result = await onRequestPost({ request: makeRequest(validForm({ ...input, ...overrides })), env: await makeEnvironment() }, { fetch: success });
      assert.match(result.headers.get("Set-Cookie") || "", /Max-Age=0/);
    }
    for (const privacy of [{ header: "Sec-GPC" }, { header: "DNT" }, { cf: { country: "DE" } }, { cf: { botManagement: { verifiedBot: true } } }]) {
      const request = makeRequest(validForm(input), { headers: privacy.header ? { [privacy.header]: "1" } : {} });
      if (privacy.cf) Object.defineProperty(request, "cf", { value: privacy.cf });
      const result = await onRequestPost({ request, env: await makeEnvironment() }, { fetch: success });
      assert.match(result.headers.get("Set-Cookie"), /Max-Age=0/);
      assert.equal((await onRequestGet({ request, env: SES_ENV }).json()).ad_measurement_allowed, false);
    }
    for (const runtime of [{ fetch: async () => Response.json({}, { status: 403 }) }, { fetch: success, verifyFetch: async () => Response.json({ success: false }) }]) {
      const result = await onRequestPost({ request: makeRequest(validForm(input)), env: await makeEnvironment() }, runtime);
      assert.match(result.headers.get("Set-Cookie"), /Max-Age=0/);
      assert.notEqual(result.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
    }
  });
}

test("GA4 issues an independent receipt only for verified, accepted external inquiries with analytics consent", async () => {
  const sessionId = "12345678-1234-4123-8123-123456789abc";
  const database = testDatabase();
  await acceptSessionEvent(database, {
    sessionId, event: "session_started", source: "direct", medium: "none", campaign: "none",
  }, FIXED_TIME.getTime());
  const env = { ...SES_ENV, MEASUREMENT_DB: database };
  const fields = { email: "reviewer@example.org", measurement_scope: "external", measurement_session: sessionId };
  const consent = "__Host-dt_ga4_consent=yes";
  const receipt = "__Host-dt_ga4_lead";
  const success = async () => Response.json({ MessageId: "accepted" });
  const run = async ({ form = validForm(fields), cookie = consent, headers, cf, runtime, origin } = {}) => {
    const request = makeRequest(form, { origin, url: origin && new URL("/api/intake", origin), headers: { Cookie: cookie, ...headers } });
    if (cf) Object.defineProperty(request, "cf", { value: cf });
    return onRequestPost({ request, env: { ...env, TURNSTILE_HOSTNAMES: new URL(request.url).hostname } }, {
      fetch: success, verifyFetch: async () => Response.json({ success: true, action: "intake", hostname: new URL(request.url).hostname }),
      ...runtime,
    });
  };
  const cookies = response => response.headers.getSetCookie();
  const ga = response => cookies(response).find(value => value.startsWith(receipt + "="));
  const issued = /^__Host-dt_ga4_lead=([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}); Path=\/; Max-Age=120; Secure; SameSite=Lax$/;
  const pilot = await run();
  assert.match(ga(pilot), issued);
  assert.equal(pilot.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
  assert.ok(cookies(pilot).some(value => value.startsWith("__Host-digitrust_readiness_conversion=;")));
  const bank = await run({ form: bankClaimForm({ ...fields, ad_measurement_consent: "Agreed" }) });
  assert.equal(bank.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/bank/");
  assert.match(ga(bank), issued);
  const token = ga(bank).match(issued)[1];
  assert.notEqual(ga(pilot).match(issued)[1], token);
  assert.ok(cookies(bank).some(value => /^__Host-digitrust_readiness_conversion=[\da-f-]{36}\./.test(value) && !value.includes(token)));

  for (const options of [
    { cookie: "" }, { cookie: "__Host-dt_ga4_consent=no" },
    { cookie: "other__Host-dt_ga4_consent=yes" }, { cookie: consent + "; __Host-dt_ga4_consent=no" },
    { form: validForm({ ...fields, measurement_scope: "internal" }) },
    { form: validForm({ ...fields, measurement_session: "12345678-abcd-4123-8123-123456789abc" }) },
    { form: validForm({ ...fields, email: "staff@digitranshq.com" }) },
    { origin: "https://preview.digitranshq.pages.dev" },
    { headers: { DNT: "1" } }, { headers: { "Sec-GPC": "1" } }, { cf: { country: "DE" } },
    { cf: { botManagement: { score: 15 } } },
  ]) {
    assert.equal(ga(await run(options)), undefined, JSON.stringify(options));
  }
  for (const options of [
    { form: validForm({ ...fields, website_check: "automated" }) },
    { form: validForm({ ...fields, company: "" }) },
    { runtime: { verifyFetch: async () => Response.json({ success: false }) } },
    { runtime: { fetch: async () => Response.json({}, { status: 403 }) } },
  ]) {
    const result = await run({ ...options, cookie: consent + "; " + receipt + "=" + token });
    assert.equal(ga(result), receipt + "=; Path=/; Max-Age=0; Secure; SameSite=Lax");
  }
});

function onRequestPost(context, runtime = {}) {
  return handlePost(context, {
    now: () => FIXED_TIME,
    verifyFetch: async () => Response.json({ success: true, action: "intake", hostname: "www.digitranshq.com" }),
    ...runtime,
  });
}

function expectedAuthorization(body, configuration, now) {
  const region = configuration.AWS_SES_REGION;
  const host = `email.${region}.amazonaws.com`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = createHash("sha256").update(body).digest("hex");
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
  const canonicalHeaders = [
    "content-type:application/json",
    `host:${host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    "",
  ].join("\n");
  const canonicalRequest = [
    "POST",
    SES_PATH,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${region}/ses/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");
  const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
  const dateKey = hmac(`AWS4${configuration.AWS_SES_SECRET_ACCESS_KEY}`, dateStamp);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "ses");
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${configuration.AWS_SES_ACCESS_KEY_ID}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

function validForm(overrides = {}) {
  return new URLSearchParams({
    full_name: "DigiTrans Production Check",
    email: "info@digitranshq.com",
    company: "DigiTrans LLC",
    role: "QA",
    workflow_type: "Other",
    business_goal: "Controlled production validation only.",
    consent: "Agreed",
    intent: "enterprise-pilot",
    utm_source: "production-check",
    utm_medium: "qa",
    utm_campaign: "intake-verification",
    utm_term: "",
    utm_content: "",
    referrer: "direct",
    landing_page: "https://www.digitranshq.com/get-started",
    source_path: "/get-started",
    website_check: "",
    "cf-turnstile-response": "test-token",
    ...overrides,
  }).toString();
}

function makeRequest(body, options = {}) {
  return new Request(options.url || "https://www.digitranshq.com/api/intake", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: options.origin || "https://www.digitranshq.com",
      ...(options.headers || {}),
    },
    body,
  });
}

test("intake normalization accepts only the documented fields and choices", () => {
  const intake = normalizeFormBody(validForm());
  assert.equal(intake.fullName, "DigiTrans Production Check");
  assert.equal(intake.email, "info@digitranshq.com");
  assert.equal(intake.intent, "enterprise-pilot");
  assert.equal(intake.attribution.utm_source, "production-check");

  assert.equal(normalizeFormBody(`${validForm()}&email=duplicate@example.com`), null);
  assert.equal(normalizeFormBody(`${validForm()}&unexpected=value`), null);
  assert.equal(normalizeFormBody(validForm({ consent: "" })), null);
  assert.equal(normalizeFormBody(validForm({ email: "not-an-email" })), null);
  assert.equal(normalizeFormBody(validForm({ workflow_type: "Invented workflow" })), null);
});

test("intake health exposes configuration state without sending email", async () => {
  const configured = await onRequestGet({ env: SES_ENV });
  assert.deepEqual(await configured.json(), {
    status: "ok",
    delivery_provider: "aws_ses_v2",
    delivery_configured: true,
    verification_configured: true,
    turnstile_site_key: "test-sitekey",
    schema_version: "2",
    ad_measurement_allowed: false,
  });

  const missing = await onRequestGet({ env: {} });
  assert.equal((await missing.json()).delivery_configured, false);
  assert.equal(missing.headers.get("Cache-Control"), "no-store");
});

test("accepted SES request is SigV4-signed, redirects, and records one aggregate lead", async () => {
  const calls = [];
  const points = [];
  const response = await onRequestPost({
    request: makeRequest(validForm()),
    env: {
      ...SES_ENV,
      CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) },
    },
  }, {
    fetch: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ MessageId: "01000191a2b3c4d5-example" });
    },
    now: () => FIXED_TIME,
  });

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://email.us-east-1.amazonaws.com${SES_PATH}`);
  assert.equal(calls[0].options.headers["X-Amz-Date"], "20260901T160000Z");
  assert.equal(
    calls[0].options.headers.Authorization,
    expectedAuthorization(calls[0].options.body, SES_ENV, FIXED_TIME),
  );

  const message = JSON.parse(calls[0].options.body);
  assert.deepEqual(message.Destination.ToAddresses, [INTAKE_RECIPIENT]);
  assert.equal(message.FromEmailAddress, INTAKE_SENDER);
  assert.deepEqual(message.ReplyToAddresses, ["info@digitranshq.com"]);
  assert.match(message.Content.Simple.Body.Text.Data, /Controlled production validation only\./);
  assert.equal(calls[0].options.body.includes(SES_ENV.AWS_SES_SECRET_ACCESS_KEY), false);

  assert.equal(points.length, 1);
  assert.deepEqual(points[0].blobs, [
    "lead_submitted",
    "/intake-thank-you/",
    "aws_ses_intake",
    "enterprise-pilot",
    "2", "other", "other", "other", "unmeasured",
  ]);
});

test("SES acceptance succeeds but provider rejection fails closed", async () => {
  const accepted = await onRequestPost({
    request: makeRequest(validForm()),
    env: SES_ENV,
  }, {
    fetch: async () => Response.json({ MessageId: "accepted-message-id" }),
    now: () => FIXED_TIME,
  });
  assert.equal(accepted.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");

  const rejected = await onRequestPost({
    request: makeRequest(validForm()),
    env: SES_ENV,
  }, {
    fetch: async () => Response.json({
      __type: "com.amazon.coral.service#AccessDeniedException",
      message: "Access denied",
    }, { status: 403 }),
    now: () => FIXED_TIME,
  });
  assert.equal(
    rejected.headers.get("Location"),
    "https://www.digitranshq.com/get-started?status=delivery-unavailable#intake",
  );
  assert.equal(rejected.headers.get("X-DigiTrust-Delivery-Diagnostic"), null);
  assert.equal(rejected.headers.get("Cache-Control"), "no-store");
});

test("assisted onboarding reaches the notification and aggregate lead without being classified as a pilot", async () => {
  const messages = [];
  const points = [];
  const response = await onRequestPost({
    request: makeRequest(validForm({ intent: "assisted-onboarding" })),
    env: {
      ...SES_ENV,
      CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) },
    },
  }, {
    fetch: async (_url, options) => {
      messages.push(JSON.parse(options.body));
      return Response.json({ MessageId: "mock-onboarding-message-id" });
    },
    now: () => FIXED_TIME,
  });

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].Content.Simple.Subject.Data, "New DigiTrust Onboarding or Engagement Request");
  assert.match(messages[0].Content.Simple.Body.Text.Data, /Intent: assisted-onboarding/);
  assert.deepEqual(points.map(({ blobs }) => blobs), [[
    "lead_submitted", "/intake-thank-you/", "aws_ses_intake", "assisted-onboarding", "2", "other", "other", "other", "unmeasured",
  ]]);
});

test("Assistant-assisted onboarding preserves its source through accepted delivery", async () => {
  const messages = [];
  const points = [];
  const response = await onRequestPost({
    request: makeRequest(validForm({ intent: "assistant-onboarding" })),
    env: {
      ...SES_ENV,
      CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) },
    },
  }, {
    fetch: async (_url, options) => {
      messages.push(JSON.parse(options.body));
      return Response.json({ MessageId: "mock-onboarding-message-id" });
    },
    now: () => FIXED_TIME,
  });

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].Content.Simple.Subject.Data, "New DigiTrust Onboarding or Engagement Request");
  assert.match(messages[0].Content.Simple.Body.Text.Data, /Intent: assistant-onboarding/);
  assert.deepEqual(points.map(({ blobs }) => blobs), [[
    "lead_submitted", "/intake-thank-you/", "aws_ses_intake", "assistant-onboarding", "2", "other", "other", "other", "unmeasured",
  ]]);
});

test("SES rejection reads the sanitized AWS error type for private server-side logging", async () => {
  const delivery = await sendIntakeEmail(
    normalizeFormBody(validForm()),
    loadSesConfiguration(SES_ENV),
    "test-submission-id",
    FIXED_TIME.toISOString(),
    async () => Response.json({
      message: "The raw provider message must remain private",
    }, {
      status: 403,
      headers: { "x-amzn-errortype": "AccessDeniedException:client" },
    }),
    FIXED_TIME,
  );

  assert.equal(delivery.accepted, false);
  assert.equal(delivery.status, 403);
  assert.equal(delivery.errorCode, "AccessDeniedException");
  assert.equal(JSON.stringify(delivery).includes("raw provider message"), false);
});

test("SES transport failures do not expose provider details", async () => {
  const response = await onRequestPost({
    request: makeRequest(validForm()),
    env: SES_ENV,
  }, {
    fetch: async () => {
      throw new Error("sensitive provider detail");
    },
    now: () => FIXED_TIME,
  });

  assert.equal(response.headers.get("X-DigiTrust-Delivery-Diagnostic"), null);
  assert.equal(JSON.stringify([...response.headers]).includes("sensitive provider detail"), false);
});

test("missing email configuration fails closed without contacting a provider", async () => {
  let contacted = false;
  const response = await onRequestPost({
    request: makeRequest(validForm()),
    env: {},
  }, {
    fetch: async () => {
      contacted = true;
      return Response.json({});
    },
  });

  assert.equal(contacted, false);
  assert.equal(
    response.headers.get("Location"),
    "https://www.digitranshq.com/get-started?status=delivery-unavailable#intake",
  );
  assert.equal(response.headers.get("X-DigiTrust-Delivery-Diagnostic"), null);
});

test("honeypot submissions receive a neutral redirect without email or analytics", async () => {
  let contacted = false;
  const points = [];
  const response = await onRequestPost({
    request: makeRequest(validForm({ website_check: "automated" })),
    env: {
      ...SES_ENV,
      CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) },
    },
  }, {
    fetch: async () => {
      contacted = true;
      return Response.json({});
    },
  });

  assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
  assert.equal(contacted, false);
  assert.equal(points.length, 0);
});

test("intake endpoint rejects cross-origin, unsupported, and oversized requests", async () => {
  const crossOrigin = await onRequestPost({
    request: makeRequest(validForm(), { origin: "https://attacker.example" }),
    env: {},
  });
  assert.equal(crossOrigin.status, 403);

  const unsupported = await onRequestPost({
    request: makeRequest(validForm(), { headers: { "Content-Type": "application/json" } }),
    env: {},
  });
  assert.equal(unsupported.status, 415);

  const oversized = await onRequestPost({
    request: makeRequest("x".repeat(MAX_BODY_BYTES + 1)),
    env: {},
  });
  assert.equal(oversized.status, 413);
});

test("missing, failed, expired, wrong-host and wrong-action tokens never reach SES", async () => {
  for (const result of [{ success: false, "error-codes": ["timeout-or-duplicate"] }, { success: true, hostname: "attacker.example", action: "intake" }, { success: true, hostname: "www.digitranshq.com", action: "other" }, { success: "true", hostname: "www.digitranshq.com", action: "intake" }]) {
    let sent = 0;
    const response = await onRequestPost({ request: makeRequest(validForm()), env: SES_ENV }, {
      verifyFetch: async () => Response.json(result), fetch: async () => { sent++; return Response.json({ MessageId: "bad" }); },
    });
    assert.equal(sent, 0); assert.match(response.headers.get("Location"), /status=verification-failed/);
  }
  for (const env of [SES_ENV, { ...SES_ENV, TURNSTILE_SECRET: "" }]) {
    let contacted = 0;
    const response = await onRequestPost({ request: makeRequest(validForm({ "cf-turnstile-response": "" })), env }, {
      verifyFetch: async () => { contacted++; throw new Error("must not call"); }, fetch: async () => { contacted++; throw new Error("must not call"); },
    });
    assert.equal(contacted, 0); assert.match(response.headers.get("Location"), /status=verification-failed/);
  }
});

test("Turnstile network, invalid JSON and HTTP failures fail closed", async () => {
  for (const verifyFetch of [async () => { throw new Error("offline"); }, async () => new Response("not json"), async () => Response.json({ success: true, action: "intake", hostname: "www.digitranshq.com" }, { status: 503 })]) {
    let sent = false;
    await onRequestPost({ request: makeRequest(validForm()), env: SES_ENV }, { verifyFetch, fetch: async () => { sent = true; throw new Error("must not call"); } });
    assert.equal(sent, false);
  }
});

test("a replayed token cannot send a second notification or increment the accepted-inquiry count", async () => {
  const points = []; let verifications = 0; let sent = 0;
  const env = { ...SES_ENV, CONVERSION_EVENTS: { writeDataPoint: (p) => points.push(p) } };
  const runtime = {
    verifyFetch: async (url, options) => {
      assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
      assert.equal(options.body.get("secret"), SES_ENV.TURNSTILE_SECRET);
      assert.equal(options.body.has("remoteip"), false);
      return Response.json({ success: verifications++ === 0, action: "intake", hostname: "www.digitranshq.com" });
    },
    fetch: async (_url, options) => {
      sent++;
      assert.equal(options.body.includes("test-token"), false);
      assert.equal(options.body.includes(SES_ENV.TURNSTILE_SECRET), false);
      return Response.json({ MessageId: "accepted-once" });
    },
  };
  await onRequestPost({ request: makeRequest(validForm()), env }, runtime);
  await onRequestPost({ request: makeRequest(validForm()), env }, runtime);
  assert.equal(sent, 1); assert.equal(points.length, 1);
});

test("internal inquiries stay separate and a session-lookup outage does not lose accepted delivery", async () => {
  for (const scope of ["internal", "external"]) {
    const points = [];
    const env = { ...SES_ENV, MEASUREMENT_DB: { prepare: () => { throw new Error("offline"); } }, CONVERSION_EVENTS: { writeDataPoint: (p) => points.push(p) } };
    const response = await onRequestPost({ request: makeRequest(validForm({ measurement_scope: scope, measurement_session: "12345678-1234-4123-8123-123456789abc" })), env }, { fetch: async () => Response.json({ MessageId: "accepted" }) });
    assert.match(response.headers.get("Location"), /intake-thank-you/);
    assert.equal(points.length, 1); assert.equal(points[0].blobs[8], scope === "internal" ? "internal" : "unmeasured");
    assert.equal(JSON.stringify(points).includes("12345678"), false);
  }
});


test("accepted inquiries link only to active measured sessions and retain first-session categories", async () => {
  const db = testDatabase(); const points = [];
  const id = "12345678-1234-4123-8123-123456789abc";
  await acceptSessionEvent(db, { sessionId: id, event: "intake_started", source: "aws", medium: "referral", campaign: "aws-cosell" }, FIXED_TIME.getTime());
  const env = { ...SES_ENV, MEASUREMENT_DB: db, CONVERSION_EVENTS: { writeDataPoint: (p) => points.push(p) } };
  await onRequestPost({ request: makeRequest(validForm({ measurement_scope: "external", measurement_session: id })), env }, { fetch: async () => Response.json({ MessageId: "accepted" }) });
  assert.deepEqual(points[0].blobs.slice(5), ["aws", "referral", "aws-cosell", "external"]);
  assert.equal(JSON.stringify(points).includes(id), false);
});

test("accepted readiness inquiry binds the campaign to its email and measured submission", async () => {
  const db = testDatabase(); const points = []; const messages = [];
  const id = crypto.randomUUID();
  await acceptSessionEvent(db, { sessionId: id, event: "readiness_intake_started", source: "chatgpt", medium: "paid", campaign: "digitrust_evidence_assurance" }, FIXED_TIME.getTime());
  const response = await onRequestPost({
    request: makeRequest(validForm({ intent: "readiness-check", utm_source: "chatgpt", utm_medium: "paid", utm_campaign: "digitrust_evidence_assurance", measurement_scope: "external", measurement_session: id, source_path: "/readiness-check/" })),
    env: { ...SES_ENV, MEASUREMENT_DB: db, CONVERSION_EVENTS: { writeDataPoint: (p) => points.push(p) } },
  }, { fetch: async (_url, options) => { messages.push(JSON.parse(options.body)); return Response.json({ MessageId: "readiness-accepted" }); } });
  assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].Content.Simple.Subject.Data, "New DigiTrust Readiness Check Request");
  assert.match(messages[0].Content.Simple.Body.Text.Data, /Intent: readiness-check/);
  assert.match(messages[0].Content.Simple.Body.Text.Data, /UTM campaign: digitrust_evidence_assurance/);
  assert.match(messages[0].Content.Simple.Body.Text.Data, /Submission ID: [a-f0-9-]+/);
  assert.deepEqual(points.map((p) => p.blobs), [["lead_submitted", "/intake-thank-you/", "aws_ses_intake", "readiness-check", "2", "chatgpt", "paid", "digitrust_evidence_assurance", "external"]]);
  assert.equal(JSON.stringify(points).includes(id), false);
});

test("a bank reviewer pilot session retains its campaign through an opted-in readiness submission", async () => {
  const attribution = { utm_source: "chatgpt", utm_medium: "paid", utm_campaign: "bank_reviewer_pilot" };
  const sessionId = crypto.randomUUID();
  const points = [];
  const env = { ...SES_ENV, MEASUREMENT_DB: testDatabase(), CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) } };
  const request = new Request("https://www.digitranshq.com/api/events", {
    method: "POST",
    headers: { Origin: "https://www.digitranshq.com", "Content-Type": "application/json" },
    body: JSON.stringify({
      event: "session_started", page: "/readiness-check/", placement: "page", intent: "readiness-check",
      schema_version: "2", session_id: sessionId, ...campaignCategories(attribution),
    }),
  });
  const measured = await postMeasurement({ request, env }, { now: () => FIXED_TIME.getTime() });
  assert.equal(measured.status, 204);

  const form = validForm({ ...attribution, intent: "readiness-check", email: "reviewer@example.com",
    measurement_scope: "external", measurement_session: sessionId, ad_measurement_consent: "Agreed" });
  const accepted = await onRequestPost({ request: makeRequest(form), env }, {
    fetch: async () => Response.json({ MessageId: "accepted-pilot-fixture" }),
  });
  assert.match(accepted.headers.get("Set-Cookie"), /^__Host-digitrust_readiness_conversion=[0-9a-f-]{36}\./);
  assert.deepEqual(points.map((point) => [point.blobs[0], ...point.blobs.slice(5)]), [
    ["session_started", "chatgpt", "paid", "bank_reviewer_pilot", "external"],
    ["lead_submitted", "chatgpt", "paid", "bank_reviewer_pilot", "external"],
  ]);
});

test("readiness failures return to the offer and never count as accepted inquiries", async () => {
  for (const [status, overrides, runtime] of [
    ["invalid", { email: "invalid" }, {}],
    ["verification-failed", {}, { verifyFetch: async () => Response.json({ success: false }) }],
    ["delivery-unavailable", {}, { fetch: async () => Response.json({ code: "MessageRejected" }, { status: 400 }) }],
    ["delivery-unavailable", {}, { fetch: async () => { throw new Error("unavailable"); } }],
  ]) {
    const points = [];
    const response = await onRequestPost({ request: makeRequest(validForm({ intent: "readiness-check", ...overrides })), env: { ...SES_ENV, CONVERSION_EVENTS: { writeDataPoint: (p) => points.push(p) } } }, runtime);
    assert.equal(response.headers.get("Location"), `https://www.digitranshq.com/readiness-check/?status=${status}#intake`);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(points.length, 0);
  }
});

function bankClaimForm(overrides = {}) {
  return new URLSearchParams({
    intent: "readiness-check",
    form_variant: "bank-claim",
    vendor_claim: "The vendor says training is disabled for its business plan.",
    full_name: "Example Reviewer",
    company: "Fictional Bank",
    email: "reviewer@example.org",
    consent: "Agreed",
    "cf-turnstile-response": "test-token",
    ...overrides,
  });
}

test("bank notifications carry the claim, optional date, reply address and actual campaign only", async () => {
  const paid = { utm_campaign: "bank_reviewer_pilot", utm_source: "chatgpt", utm_medium: "paid" };
  for (const fields of [{ ...paid, decision_date: "2028-02-29" }, { vendor_claim: "https://vendor.example/public-terms" }]) {
    const submitted = bankClaimForm(fields);
    const messages = [];
    const points = [];
    const response = await onRequestPost({
      request: makeRequest(submitted),
      env: { ...SES_ENV, CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) } },
    }, { fetch: async (_url, options) => {
      messages.push(JSON.parse(options.body));
      return Response.json({ MessageId: "simulated-acceptance" });
    } });
    assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/bank/");
    assert.match(response.headers.get("Set-Cookie"), /Max-Age=0/);
    assert.equal(messages.length, 1);
    const [message] = messages;
    assert.deepEqual(message.Destination.ToAddresses, ["info@digitranshq.com"]);
    assert.deepEqual(message.ReplyToAddresses, [submitted.get("email")]);
    assert.equal(message.Content.Simple.Subject.Data, "New DigiTrust Readiness Check Request");
    const lines = message.Content.Simple.Body.Text.Data.split("\n");
    for (const line of [
      "Bank: Fictional Bank", "Full name: Example Reviewer", "Work email: reviewer@example.org",
      "Public vendor claim or link: " + submitted.get("vendor_claim"),
      "Written review reply template",
      "Decision date: " + (fields.decision_date || "Not provided"),
      "UTM campaign: " + (fields.utm_campaign || "Not provided"),
    ]) assert.ok(lines.includes(line), line);
    assert.equal(lines.at(-1), "https://www.digitranshq.com/get-started?intent=quickstart#intake");
    assert.equal(points.length, 1);
    assert.equal(points[0].blobs[7], fields.utm_campaign || "none");
    for (const name of ["email", "company", "full_name", "vendor_claim", "decision_date"]) {
      if (submitted.get(name)) assert.ok(!JSON.stringify(points).includes(submitted.get(name)));
    }
  }
});

test("an accepted opted-in bank form uses the existing measured readiness receipt", async () => {
  const sessionId = crypto.randomUUID();
  const db = testDatabase();
  await acceptSessionEvent(db, { sessionId, event: "readiness_intake_started",
    source: "chatgpt", medium: "paid", campaign: "bank_reviewer_pilot" }, FIXED_TIME.getTime());
  const points = [];
  const response = await onRequestPost({
    request: makeRequest(bankClaimForm({ measurement_session: sessionId, measurement_scope: "external", ad_measurement_consent: "Agreed" })),
    env: { ...SES_ENV, MEASUREMENT_DB: db, CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) } },
  }, { fetch: async () => Response.json({ MessageId: "simulated-acceptance" }) });
  assert.equal(response.headers.get("Location"), "https://www.digitranshq.com/intake-thank-you/bank/");
  assert.match(response.headers.get("Set-Cookie"), /^__Host-digitrust_readiness_conversion=[0-9a-f-]{36}\./);
  assert.deepEqual(points.map((point) => point.blobs.slice(5)), [["chatgpt", "paid", "bank_reviewer_pilot", "external", "other_bank_form"]]);
});

test("an accepted bank request keeps its measured SupplierOne invitation source", async () => {
  const landing = new URL("https://www.digitranshq.com/readiness-check/bank/?utm_source=supplierone&utm_medium=referral&utm_campaign=financial-services");
  const tags = Object.fromEntries(landing.searchParams);
  const sessionId = crypto.randomUUID();
  const points = [];
  const env = { ...SES_ENV, MEASUREMENT_DB: testDatabase(), CONVERSION_EVENTS: { writeDataPoint: point => points.push(point) } };
  const event = { event: "bank_form_started", page: "/readiness-check/", placement: "other_bank_form", intent: "readiness-check",
    schema_version: "2", session_id: sessionId, ...campaignCategories(tags) };
  const measured = await postMeasurement({ request: makeRequest(JSON.stringify(event), {
    url: landing.origin + "/api/events", headers: { "Content-Type": "application/json" },
  }), env }, { now: () => FIXED_TIME.getTime() });
  assert.equal(measured.status, 204);
  const form = bankClaimForm({ landing_page: landing.href, measurement_scope: "external", measurement_session: sessionId });
  const accepted = await onRequestPost({ request: makeRequest(form, { headers: { Cookie: "__Host-dt_ga4_consent=yes" } }), env },
    { fetch: async () => Response.json({ MessageId: "simulated-acceptance" }) });
  assert.equal(accepted.headers.get("Location"), landing.origin + "/intake-thank-you/bank/");
  assert.ok(accepted.headers.getSetCookie().some(cookie => /^__Host-dt_ga4_lead=[a-f0-9-]{36};/.test(cookie)));
  assert.deepEqual(points.map(point => point.blobs[0]), ["session_started", "bank_form_started", "lead_submitted"]);
  assert.deepEqual(points.at(-1).blobs.slice(5), ["supplierone", "referral", "financial-services", "external", "other_bank_form"]);
});

test("only accepted, measured bank requests carry an allowlisted referring link", async () => {
  const sessionId = crypto.randomUUID();
  const db = testDatabase();
  await acceptSessionEvent(db, { sessionId, event: "session_started", source: "aws",
    medium: "referral", campaign: "aws-cosell" }, FIXED_TIME.getTime());
  const origin = "https://www.digitranshq.com";
  for (const [landing, expected] of [
    [origin + "/readiness-check/bank/?entry=homepage_hero", "homepage_hero"],
    [origin + "/readiness-check/bank/?entry=homepage_example", "homepage_example"],
    [origin + "/readiness-check/bank/?entry=financial_services", "financial_services"],
    [origin + "/readiness-check/bank/?utm_source=chatgpt&utm_medium=referral", undefined],
    [origin + "/readiness-check/?utm_source=chatgpt&utm_medium=paid&utm_campaign=bank_reviewer_pilot", undefined],
    [origin + "/readiness-check/?entry=homepage_example", undefined],
    ["https://example.org/readiness-check/bank/?entry=homepage_example", undefined],
    [origin + "/readiness-check/bank/?entry=private", undefined],
    [origin + "/readiness-check/bank/?entry=homepage_example&entry=financial_services", undefined],
  ]) {
    const points = [];
    const submitted = bankClaimForm({ landing_page: landing, measurement_session: sessionId, measurement_scope: "external" });
    const env = { ...SES_ENV, MEASUREMENT_DB: db, CONVERSION_EVENTS: { writeDataPoint: point => points.push(point) } };
    const response = await onRequestPost({ request: makeRequest(submitted), env },
      { fetch: async () => Response.json({ MessageId: "simulated-acceptance" }) });
    assert.equal(response.status, 303);
    assert.equal(points.length, 1);
    assert.equal(points[0].blobs[0], "lead_submitted");
    assert.equal(points[0].blobs[9], expected || "other_bank_form");
    submitted.delete("vendor_claim");
    const retry = await onRequestPost({ request: makeRequest(submitted), env });
    assert.equal(new URL(retry.headers.get("Location")).searchParams.get("entry"), expected || null);
    assert.equal(points.length, 1);
  }
});

test("bank review requires a claim and validates the optional date and purpose", () => {
  for (const fields of [{ vendor_claim: "  " }, { vendor_claim: "a".repeat(1201) }, { decision_date: "2027-02-29" },
    { decision_date: "2026-13-04" }, { decision_date: "December" }, { intent: "quickstart" },
    { form_variant: "unknown" }, { consent: "" }, { email: "bad" }]) {
    assert.equal(normalizeFormBody(bankClaimForm(fields)), null);
  }
  for (const name of ["vendor_claim", "full_name", "company", "email", "form_variant"]) {
    const data = bankClaimForm();
    data.delete(name);
    assert.equal(normalizeFormBody(data), null);
  }
  assert.equal(normalizeFormBody(validForm({ vendor_claim: "unexpected" })), null);
  assert.equal(normalizeFormBody(validForm({ decision_date: "2026-12-01" })), null);
});

test("a bank form retry retains the offer and recognized campaign tags", async () => {
  const paid = { utm_campaign: "bank_reviewer_pilot", utm_source: "chatgpt", utm_medium: "paid" };
  const invitation = { utm_campaign: "financial-services", utm_source: "supplierone", utm_medium: "referral" };
  for (const [overrides, runtime, status, expectedTags = {}] of [
    [{ vendor_claim: "", utm_campaign: "other", utm_source: "private@example.org" }, {}, "invalid"],
    [paid, { verifyFetch: async () => Response.json({ success: false }) }, "verification-failed", paid],
    [{ ...invitation, vendor_claim: "" }, {}, "invalid", invitation],
    [{ ...invitation, utm_medium: "private@example.org", vendor_claim: "" }, {}, "invalid"],
    [{}, { fetch: async () => Response.json({}, { status: 503 }) }, "delivery-unavailable"],
  ]) {
    const points = [];
    const response = await onRequestPost({
      request: makeRequest(bankClaimForm(overrides)),
      env: { ...SES_ENV, CONVERSION_EVENTS: { writeDataPoint: (point) => points.push(point) } },
    }, runtime);
    const retry = new URL(response.headers.get("Location"));
    assert.equal(retry.pathname, "/readiness-check/bank/");
    assert.equal(retry.hash, "#intake");
    assert.deepEqual(Object.fromEntries(retry.searchParams), { status, ...expectedTags });
    assert.equal(points.length, 0);
    assert.match(response.headers.get("Set-Cookie"), /Max-Age=0/);
  }
});

test("the normal QuickStart entry point adds sales tags only to consented, validated, accepted intake", async () => {
  const id = "5507ea25-71ee-443f-a0d4-f793cf69144b";
  const db = testDatabase();
  await acceptSessionEvent(db, {sessionId:id,event:"session_started",source:"chatgpt",medium:"paid",campaign:"bank_reviewer_pilot"}, FIXED_TIME.getTime());
  const input = {intent:"quickstart",email:"reviewer@example.invalid",measurement_scope:"external",measurement_session:id,
    sales_measurement_consent:"Agreed",review_experience:"tried",sales_click_ref:"fictional-click",landing_page:"https://www.digitranshq.com/get-started?oppref=fictional-click"};
  const sent = [];
  const ses = async (_url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    return Response.json({MessageId:"synthetic-success"});
  };
  const env = {...SES_ENV,MEASUREMENT_DB:db};
  const call = (fields,rt={}) => onRequestPost({request:makeRequest(validForm(fields)),env},{fetch:ses,...rt});
  const response=await call(input);
  assert.equal(response.status,303);
  assert.equal(sent[0].ConfigurationSetName,"digitrans-sales-attribution");
  assert.ok(sent[0].EmailTags.some(t=>t.Name==="dt_stage" && t.Value==="quickstart"));
  assert.doesNotMatch(sent[0].Content.Simple.Body.Text.Data,/fictional-click/);
  assert.doesNotMatch(response.headers.get("Set-Cookie"),/digitrust_readiness_conversion=[0-9a-f]/);
  const ordinary={...input};delete ordinary.sales_measurement_consent;
  await call({...ordinary,ad_measurement_consent:"Agreed"});
  assert.equal(sent[1].EmailTags,undefined);
  await call({...input,measurement_scope:"internal"});
  assert.equal(sent[2].ConfigurationSetName,undefined);
  await call(input,{verifyFetch:async()=>Response.json({success:false})});
  assert.equal(sent.length,3);
  const fallback=[];
  const safe=await call(input,{fetch:async (url,opts)=>{
    const body=JSON.parse(opts.body);fallback.push(body);
    return body.ConfigurationSetName?Response.json({code:"NotFoundException"},{status:404}):ses(url,opts);
  }});
  assert.equal(safe.status,303);
  assert.equal(fallback.length,2);
  assert.equal(fallback[1].ConfigurationSetName,undefined);
  assert.equal(fallback[0].Content.Simple.Headers[1].Value,fallback[1].Content.Simple.Headers[1].Value);
});


test("assessment requests get a distinct inbox subject and return to the assessment on failure", async () => {
  const form = validForm({ intent: "agent-assessment", email: "reviewer@example.com" });
  const result = await onRequestPost({ request: makeRequest(form), env: SES_ENV }, {
    fetch: async (_, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.Content.Simple.Subject.Data, "New DigiTrust Agent Reliability Assessment Request");
      return Response.json({ MessageId: "accepted" });
    },
  });
  assert.equal(new URL(result.headers.get("Location")).pathname, "/intake-thank-you/");
  const failure = await onRequestPost({ request: makeRequest(form), env: SES_ENV }, {
    fetch: async () => Response.json({}, { status: 503 }),
  });
  const retry = new URL(failure.headers.get("Location"));
  assert.equal(retry.pathname, "/agent-assessment/");
  assert.equal(retry.hash, "#intake");
  assert.match(failure.headers.get("Set-Cookie"), /Max-Age=0/);
});
