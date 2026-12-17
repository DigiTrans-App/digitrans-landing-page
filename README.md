# DigiTrans landing page

Static source for [digitranshq.com](https://www.digitranshq.com), deployed with Cloudflare Pages.

## Local preview

No build step is required. From the repository root:

```bash
python3 -m http.server 8000
```

Open `http://127.0.0.1:8000/`. The plain Python server does not reproduce Cloudflare Pages clean-URL redirects, so preview `get-started.html` locally when testing that source file.

## Deployment contract

- Cloudflare Pages publishes the repository root as a static site.
- Extensionless public URLs are canonical; for example, `/get-started`.
- `_headers` defines security headers applied by Cloudflare Pages.
- `vercel.json` remains as a compatibility configuration and must point to the same canonical URLs.
- Pull requests run HTML, claims, links, plain-language, commercial-detail, JavaScript, and local static smoke checks.

## Intake delivery

The onboarding and engagement form posts to the same-origin `/api/intake` Cloudflare Pages Function. Setup links use the `assisted-onboarding` intent; pilot links retain their distinct pilot intents. The Function validates an allowlisted URL-encoded payload, rejects oversized or cross-origin requests, handles the honeypot without sending mail, and sends a plain-text notification to the fixed `info@digitranshq.com` recipient through the Amazon SES v2 HTTPS API.

The recipient, sender, subject, SES service, and API path are fixed in source. AWS Signature Version 4 is generated with Web Crypto inside the Function; no AWS SDK or browser credential is used. Configure `AWS_SES_REGION`, `AWS_SES_ACCESS_KEY_ID`, and `AWS_SES_SECRET_ACCESS_KEY` in both the Preview and Production Pages environments under **Settings > Variables and Secrets**. Store both credential values as encrypted secrets. `AWS_SES_SESSION_TOKEN` is supported only when temporary credentials are intentionally used.

In the selected AWS Region, verify `notify.digitranshq.com` as an SES sending identity with Easy DKIM and add the generated CNAME records to Cloudflare DNS. If the SES account remains in the sandbox, also verify `info@digitranshq.com` as a recipient identity. The customer address is only the message's Reply-To address, so the fixed-recipient workflow can operate safely in the sandbox. Do not enable Cloudflare Email Routing or change the Microsoft 365 MX records.

Follow [`docs/aws-ses-intake-setup.md`](docs/aws-ses-intake-setup.md) for the exact DNS, least-privilege IAM, Pages-secret, verification, and credential-rotation procedure.

After changing the secret or email configuration, redeploy the relevant Pages environment. `GET /api/intake` is a non-writing health check and must report:

```json
{"status":"ok","delivery_provider":"aws_ses_v2","delivery_configured":true,"verification_configured":true,"turnstile_site_key":"<public sitekey>","schema_version":"2"}
```

Configure `TURNSTILE_SITE_KEY`, encrypted `TURNSTILE_SECRET`, and `TURNSTILE_HOSTNAMES` in each environment. Production accepts only `digitranshq.com,www.digitranshq.com`; preview uses a separate widget and `digitranshq.pages.dev,*.digitranshq.pages.dev`. The server requires a successful, single-use token with action `intake` and the exact request hostname.

The Function redirects to `/intake-thank-you/` only after Turnstile verification and SES acceptance of the fixed-recipient message with a message ID. Configuration, signing, and provider failures return the visitor to the form with a visible retry message. Submitted field values appear only in the SES delivery request and resulting DigiTrans mailbox message; the Function never logs or stores them.

## Visitor and conversion measurement

See [the measurement guide](docs/visitor-analytics.md) for definitions, configuration, internal exclusions, and campaign links.

Schema 2 measures short-lived browser sessions and engaged sessions, followed by the existing CTA, Assistant, sample-record and inquiry stages. Each browser stage counts at most once per session in a transactional D1 deduplication store. Session identifiers and hashes do not enter Analytics Engine. Schema-1 history remains available separately and must not be combined with the new session funnel.

Browser measurement honors GPC/DNT, suppresses webdriver and internally excluded browsers, and starts only on a visible page. The server also excludes EU countries and bot classifications when supplied by Cloudflare. The Free plan does not provide full Enterprise bot scoring. These are screened browser sessions, not verified unique people.

The existing Analytics Engine bindings remain:

| Environment | Binding | Dataset |
| --- | --- | --- |
| Production | `CONVERSION_EVENTS` | `digitrust_conversion_events` |
| Preview | `CONVERSION_EVENTS` | `digitrust_conversion_events_preview` |

Add a separate `MEASUREMENT_DB` D1 binding for each environment and apply [visitor-sessions.sql](docs/sql/visitor-sessions.sql). Configure bindings in the Cloudflare Pages dashboard/API; do not add Wrangler configuration that replaces the existing project settings. `GET /api/events` must report `status: ok`, `durable_storage: true`, `session_deduplication: true`, and `schema_version: "2"`.

| Analytics Engine column | Meaning |
| --- | --- |
| `blob1` | Event name |
| `blob2` | Approved page path |
| `blob3` | Fixed placement |
| `blob4` | Fixed intent |
| `blob5` | Schema version |
| `blob6`, `blob7`, `blob8` | Fixed source, medium, campaign categories |
| `blob9` | `external`, `internal`, or `unmeasured` |
| `double1` | Count (`1`) |

`lead_submitted` remains server-only and occurs only after Turnstile verification and SES acceptance. An accepted inquiry is not a qualified prospect. Its audience is `external` only when an active measured session is present; other inquiries appear separately as `unmeasured` or `internal`. Raw personal form fields and verification tokens never enter aggregate analytics.

### OpenAI Ads landing pages and readiness-check conversion

The **DigiTrans Website** Web source and **Readiness Check Submitted** conversion use the standard `lead_created` event. The public Pixel ID is in `assets/ad-conversions.js`; no conversion API secret is stored in the browser or repository.

The homepage and both readiness-check pages offer a separate, optional OpenAI ad-measurement choice near the introduction. The checkbox is off by default. On the two forms, its HTML `form` attribute links it to the existing request. Earlier choices still cover valid pending receipts. Visitors must opt in again to allow the expanded scope in this tab.

An eligible opt-in loads the SDK and sends one `page_viewed` per displayed landing page with a fixed page label. Each of the following custom events can fire once per page after consent. All events set `opt_out: true` and exclude raw form values from their payloads.

- `sample_link_clicked` records a click on a fictional sample link.
- `demo_link_clicked` records a click on a demo link. It does not establish whether the visitor ran the demo.
- `review_form_started` records the first nonempty edit to a review field. Focus, checkboxes, and hidden fields do not count. Starting a form before consent never produces a form-start event on that page.

The status message reflects SDK availability. Only Ads Manager can confirm receipt. GPC/DNT, internal, automation, preview-host and server-side regional/bot exclusions apply. Same-origin campaign links forward an existing `oppref` without adding it to campaign storage or aggregate analytics. The Pixel manages attribution cookies after consent. The checkbox and privacy notice explain automatic advanced matching.

The general inquiry form offers a separate unchecked option for `engagement-guidance` only. It never loads the ad SDK on the form. The confirmation page pairs a scoped receipt with a one-use tab choice. Neither a prior landing opt-in nor sales consent authorizes this event. The agent assessment uses this same opt-in and a fixed agent-assessment intent. Its dedicated inbox subject and lead_submitted intent distinguish it from general requests. Count assessment_viewed, assessment_example_changed, research_report_clicked and assessment_inquiry_clicked as first-party engagement only. All three accepted inquiry types share the existing lead goal. Its historical name “Readiness Check Submitted” predates this change. Count these as inquiries, not qualified sales.

Only a readiness check or general inquiry with explicit ad consent, an active external measured session, successful Turnstile verification and accepted SES delivery receives a two-minute confirmation cookie. DigiTrans work-email submissions are excluded. The thank-you page consumes the receipt once and sends `lead_created` with the submission ID for deduplication and `opt_out: true`. Direct visits, reloads, failed requests, internal tests and other inquiry intents do not create leads. Transport is best effort; no event receipt or ad attribution is claimed from local tests alone. Do not send fabricated production leads to test reporting.

Run `npm test` for receipt issuance, privacy exclusions, SDK queuing and duplicate prevention. Preview hosts intentionally do not send OpenAI events. Production verification should check the deployed asset and settings, then await a genuine eligible inquiry before claiming received or attributed conversions.

### Sales measurement after a ChatGPT referral

The optional sales-measurement choice connects an accepted request to later QuickStart activity and a buyer-confirmed paid AWS Marketplace agreement. The private AWS sales processor handles matching and advertising delivery. The receipt ID in the intake email identifies the request during sales follow-up.

### One-click Windows report

Double-click `Check-Analytics.bat` for a seven-day report, or run:

```powershell
.\Check-Analytics.bat -Days 30
.\Check-Analytics.bat -Environment Preview
.\Check-Analytics.bat -ForgetToken
```

The script uses a fixed aggregate query and only **Account > Account Analytics > Read** permission. Tokens stay encrypted with Windows DPAPI in `%LOCALAPPDATA%\DigiTrust`, outside the repository. No token is printed. The report separates schema-2 external sessions, unmeasured inquiries, internal traffic and legacy events. Sample-adjusted counts remain estimates; it does not calculate conversion rates across incompatible cohorts or count unique people. Qualification remains in the sales process.

`Check-Preview-Analytics.bat` checks only the preview dataset. Analytics Engine is the aggregate sink; write failures can undercount, and D1 deduplication does not make the two services an atomic transaction. Measurement failures do not block browsing or inquiry delivery. The optional browser Zaraz mirror has been removed so it cannot bypass server-side exclusions or deduplication.

Do not add secrets, customer data, deployment credentials, or private commercial terms to the repository.
