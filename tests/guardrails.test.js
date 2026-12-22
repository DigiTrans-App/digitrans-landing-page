import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL('../ai-guardrails/' + file, import.meta.url), 'utf8');
const html = read('index.html');

test('Every example requires both checks and fresh approval when a fact changes', () => {
  const elements = {};
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) {
    elements[id] = {
      setAttribute(key, value) { this[key] = value; },
      addEventListener(event, handler) { this[event] = handler; }
    };
  }
  const { scope, proof, approve, decline, verdict, record, reset } = elements;
  const document = { getElementById: id => elements[id] };
  runInNewContext(read('guardrails.js'), { document });
  for (const [i, code] of ['NEWS-04', 'CARE-02', 'PAY-03', 'ENT-01'].entries()) {
    for (const flag of [scope, proof]) {
      elements['b' + i].click();
      assert.match(record.innerHTML, new RegExp(code));
      assert.ok(approve.disabled);
      flag.checked = true;
      flag.change();
      approve.click();
      assert.ok(approve.disabled);
      assert.doesNotMatch(verdict.innerHTML, /Approved/);
      const other = flag === scope ? proof : scope;
      other.checked = true;
      other.change();
      assert.match(verdict.innerHTML, /Awaiting human review/);
      assert.equal(approve.disabled, false);
      decline.click();
      assert.match(verdict.innerHTML, /Declined/);
      approve.click();
      assert.match(verdict.innerHTML, /Approved in simulation/);
      flag.checked = false;
      flag.change();
      assert.ok(approve.disabled);
      assert.match(record.innerHTML, /Prior review cleared/);
      assert.doesNotMatch(verdict.innerHTML, /Approved/);
    }
  }
  reset.click();
  assert.match(record.innerHTML, /NEWS-04/);
  assert.doesNotMatch(record.innerHTML, /Prior review cleared/);
});
