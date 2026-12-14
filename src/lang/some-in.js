// L024-some-in: `some x in xs` and `some k, v in xs`: iteration with
// patterns. Its row is in DESIGN.md "Leaves": syntax literal `some in`,
// node SomeIn.
//
// The `some` literal's parser hands over to this entry once it has seen
// the `in` (DESIGN.md "The parser"); this entry then reads the pattern
// term or terms, the `in` and the domain term. A pattern is any term
// that binds no tighter than `in` itself -- a variable, a ground value,
// an array or object pattern holding variables -- so `some "foo" in xs`,
// `some {"foo": x} in xs` and `some "foo", x in xs` all read. The
// variables a pattern names are declared locals of the enclosing body
// (the `locals` stage renames them apart, so they shadow an outer name
// of the same spelling and a domain naming one of them is the compile
// error `var <x> assigned before`); safety of the domain is the safety
// stage's, as for every other literal.
//
// Evaluating the literal walks the domain's key/value pairs in OPA's
// order -- an array by index, an object by its sorted keys, a set by
// its sorted elements with the element as both key and value -- and
// matches the key pattern (when written) and then the value pattern
// against each pair, yielding one Env per match. Matching is the
// shared `match`, so a pattern destructures exactly as unification
// does: an object pattern wants an object of the same size, a ground
// pattern wants equality by value, a variable already bound by the key
// pattern must agree with the value. The domain term is evaluated
// under the caller's Env and may itself yield several collections
// (`some x in data.rows[_]`), each walked in turn; a domain that is
// undefined or not a collection (a string, a number, null) holds
// nowhere, as `x in "foo"` is false. Nothing is deduplicated: equal
// elements of an array yield once each.
//
// The core's reduced evaluator answers a SomeIn literal itself until
// this leaf lands, skipping the key pattern over an object, so the
// real evaluator also stands in front of it (core/eval.js intercept),
// the way the assign and unify leaves do. A `with` modifier or a
// negation is stripped by the core before the literal reaches here.

import { evaluate, intercept, match } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { INFIX } from '../core/syntax.js';
import { isArray, isObject, isSet } from '../core/value.js';

// A pattern term stops before the `in` that ends it: every operator
// tighter than `in` may still be part of the pattern.
const PATTERN_POWER = INFIX.in.power + 1;

const isTerm = (value) => value !== null && typeof value === 'object' && typeof value.kind === 'string';

// `some <pattern> in <domain>` or `some <key>, <value> in <domain>`,
// the `some` token `start` already read. A delegating `some` parser may
// instead pass the pattern term or terms it has already read (and may
// have read the `in` too); both handovers read the same literal.
function parseSomeIn(p, start, ...read) {
  const terms = [start, ...read].filter(isTerm);
  if (p.at('some')) p.next();
  let key = null;
  let value = terms[0];
  if (terms.length >= 2) {
    [key, value] = terms;
  } else {
    if (value === undefined) value = p.parseTerm(PATTERN_POWER);
    if (p.accept(',')) {
      key = value;
      value = p.parseTerm(PATTERN_POWER);
    }
  }
  if (terms.length === 0) p.expect('in');
  else p.accept('in');
  const domain = p.parseTerm(0);
  const written = key === null ? value.text : `${key.text}, ${value.text}`;
  const text = isTerm(start) ? `some ${written} in ${domain.text}` : p.text(start);
  return { kind: 'SomeIn', text, key, value, domain, negated: false, with: [] };
}

// The [key, value] pairs of a domain value, in OPA's iteration order;
// a value that is no collection has none.
function* pairsOf(domain) {
  if (isArray(domain)) {
    for (let i = 0; i < domain.length; i++) yield [num(BigInt(i)), domain[i]];
  } else if (isObject(domain)) {
    yield* domain.entries();
  } else if (isSet(domain)) {
    for (const element of domain.values()) yield [element, element];
  }
}

function* evalSomeIn(literal, env) {
  for (const [domain, domainEnv] of evaluate(literal.domain, env)) {
    for (const [key, value] of pairsOf(domain)) {
      const keyEnvs = literal.key === null ? [domainEnv] : match(literal.key, key, domainEnv);
      for (const keyEnv of keyEnvs) yield* match(literal.value, value, keyEnv);
    }
  }
}

defineSyntax('literal', 'some in', parseSomeIn);
defineNode('SomeIn', evalSomeIn);
intercept('literal', 'SomeIn', (literal, env) => evalSomeIn(literal, env));
