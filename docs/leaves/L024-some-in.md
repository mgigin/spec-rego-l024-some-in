# L024-some-in: `some x in xs` and `some k, v in xs`

Iteration with patterns, as OPA v1.23.0 evaluates it. The leaf
registers the `some in` syntax entry the `some` literal's parser hands
over to (DESIGN.md "The parser") and the `SomeIn` node evaluator; the
evaluator also stands in front of the core's reduced SomeIn handling
through `intercept`, which is what lets the key pattern work over an
object before any other leaf changes.

## Reading

`some <pattern> in <domain>` or `some <key>, <value> in <domain>`. A
pattern is a term binding no tighter than `in`: a variable, a ground
value (`some "foo" in xs`, `some "foo", x in xs`), or an array/object
pattern holding variables (`some {"foo": x} in xs`,
`some {"foo": x}, "ever" in xs`). Three patterns, a missing `in`, or a
missing pattern is a parse error. The syntax entry also accepts the
pattern term or terms a delegating `some` parser has already read.

Until L022-some lands, the parser core's fallback for `some` reads
variables only, so the ground/composite pattern forms do not yet parse
end to end in this tree; the entry and the evaluator already implement
them, and the leaf's tests exercise both directly.

## Meaning

The domain term is evaluated under the caller's environment and may
yield several collections (`some x in data.rows[_]`); each is walked
in OPA's order -- an array by index, an object by sorted keys, a set
by sorted elements with the element as both key and value. The key
pattern (when written) and then the value pattern are matched against
each pair with the shared `match`, so destructuring is unification: an
object pattern wants the same size, a ground pattern wants equality by
value, and one variable written as both key and value must agree. One
environment is yielded per match, duplicates included. An undefined
domain, or one that is not a collection (string, number, boolean,
null), holds nowhere.

The variables a pattern names are declared locals of the enclosing
body: the `locals` stage renames them apart (shadowing an outer name,
`input` and `data` included), a domain naming one of them is
`var <x> assigned before`, and an unbound domain variable is
`rego_unsafe_var_error` from the safety checks. A `with` modifier on
the literal applies to the domain as usual.
