import assert from "node:assert";
import { describe, it } from "node:test";
import { computeFireDecision } from "./worktree-cleanup-merge-watch.mts";

describe("computeFireDecision", () => {
	it("never fires on the install run — no prior state", () => {
		assert.equal(computeFireDecision(null, { "/repo": "abc" }), false);
	});
	it("fires when any watched tip moved", () => {
		const prev = { "/a": "111", "/b": "222" };
		assert.equal(
			computeFireDecision(prev, { "/a": "111", "/b": "333" }),
			true,
		);
	});
	it("stays idle while every tip is steady", () => {
		const prev = { "/a": "111", "/b": "222" };
		assert.equal(
			computeFireDecision(prev, { "/a": "111", "/b": "222" }),
			false,
		);
	});
	it("fires when a newly watched repo appears — its first movement is real state", () => {
		assert.equal(
			computeFireDecision({ "/a": "111" }, { "/a": "111", "/b": "222" }),
			true,
		);
	});
	it("ignores repos that dropped out of the watch set", () => {
		// A repo removed from configuration must not fire: its absence in
		// current state is not a merge. Movement detection only reads current.
		assert.equal(
			computeFireDecision({ "/a": "111", "/b": "222" }, { "/a": "111" }),
			false,
		);
	});
});
