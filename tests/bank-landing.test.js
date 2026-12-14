import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizePath } from "../assets/analytics.js";
import { onRequest } from "../functions/readiness-check/index.js";

const origin = "https://www.digitranshq.com";
const paidUrl = origin + "/readiness-check/?utm_source=chatgpt&utm_medium=paid&utm_campaign=bank_reviewer_pilot&oppref=fixture";

test("the pilot landing serves the bank form at the original ad URL for GET and HEAD", async () => {
  for (const method of ["GET", "HEAD"]) {
    const request = new Request(paidUrl, { method });
    const response = await onRequest({
      request,
      env: { ASSETS: { fetch: async (asset) => {
        assert.equal(asset.url, origin + "/readiness-check/bank/");
        assert.equal(asset.method, method);
        return new Response(method === "GET" ? "bank form" : null);
      } } },
      next: () => assert.fail("unexpected fallback"),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(await response.text(), method === "GET" ? "bank form" : "");
    assert.equal(request.url, paidUrl);
  }
});

test("generic readiness visits and other campaigns use the existing landing", async () => {
  for (const query of ["", "?utm_campaign=digitrust_evidence_assurance", "?utm_source=chatgpt"]) {
    const response = await onRequest({
      request: new Request(origin + "/readiness-check/" + query),
      next: () => new Response("generic form"),
    });
    assert.equal(await response.text(), "generic form");
  }
});

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("the homepage leads with DigiTrust and lets visitors choose their industry", () => {
  const home = read("index.html");
  const hero = home.match(/<section[^>]+aria-labelledby="hero-title"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.match(hero, /Adopt AI with Confidence/);
  assert.match(hero, /AI Evidence &amp; Assurance/);
  assert.doesNotMatch(hero, /bank vendor review|for your bank|bank in the next|bank-claim/i);
  assert.doesNotMatch(home, /href="\/readiness-check\/bank\//);
  for (const industry of ["financial-services", "healthcare", "government"]) {
    const destination = 'href="/' + industry + '/" data-campaign-link';
    assert.ok(hero.indexOf(destination) > hero.indexOf("AI Evidence &amp; Assurance"));
    assert.ok(hero.indexOf(destination) < hero.indexOf("ad_measurement_consent"));
  }
  assert.match(read("financial-services/index.html"), /href="\/readiness-check\/bank\/\?entry=financial_services" data-campaign-link/);
  assert.match(read("healthcare/index.html"), /intent=healthcare-pilot/);
});

test("an explicit workflow review wins over a carried bank campaign without losing attribution", async () => {
  for (const path of ["index.html", "healthcare/index.html", "government/index.html"]) {
    const links = [...read(path).matchAll(/href="(\/readiness-check\/[^"]*)" data-campaign-link/g)];
    assert.ok(links.length > 0, path);
    for (const [, href] of links) {
      const url = new URL(href, origin);
      for (const [key, value] of new URL(paidUrl).searchParams) url.searchParams.set(key, value);
      assert.equal(url.pathname, "/readiness-check/");
      const request = new Request(url);
      const response = await onRequest({ request, next: () => new Response("generic form") });
      assert.equal(await response.text(), "generic form");
      assert.equal(request.url, url.href);
    }
  }
});

test("the bank form and receipt use the existing readiness and conversion scripts", () => {
  const page = read("readiness-check/bank/index.html");
  assert.match(page, /action="\/api\/intake" method="POST"/);
  assert.match(page, /name="intent" id="intent" value="readiness-check" data-fixed-intent/);
  assert.match(page, /name="form_variant" value="bank-claim"/);
  assert.match(page, /<textarea[^>]+name="vendor_claim"[^>]+required/);
  assert.match(page, /name="decision_date" type="date" \/>/);
  assert.match(page, /name="utm_campaign" id="utm_campaign" value=""/);
  assert.doesNotMatch(page, /name="(?:workflow_type|business_goal)"/);
  assert.match(page, /A fictional review/);
  assert.ok(page.includes('href="#vendor_claim">Start my review</a>'));
  assert.ok(page.indexOf('href="#vendor_claim"') < page.indexOf('id="example"'));
  assert.match(page, /<textarea id="vendor_claim"/);
  assert.match(page, /href="#example">See what a written review looks like/);
  assert.ok(page.indexOf('id="example"') < page.indexOf('<form '));
  assert.match(page, /What evidence would you put in the renewal file\?/);
  assert.match(page, /Request my written claim review/);
  assert.match(page, /\/assets\/intake-verification\.js/);
  const receipt = read("intake-thank-you/bank/index.html");
  assert.match(receipt, /We received your claim review request/);
  assert.match(receipt, /href="\/get-started\?intent=quickstart#intake"[^>]*>request a paid Evidence Packet QuickStart</);
  for (const markup of [page, receipt]) assert.match(markup, /\/assets\/ad-conversions\.js/);
  assert.equal(normalizePath("/readiness-check/bank/"), "/readiness-check/");
  assert.equal(normalizePath("/intake-thank-you/bank/"), "/intake-thank-you/");
});
