import assert from "node:assert/strict";
import test from "node:test";
import stableStringify from "./stable-json.mjs";

test("stableStringify sorts nested object keys", () => {
	assert.equal(
		stableStringify({ z: 1, a: { d: 2, b: 3 } }),
		'{"a":{"b":3,"d":2},"z":1}',
	);
});

test("stableStringify matches JSON undefined and non-finite-number semantics", () => {
	assert.equal(
		stableStringify({
			omitted: undefined,
			array: [undefined, Number.NaN, Infinity],
		}),
		'{"array":[null,null,null]}',
	);
});

test("stableStringify rejects circular structures", () => {
	const value = {};
	value.self = value;
	assert.throws(() => stableStringify(value), TypeError);
});

test("stableStringify honors toJSON", () => {
	assert.equal(stableStringify({ value: new Date(0) }), '{"value":"1970-01-01T00:00:00.000Z"}');
});
