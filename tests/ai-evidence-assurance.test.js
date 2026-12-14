import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const folder = 'ai-evidence-assurance/';
const url = 'https://www.digitranshq.com/' + folder;
const path = folder + 'DigiTrust-AI-Evidence-Challenge.';
const page = read(folder + 'index.html');
const packet = JSON.parse(read(path + 'json'));
const handoff = packet.operator_scope_test;
const markdown = read(path + 'md');

test('reviewers and agents get the same fictional evidence and questions', () => {
  assert.equal(packet.fictional, true);
  assert.equal(handoff.fictional, true);
  const visible = page.slice(page.indexOf('<main')).replace(/<[^>]*>/g, ' ').replaceAll('&amp;', '&');
  const entries = [packet.policy, ...packet.records, ...packet.questions, handoff.statement,
    ...handoff.policy_variants, handoff.question];
  const shared = [packet.title, packet.proposal, packet.invitation, handoff.scope,
    handoff.suggested_record_field, handoff.test_limit, ...entries.map(e => e.text)];
  for (const value of shared) {
    assert.ok(markdown.includes(value), 'Missing in Markdown: ' + value);
    assert.ok(visible.includes(value), 'Missing on page: ' + value);
  }
  for (const {id, time, source} of packet.records) {
    assert.ok(markdown.includes([id, time, source].join(' | ')));
    assert.ok(page.includes('<time datetime="' + time + '">' + time + '</time>'));
    assert.ok(page.includes(id + ' · ' + source));
  }
  assert.deepEqual(packet.response_format.allowed_record_ids,
    [packet.policy.id, ...packet.records.map(record => record.id)]);
  assert.deepEqual(handoff.response_format.allowed_record_ids,
    [packet.policy.id, handoff.statement.id, ...handoff.policy_variants.map(p => p.id)]);
});

test('the guide, sitemap and structured metadata identify one challenge with two downloads', () => {
  assert.ok(read('sitemap.xml').includes('<loc>' + url + '</loc>'));
  assert.ok(read('evidence-assistant/index.html').includes('href="/' + folder + '"'));
  assert.ok(page.includes('rel="canonical" href="' + url + '"'));
  const schema = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(schema.url, url);
  assert.equal(schema.version, packet.version);
  assert.equal(schema.encoding.length, 2);
  for (const file of schema.encoding) {
    const link = new URL(file.contentUrl);
    assert.equal(link.origin, new URL(url).origin);
    assert.ok(page.includes('href="' + link.pathname + '" download'));
    assert.ok(page.includes('type="' + file.encodingFormat + '" href="' + file.contentUrl + '"'));
    assert.ok(read(link.pathname.slice(1)).length > 0);
  }
});

test('a human can use the existing inquiry form without a new data collection step', () => {
  const contact = new URL(packet.references.human_operator_contact);
  assert.equal(contact.href, 'https://www.digitranshq.com/get-started?intent=engagement-guidance#intake');
  assert.ok(page.includes('href="' + contact.pathname + contact.search + contact.hash + '"'));
  assert.ok(read('get-started.html').includes('id="intake"'));
  assert.doesNotMatch(page, /<form\b|<iframe\b|<script(?! type="application\/ld\+json")/i);
  for (const reference of Object.values(packet.references)) {
    assert.ok(markdown.includes(reference));
    if (reference !== contact.href) assert.ok(page.includes('href="' + reference + '"'));
  }
});
