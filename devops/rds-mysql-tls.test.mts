import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { rdsMysqlTlsArgs } from "./rds-mysql-tls.mts";

test("rdsMysqlTlsArgs uses the pinned regional bundle by default", () => {
	const root = path.resolve("/repo-root");
	assert.deepEqual(rdsMysqlTlsArgs(root, {}), [
		"--ssl-mode=VERIFY_IDENTITY",
		`--ssl-ca=${path.join(root, "web", "bulletin", "src", "rds-il-central-1-rsa2048-g1.pem")}`,
	]);
});

test("rdsMysqlTlsArgs resolves an explicit CA override from the repository root", () => {
	const root = path.resolve("/repo-root");
	assert.deepEqual(rdsMysqlTlsArgs(root, { PROD_RDS_CA_PATH: "tls/global-bundle.pem" }), [
		"--ssl-mode=VERIFY_IDENTITY",
		`--ssl-ca=${path.join(root, "tls", "global-bundle.pem")}`,
	]);
});
