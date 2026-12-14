// L024-some-in: `some x in xs` and `some k, v in xs`: iteration with
// patterns. Expected outcomes are OPA v1.23.0's. The pattern forms
// (`some "foo" in xs`, `some {"foo": x} in xs`) are read by this
// leaf's `some in` syntax entry, which the `some` literal's parser
// (L022-some) hands over to; until that leaf lands the parser core's
// fallback reads variables only, so those forms are exercised here
// through the syntax entry and the node evaluator directly, and the
// variable forms end to end through rego().

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { Context, Env } from '../src/core/env.js';
import { nodeOf, syntaxOf } from '../src/core/registry.js';
import { EMPTY_OBJECT } from '../src/core/value.js';
import { parseQuery } from '../src/parser/parser.js';
import { jsonOf } from '../src/result.js';

const bindings = (query, extra = {}) => JSON.parse(rego({ query, ...extra }))
  .map((row) => JSON.stringify(row.bindings ?? {})).sort();
const rule = (body, extra = {}) => JSON.parse(rego({
  modules: [`package t\n\np contains [k, v] if {\n\t${body}\n}\n`],
  query: 'data.t.p = x',
  ...extra,
}))[0].bindings.x;

test('key and value over an object, an array and a set', () => {
  assert.deepEqual(rule('some k, v in {"b": 2, "a": 1}'), [['a', 1], ['b', 2]]);
  assert.deepEqual(rule('some k, v in [10, 20]'), [[0, 10], [1, 20]]);
  assert.deepEqual(rule('some k, v in {2, 1}'), [[1, 1], [2, 2]]);
  assert.deepEqual(bindings('some k, v in {"a": 1}'), ['{"k":"a","v":1}']);
});

test('value only over every collection kind', () => {
  assert.deepEqual(bindings('some x in [1, 2, 3]'), ['{"x":1}', '{"x":2}', '{"x":3}']);
  assert.deepEqual(bindings('some x in {"b": 2, "a": 1}'), ['{"x":1}', '{"x":2}']);
  assert.deepEqual(bindings('some x in {2, 1}'), ['{"x":1}', '{"x":2}']);
  assert.deepEqual(bindings('some x in {{1, 2}, {3}}'), ['{"x":[1,2]}', '{"x":[3]}']);
});

test('a domain that holds nowhere', () => {
  for (const domain of ['[]', '{}', 'set()', '"abc"', '5', 'true', 'null', 'input.missing']) {
    assert.deepEqual(bindings(`some x in ${domain}`, { input: '{}' }), [], domain);
    assert.deepEqual(bindings(`some k, v in ${domain}`, { input: '{}' }), [], domain);
  }
});

test('the same variable as key and value must agree', () => {
  assert.deepEqual(bindings('some x, x in {1, 2}'), ['{"x":1}', '{"x":2}']);
  assert.deepEqual(bindings('some x, x in {"a": "a", "b": "c"}'), ['{"x":"a"}']);
  assert.deepEqual(bindings('some x, x in [0, 2]'), ['{"x":0}']);
});

test('wildcards bind nothing that is reported', () => {
  assert.deepEqual(bindings('some _, v in {"a": 1}'), ['{"_":"a","v":1}']);
  assert.deepEqual(bindings('some k, _ in {"a": 1}'), ['{"_":1,"k":"a"}']);
});

test('duplicates yield once each, and the domain may yield several collections', () => {
  assert.deepEqual(bindings('some x in [1, 1]'), ['{"x":1}', '{"x":1}']);
  assert.deepEqual(
    bindings('some x in input.rows[_]', { input: '{"rows":[[1,2],[3]]}' }),
    ['{"x":1}', '{"x":2}', '{"x":3}'],
  );
  assert.deepEqual(bindings('some x in [1, 2]; some y in [x, 10]'), [
    '{"x":1,"y":10}', '{"x":1,"y":1}', '{"x":2,"y":10}', '{"x":2,"y":2}',
  ]);
});

test('pattern variables are declared locals: input and data may be named', () => {
  assert.deepEqual(bindings('some input in [1, 2]'), ['{"input":1}', '{"input":2}']);
  assert.deepEqual(bindings('some data, v in {"a": 1}'), ['{"data":"a","v":1}']);
  assert.deepEqual(bindings('some x; some x in [1, 2]'), ['{"x":1}', '{"x":2}']);
});

test('a with modifier reaches the domain', () => {
  assert.deepEqual(
    rule('some k, v in input with input.foo as "bar"', { input: '{}' }),
    [['foo', 'bar']],
  );
});

test('compile errors keep OPA codes and messages', () => {
  const fails = (query, code, message) => assert.throws(
    () => rego({ query }),
    (err) => err.name === 'RegoError' && err.code === code && err.message === message,
  );
  fails('some x in y', 'rego_unsafe_var_error', 'var y is unsafe');
  fails('some x in [x]', 'rego_compile_error', 'var x assigned before');
  fails('some k, v in k', 'rego_compile_error', 'var k assigned before');
  assert.throws(() => rego({ query: 'not some x in [1]' }), (err) => err.code === 'rego_parse_error');
});

// The node evaluator over hand-built literals: the pattern forms the
// fallback parser cannot yet read, matched against each pair.
const termOf = (text) => parseQuery(text)[0].term;
function someIn(keyText, valueText, domainText) {
  const literal = {
    kind: 'SomeIn',
    text: 'some-in',
    key: keyText === null ? null : termOf(keyText),
    value: termOf(valueText),
    domain: termOf(domainText),
    negated: false,
    with: [],
  };
  const ctx = new Context({ program: { modules: [], query: [], tree: null }, data: EMPTY_OBJECT });
  return [...nodeOf('SomeIn')(literal, Env.of(ctx))].map((env) => Object.fromEntries(
    env.names().map((name) => [name, JSON.parse(jsonOf(env.lookup(name)))]),
  ));
}

test('ground and composite value patterns destructure each element', () => {
  assert.deepEqual(someIn(null, '"foo"', '["foo"]'), [{}]);
  assert.deepEqual(someIn(null, '"foo"', '["fox"]'), []);
  assert.deepEqual(someIn(null, '{"foo": x}', '[{"foo": 100}, {"what": "ever"}]'), [{ x: 100 }]);
  assert.deepEqual(someIn(null, '{"foo": x, "what": y}', '[{"foo": 100, "what": "ever"}]'),
    [{ x: 100, y: 'ever' }]);
  assert.deepEqual(someIn(null, '{"foo": 0}', '[{"foo": 100}]'), []);
  assert.deepEqual(someIn(null, '[x, [y]]', '[[1, [2]], [3]]'), [{ x: 1, y: 2 }]);
  // An object pattern is unification, not a subset match.
  assert.deepEqual(someIn(null, '{"a": x}', '[{"a": 1, "b": 2}]'), []);
});

test('ground and composite key patterns select their pair', () => {
  assert.deepEqual(someIn('"foo"', 'x', '{"foo": 100, "what": "ever"}'), [{ x: 100 }]);
  assert.deepEqual(someIn('x', '"ever"', '{"foo": 100, "what": "ever"}'), [{ x: 'what' }]);
  assert.deepEqual(someIn('{"foo": x}', '"ever"', '{{"foo": 100}: "ever"}'), [{ x: 100 }]);
  assert.deepEqual(someIn('y', '{"c": x}', '[{"a": 1}, {"b": 2}, {"c": 3}]'), [{ x: 3, y: 2 }]);
  assert.deepEqual(someIn('[x]', 'v', '{[1]: "a", [2]: "b"}'), [{ x: 1, v: 'a' }, { x: 2, v: 'b' }]);
});

// The syntax entry over a token stream whose terms are single tokens:
// it reads pattern, optional comma and pattern, `in`, domain -- and
// accepts the patterns a delegating `some` parser has already read.
function fakeParser(tokens) {
  const p = {
    pos: 0,
    peek: () => tokens[p.pos],
    at: (key) => tokens[p.pos] === key,
    next: () => tokens[p.pos++],
    accept: (key) => (p.at(key) ? p.next() : null),
    expect: (key) => {
      if (!p.at(key)) throw new Error(`expected ${key}, got ${tokens[p.pos]}`);
      return p.next();
    },
    parseTerm: () => {
      const text = p.next();
      if (text === undefined || text === 'in' || text === ',') throw new Error(`unexpected ${text}`);
      return { kind: 'Var', name: text, text };
    },
    text: () => tokens.slice(0, p.pos).join(' '),
  };
  return p;
}
const parse = syntaxOf('literal', 'some in');
const someToken = { type: 'keyword', value: 'some', text: 'some', start: 0 };

test('the syntax entry reads one pattern, two patterns, and handovers', () => {
  const one = parse(fakeParser(['x', 'in', 'xs']), someToken);
  assert.deepEqual([one.kind, one.key, one.value.text, one.domain.text], ['SomeIn', null, 'x', 'xs']);
  const two = parse(fakeParser(['"foo"', ',', 'x', 'in', 'obj']), someToken);
  assert.deepEqual([two.key.text, two.value.text, two.domain.text], ['"foo"', 'x', 'obj']);
  const handedOne = parse(fakeParser([',', 'v', 'in', 'obj']), someToken, termOf('k'));
  assert.deepEqual([handedOne.key.text, handedOne.value.text], ['k', 'v']);
  const handedTwo = parse(fakeParser(['obj']), termOf('k'), termOf('v'));
  assert.deepEqual([handedTwo.key.text, handedTwo.value.text, handedTwo.domain.text], ['k', 'v', 'obj']);
  assert.throws(() => parse(fakeParser(['x', 'xs']), someToken), /expected in/);
  assert.throws(() => parse(fakeParser(['x', ',', 'y', ',', 'z', 'in', 'xs']), someToken), /expected in/);
  assert.throws(() => parse(fakeParser(['in', 'xs']), someToken), /unexpected in/);
});
