import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const page = read("mcp/index.html");
const server = JSON.parse(read("mcp/server.json"));
const endpoint = "https://mcp.digitranshq.com/mcp";
const guide = "https://www.digitranshq.com/mcp/";

test("the MCP guide, sitemap and public metadata agree on one direct connection", () => {
  for (const path of ["index.html", "evidence-assistant/index.html"]) {
    assert.ok(read(path).includes('href="/mcp/"'), path);
  }
  assert.ok(read("sitemap.xml").includes("<loc>" + guide + "</loc>"));
  assert.equal(server.name, "io.github.DigiTrans-App/digitrust");
  assert.equal(server.title, "DigiTrust Evidence Assistant");
  assert.ok(server.description.length <= 100);
  assert.deepEqual(server.remotes, [{ type: "streamable-http", url: endpoint }]);
  assert.equal(server.websiteUrl, guide);
  assert.ok(page.includes('rel="canonical" href="' + guide + '"'));
  assert.ok(page.includes('type="application/json" href="' + guide + 'server.json"'));
  assert.ok(page.includes('id="server-url">' + endpoint + '</code>'));
  const article = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(article.url, guide);
  assert.equal(article.hasPart.url, guide + "server.json");
  assert.doesNotMatch(JSON.stringify(server) + page, /#(?:invite|sponsor)=|api[_-]key|Bearer |localhost|access_token/i);
});

test("every MCP example uses fictional data or preset choices", () => {
  const call = JSON.parse(page.match(/<code id="example-json">([^<]+)<\/code>/)[1]);
  assert.equal(call.method, "tools/call");
  assert.equal(call.jsonrpc, "2.0");
  assert.deepEqual(call.params, { name: "review_supplier_demo", arguments: { request: "compare" } });
  const examples = [...page.matchAll(/<dd><code>(\w+)<\/code><code>([^<]+)<\/code><\/dd>/g)];
  assert.equal(examples.length, 5);
  assert.deepEqual(Object.fromEntries(examples.map(([, name, args]) => [name, JSON.parse(args)])), {
    list_demo_evidence_packets: {},
    get_demo_evidence_packet_review: { packetId: "epkt_demo_vendor_review_001" },
    review_supplier_demo: call.params.arguments,
    get_model_assessment_scope: {},
    prepare_sponsor_proposal: { workflow: "agent_handoff", comparison: "two_providers" }
  });
  assert.match(page, /proposal stays unsent/);
  assert.match(page, /human review/);
});
