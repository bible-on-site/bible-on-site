import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { EC2Client } from "@aws-sdk/client-ec2";
import * as dotenv from "dotenv";
import {
	isCheckpointCurrent,
	parseTableTimes,
} from "./dev-db-checkpoint.mts";
import { configureRecordings, prepareRecitation } from "./local-recitation.mjs";
import { revisionTriggerMigrations } from "./revision-trigger-migrations.mts";
import { withDevSyncIngress } from "./rds-sync-access.mts";
import { rdsMysqlTlsArgs } from "./rds-mysql-tls.mts";
import { assertLocalAssetTarget, assetBucketCreateArgs, localAssetEnvironment, syncLocalAssetMirror } from "./asset-mirror.mjs";

const __filename = fileURLToPath(import.meta.url); // get the resolved path to the file
const __dirname = path.dirname(__filename); // get the name of the directory
const isWin = process.platform === "win32"; // detect Windows platform

const projectDir = path.resolve(__dirname, "..");
const devopsDir = path.resolve(projectDir, "devops");
const websiteDir = path.resolve(projectDir, "web", "bible-on-site");
const apiDir = path.resolve(projectDir, "web", "api");
const appDir = path.resolve(projectDir, "app", "BibleOnSite");

async function main() {
	const subcommand = process.argv[2];
	if (subcommand === "sync-from-prod") {
		await runSyncFromProd();
		return;
	}
	if (subcommand === "decompress-perushim-notes") {
		decompressPerushimNotes();
		return;
	}
	if (subcommand === "check-dev-db-freshness") {
		await runCheckFreshness();
		return;
	}

	console.info("Checking cross-module prerequisites...");
	assertPythonVersion();
	assertNodeJSVersion();
	console.info("Cross-module prerequisites are OK.");

	console.info("Setting up development environment...");
	console.info("Setting up devops...");
	if (!setupPythonVenv(devopsDir))
		throw new Error("Failed to set up Python virtual environment for devops");
	installGitHooks();

	const modules = [
		{ name: "website", path: websiteDir },
		{ name: "api", path: apiDir },
		{ name: "app", path: appDir },
	];
	for (const module of modules) {
		const { name: moduleName, path: dir } = module;
		console.log("Checking prerequisites for module", moduleName);
		switch (moduleName) {
			case "website":
				break;
			case "api":
				assertRustVersion();
				break;
			case "app":
				assertMAUIVersion();
				break;
		}
		console.info(`Prerequesites for module ${moduleName} are OK`);
		console.info(
			`Setting up development environment for module "${moduleName}"...`,
		);
		switch (moduleName) {
			case "website":
				if (!bunInstall(websiteDir))
					throw new Error("Failed to install packages for website module");
				break;
			case "api":
				if (!bunInstall(path.resolve(dir, "tests")))
					throw new Error("Failed to install packages for API tests");
				break;
			case "app": {
				decompressPerushimNotes();
				const recordings = await configureRecordings();
				prepareRecitation({ platform: "Android", recordings });
				break;
			}
		}
		console.info(
			`Development environment for module "${moduleName}" is set up.`,
		);
	}
}

// --- decompress perushim notes (.gz → .sqlite) ---

function decompressPerushimNotes(): void {
	const assetPackDir = path.resolve(
		appDir,
		"Platforms",
		"Android",
		"AssetPacks",
		"perushim_notes",
	);
	// Notes pack payloads: the notes DB (its .gz is committed) and the optional
	// prebuilt search index (its .gz is not committed — CI artifacts only).
	for (const fileName of [
		"sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
		"sefaria-dump-5784-sivan-4.hebrew_search.sqlite",
	]) {
		const gzPath = path.join(assetPackDir, `${fileName}.gz`);
		const sqlitePath = path.join(assetPackDir, fileName);

		if (fs.existsSync(sqlitePath)) {
			console.info(`${fileName} already exists — skipping decompress.`);
			continue;
		}
		if (!fs.existsSync(gzPath)) {
			console.info(
				`${fileName}.gz not found — skipping (run: cd data && cargo make generate-perushim-view-sqlite).`,
			);
			continue;
		}

		console.info(`Decompressing ${fileName}...`);
		const compressed = fs.readFileSync(gzPath);
		const decompressed = zlib.gunzipSync(compressed);
		fs.writeFileSync(sqlitePath, decompressed);
		console.info(
			`  ${(compressed.length / 1_048_576).toFixed(1)} MB → ${(decompressed.length / 1_048_576).toFixed(1)} MB`,
		);
	}
}

// --- sync-from-prod subcommand ---

interface MysqlUrlParts {
	host: string;
	port: number;
	user: string;
	password: string;
	database: string;
}

function parseMysqlUrl(url: string): MysqlUrlParts {
	const u = new URL(url);
	if (u.protocol !== "mysql:")
		throw new Error(`Expected mysql: URL, got ${u.protocol}`);
	const port = u.port ? Number.parseInt(u.port, 10) : 3306;
	const database = u.pathname ? u.pathname.slice(1) : "";
	return {
		// The CLI treats localhost as a socket on Unix and ignores the TCP port.
		host: u.hostname === "localhost" ? "127.0.0.1" : u.hostname,
		port,
		user: decodeURIComponent(u.username),
		password: decodeURIComponent(u.password),
		database,
	};
}

async function getPublicIp(): Promise<string> {
	const res = await fetch("https://checkip.amazonaws.com");
	if (!res.ok) throw new Error("Failed to get public IP");
	return (await res.text()).trim();
}

// Hardcoded defaults for production environment
const PROD_AWS_REGION = "il-central-1";
const PROD_RDS_SG_NAME = "tanah-rds-sg";
const PROD_SSM_DB_URL_PARAM = "/bible-on-site-tanah-db-url";
const PROD_S3_BUCKET_DEFAULT = "bible-on-site-assets";
const DEV_S3_BUCKET_DEFAULT = "bible-on-site-assets-dev";

function fetchSsmParameter(name: string, region: string): string {
	console.info(`Fetching SSM parameter ${name}...`);
	const result = spawnSync(
		"aws",
		[
			"ssm",
			"get-parameter",
			"--name",
			name,
			"--with-decryption",
			"--query",
			"Parameter.Value",
			"--output",
			"text",
			"--region",
			region,
		],
		{ encoding: "utf-8" },
	);
	if (result.status !== 0 || !result.stdout?.trim()) {
		throw new Error(
			`Failed to fetch SSM parameter ${name}: ${result.stderr || "empty result"}`,
		);
	}
	return result.stdout.trim();
}

function fetchSecurityGroupId(sgName: string, region: string): string {
	console.info(`Fetching security group ID for ${sgName}...`);
	const result = spawnSync(
		"aws",
		[
			"ec2",
			"describe-security-groups",
			"--filters",
			`Name=group-name,Values=${sgName}`,
			"--query",
			"SecurityGroups[0].GroupId",
			"--output",
			"text",
			"--region",
			region,
		],
		{ encoding: "utf-8" },
	);
	if (
		result.status !== 0 ||
		!result.stdout?.trim() ||
		result.stdout.trim() === "None"
	) {
		throw new Error(
			`Failed to fetch security group ${sgName}: ${result.stderr || "not found"}`,
		);
	}
	return result.stdout.trim();
}

interface SyncContext {
	prodDb: MysqlUrlParts;
	devDb: MysqlUrlParts;
	devDbUrl: string;
	sgId: string;
	awsRegion: string;
	prodS3Bucket: string;
	devS3Bucket: string;
	s3Endpoint?: string;
	publicIp: string;
	ec2: EC2Client;
}

async function resolveSyncContext(): Promise<SyncContext> {
	dotenv.config({ path: path.resolve(projectDir, "data", ".dev.env") });

	// Use hardcoded region for production
	const awsRegion = process.env.AWS_REGION ?? PROD_AWS_REGION;

	// Fetch prod DB URL from SSM if not provided
	let prodDbUrl = process.env.PROD_DB_URL;
	if (!prodDbUrl) {
		prodDbUrl = fetchSsmParameter(PROD_SSM_DB_URL_PARAM, awsRegion);
	}

	const devDbUrl = process.env.DEV_DB_URL ?? process.env.DB_URL;
	if (!devDbUrl)
		throw new Error(
			"DEV_DB_URL or DB_URL is required for sync-from-prod (set in env or data/.dev.env)",
		);

	// Fetch RDS SG ID by name if not provided
	let sgId = process.env.PROD_RDS_SG_ID ?? process.env.RDS_SECURITY_GROUP_ID;
	if (!sgId) {
		sgId = fetchSecurityGroupId(PROD_RDS_SG_NAME, awsRegion);
	}

	// Default S3 buckets
	const prodS3Bucket = process.env.PROD_S3_BUCKET ?? PROD_S3_BUCKET_DEFAULT;
	const devS3Bucket = process.env.S3_BUCKET ?? DEV_S3_BUCKET_DEFAULT;
	const s3Endpoint = process.env.S3_ENDPOINT;

	const prodDb = parseMysqlUrl(prodDbUrl);
	const devDb = parseMysqlUrl(devDbUrl);

	console.info("Resolving public IP for RDS access...");
	const publicIp = await getPublicIp();
	console.info(`Public IP: ${publicIp}`);

	return {
		prodDb,
		devDb,
		devDbUrl,
		sgId,
		awsRegion,
		prodS3Bucket,
		devS3Bucket,
		s3Endpoint,
		publicIp,
		ec2: new EC2Client({ region: awsRegion }),
	};
}

async function runSyncFromProd(): Promise<void> {
	const dryRun = process.argv.includes("--dry-run");
	if (dryRun) console.info("[dry-run] Would execute the following steps.");

	const {
		prodDb,
		devDb,
		devDbUrl,
		sgId,
		awsRegion,
		prodS3Bucket,
		devS3Bucket,
		s3Endpoint,
		publicIp,
		ec2,
	} = await resolveSyncContext();

	// Watermark captured before the dump: prod writes racing the restore mark
	// the checkpoint older-or-equal to the synced content, never newer.
	let prodWatermark = new Map<string, string | null>();
	// Tables absent from the production dump can survive locally because the
	// restore does not drop the existing development schema. Inspect production
	// itself before deciding whether a seed-bearing upgrade is needed.
	let prodHasHebrewDateTable = false;

	// The sync body — runs only while holding owned ingress, so cleanup
	// revokes exactly the rule this invocation created even when a step fails
	// (see withDevSyncIngress).
	const syncBody = async (tlsArgs: string[]): Promise<void> => {
		if (!dryRun) {
			const localVersion = mysqlQuery(
				{ ...devDb, database: "" },
				"SELECT VERSION()",
			).trim();
			if (
				localVersion.startsWith("9.7.") &&
				mysqlQuery(
					prodDb,
					`SELECT COUNT(*) FROM information_schema.COLUMNS
					WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tanah_article'
						AND COLUMN_NAME = 'content_hash'
						AND LOWER(GENERATION_EXPRESSION) REGEXP 'md5[[:space:]]*[(]'`,
					tlsArgs,
				).trim() !== "0"
			) {
				throw new Error(
					"Production still uses MD5 in tanah_article.content_hash. Sync to a local MySQL 8.4 database until the SHA-2 migration is applied.",
				);
			}
			if (
				mysqlQuery(
					prodDb,
					"SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND UPPER(EXTRA) LIKE '%MASKING POLICY%'",
					tlsArgs,
				).trim() !== "0"
			) {
				throw new Error("Local sync does not support column masking policies.");
			}
			prodHasHebrewDateTable =
				mysqlQuery(
					prodDb,
					`SELECT COUNT(*) FROM information_schema.TABLES
					WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tanah_article_hebrew_date'`,
					tlsArgs,
				).trim() === "1";
			prodWatermark = queryTableUpdateTimes(prodDb, tlsArgs);
		}

		// Dump from prod and restore to dev
		const dumpPath = path.join(projectDir, "data", ".sync-dump.sql");
		// RDS-friendly mysqldump flags (admin user lacks RELOAD privilege)
		const mysqldumpArgs = [
			...tlsArgs,
			"--skip-lock-tables",
			"--no-tablespaces",
			"--loose-skip-masking-policies",
			"--column-statistics=0",
			"--set-gtid-purged=OFF",
			"--routines",
			"--triggers",
			"--quick",
			"-h",
			prodDb.host,
			"-P",
			String(prodDb.port),
			"-u",
			prodDb.user,
			prodDb.database,
		];
		if (dryRun) {
			console.info(
				"[dry-run] Would run: MYSQL_PWD=*** mysqldump",
				mysqldumpArgs.join(" "),
				">",
				dumpPath,
			);
		} else {
			console.info("Dumping production database...");
			// Stream stdout straight to the dump file — buffering the whole dump in
			// memory (maxBuffer) fails with ENOBUFS once the prod DB outgrows it.
			const dumpFd = fs.openSync(dumpPath, "w");
			let dumpResult: ReturnType<typeof spawnSync>;
			try {
				dumpResult = spawnSync("mysqldump", mysqldumpArgs, {
					env: { ...process.env, MYSQL_PWD: prodDb.password },
					stdio: ["ignore", dumpFd, "pipe"],
				});
			} finally {
				fs.closeSync(dumpFd);
			}
			if (dumpResult.error) {
				throw new Error(`mysqldump spawn error: ${dumpResult.error.message}`);
			}
			if (dumpResult.status !== 0) {
				const stderr = dumpResult.stderr?.toString() || "";
				throw new Error(
					`mysqldump failed (exit ${dumpResult.status}): stderr=${stderr}`,
				);
			}
			const dumpSizeMb = fs.statSync(dumpPath).size / 1_048_576;
			console.info(`  Dump complete (${dumpSizeMb.toFixed(1)} MB)`);
		}

		if (dryRun) {
			console.info(
				"[dry-run] Would create dev DB if not exists and restore from dump into",
				devDb.database,
			);
			console.info(
				`[dry-run] Would migrate article content: ${PROD_S3_BUCKET_DEFAULT} → ${DEV_S3_BUCKET_DEFAULT}`,
			);
		} else {
			// Ensure dev DB exists and restore
			const createDbArgs = [
				"-h",
				devDb.host,
				"-P",
				String(devDb.port),
				"-u",
				devDb.user,
				"-e",
				`CREATE DATABASE IF NOT EXISTS \`${devDb.database}\``,
			];
			spawnSync("mysql", createDbArgs, {
				env: { ...process.env, MYSQL_PWD: devDb.password },
				stdio: "inherit",
			});
			console.info("Restoring into dev database...");
			// Stream the dump file into mysql stdin — avoids loading the whole
			// dump into memory (see ENOBUFS note on the dump side).
			const restoreFd = fs.openSync(dumpPath, "r");
			let restoreResult: ReturnType<typeof spawnSync>;
			try {
				restoreResult = spawnSync(
					"mysql",
					[
						"-h",
						devDb.host,
						"-P",
						String(devDb.port),
						"-u",
						devDb.user,
						devDb.database,
					],
					{
						env: { ...process.env, MYSQL_PWD: devDb.password },
						stdio: [restoreFd, "inherit", "inherit"],
					},
				);
			} finally {
				fs.closeSync(restoreFd);
			}
			if (restoreResult.status !== 0) throw new Error("mysql restore failed");
			fs.rmSync(dumpPath, { force: true });

			// Trigger definers copied from prod do not exist locally; recreate the
			// revision triggers as the local account before the rewrite below fires them.
			recreateRevisionTriggers(devDb, prodHasHebrewDateTable);

			// Migrate article content: replace prod S3 bucket references with dev bucket
			console.info("Migrating article content S3 references to dev bucket...");

			// Count articles with prod S3 references before migration
			const countQuery = `SELECT COUNT(*) as cnt FROM tanah_article WHERE content LIKE '%${PROD_S3_BUCKET_DEFAULT}%';`;
			const countResult = spawnSync(
				"mysql",
				[
					"-h",
					devDb.host,
					"-P",
					String(devDb.port),
					"-u",
					devDb.user,
					devDb.database,
					"-N",
					"-e",
					countQuery,
				],
				{
					env: { ...process.env, MYSQL_PWD: devDb.password },
					encoding: "utf-8",
				},
			);
			const beforeCount = countResult.stdout?.trim() || "0";
			console.info(
				`  Found ${beforeCount} articles with '${PROD_S3_BUCKET_DEFAULT}' references`,
			);

			// Run migration
			const migrateQuery = `
				UPDATE tanah_article
				SET content = REPLACE(content, '${PROD_S3_BUCKET_DEFAULT}', '${DEV_S3_BUCKET_DEFAULT}')
				WHERE content LIKE '%${PROD_S3_BUCKET_DEFAULT}%';
			`;
			const migrateResult = spawnSync(
				"mysql",
				[
					"-h",
					devDb.host,
					"-P",
					String(devDb.port),
					"-u",
					devDb.user,
					devDb.database,
					"-v",
					"-e",
					migrateQuery,
				],
				{
					env: { ...process.env, MYSQL_PWD: devDb.password },
					encoding: "utf-8",
					stdio: ["ignore", "pipe", "pipe"],
				},
			);

			// Show migration result
			if (migrateResult.status === 0) {
				// Extract rows affected from verbose output
				const output = migrateResult.stderr || migrateResult.stdout || "";
				const match = /Rows matched: (\d+)\s+Changed: (\d+)/.exec(output);
				if (match) {
					console.info(
						`  Migration complete: ${match[1]} rows matched, ${match[2]} rows changed`,
					);
				} else {
					console.info(`  Migration complete`);
				}
			} else {
				console.warn("Warning: S3 reference migration may have failed");
				console.warn(migrateResult.stderr || migrateResult.stdout);
			}

			// Verify: count articles still with prod S3 references (should be 0)
			// Use NOT LIKE to exclude the dev bucket which contains prod bucket name as substring
			const verifyQuery = `SELECT COUNT(*) as cnt FROM tanah_article WHERE content LIKE '%${PROD_S3_BUCKET_DEFAULT}%' AND content NOT LIKE '%${DEV_S3_BUCKET_DEFAULT}%';`;
			const verifyResult = spawnSync(
				"mysql",
				[
					"-h",
					devDb.host,
					"-P",
					String(devDb.port),
					"-u",
					devDb.user,
					devDb.database,
					"-N",
					"-e",
					verifyQuery,
				],
				{
					env: { ...process.env, MYSQL_PWD: devDb.password },
					encoding: "utf-8",
				},
			);
			const afterCount = verifyResult.stdout?.trim() || "0";
			if (afterCount !== "0") {
				console.warn(
					`  Warning: ${afterCount} articles still have '${PROD_S3_BUCKET_DEFAULT}' (non-dev) references after migration`,
				);
			} else {
				console.info(
					`  Verified: 0 articles with prod-only '${PROD_S3_BUCKET_DEFAULT}' references remaining`,
				);
			}

			// Count articles now with dev bucket references
			const devCountQuery = `SELECT COUNT(*) as cnt FROM tanah_article WHERE content LIKE '%${DEV_S3_BUCKET_DEFAULT}%';`;
			const devCountResult = spawnSync(
				"mysql",
				[
					"-h",
					devDb.host,
					"-P",
					String(devDb.port),
					"-u",
					devDb.user,
					devDb.database,
					"-N",
					"-e",
					devCountQuery,
				],
				{
					env: { ...process.env, MYSQL_PWD: devDb.password },
					encoding: "utf-8",
				},
			);
			const devCount = devCountResult.stdout?.trim() || "0";
			console.info(
				`  ${devCount} articles now have '${DEV_S3_BUCKET_DEFAULT}' references`,
			);

			// Show sample of migrated content
			const sampleQuery = `SELECT id, SUBSTRING(content, 1, 200) as sample FROM tanah_article WHERE content LIKE '%${DEV_S3_BUCKET_DEFAULT}%' LIMIT 3;`;
			const sampleResult = spawnSync(
				"mysql",
				[
					"-h",
					devDb.host,
					"-P",
					String(devDb.port),
					"-u",
					devDb.user,
					devDb.database,
					"-e",
					sampleQuery,
				],
				{
					env: { ...process.env, MYSQL_PWD: devDb.password },
					encoding: "utf-8",
				},
			);
			if (sampleResult.stdout?.trim()) {
				console.info(`  Sample migrated articles:\n${sampleResult.stdout}`);
			}
		}

		// Tanahpedia safe structure + baseline seed on the freshly-synced dev DB.
		// The prod dump is the canonical Tanahpedia content seed; this step only
		// creates missing tables, applies idempotent column upgrades, and inserts
		// lookup/baseline rows — it never drops or replaces synced content.
		if (dryRun) {
			console.info(
				"[dry-run] Would run: cargo make mysql-seed-tanahpedia-baseline (Tanahpedia safe structure + baseline seed on dev DB)",
			);
		} else {
			console.info(
				"Applying Tanahpedia safe structure + baseline seed on dev DB...",
			);
			const tanahpediaUpgradeResult = spawnSync(
				"cargo",
				["make", "mysql-seed-tanahpedia-baseline"],
				{
					cwd: path.resolve(projectDir, "data"),
					env: { ...process.env, DB_URL: devDbUrl },
					stdio: "inherit",
				},
			);
			if (tanahpediaUpgradeResult.status !== 0) {
				throw new Error(
					"Tanahpedia safe structure/baseline seed failed after prod sync",
				);
			}
			console.info("  Tanahpedia safe structure + baseline seed complete");

		}

		// S3 sync (optional if buckets are set)
		if (prodS3Bucket && devS3Bucket) {
			if (s3Endpoint) assertLocalAssetTarget(s3Endpoint, prodS3Bucket, devS3Bucket);
			if (!dryRun && s3Endpoint) {
				ensureRustfsRunning();
			}
			if (dryRun) {
				console.info(
					`[dry-run] Would ensure bucket s3://${devS3Bucket} exists`,
				);
				if (s3Endpoint) {
					console.info(
						`[dry-run] Would sync: AWS s3://${prodS3Bucket} → shared incremental mirror → RustFS s3://${devS3Bucket}`,
					);
				} else {
					console.info(
						`[dry-run] Would run: aws s3 sync s3://${prodS3Bucket} s3://${devS3Bucket} --delete`,
					);
				}
			} else {
				// Ensure dev bucket exists (upsert principle)
				console.info(`Ensuring S3 bucket '${devS3Bucket}' exists...`);
				const mbArgs = assetBucketCreateArgs({
					bucket: devS3Bucket, region: awsRegion, endpoint: s3Endpoint,
				});
				const mbResult = spawnSync("aws", mbArgs, {
					stdio: ["ignore", "pipe", "pipe"],
					encoding: "utf-8",
					env: s3Endpoint ? localAssetEnvironment() : process.env,
				});
				if (mbResult.status === 0) {
					console.info(`  Created bucket '${devS3Bucket}'`);
				} else {
					const stderr = mbResult.stderr || "";
					if (
						stderr.includes("BucketAlreadyOwnedByYou") ||
						stderr.includes("BucketAlreadyExists")
					) {
						console.info(`  Bucket '${devS3Bucket}' already exists`);
					} else {
						console.warn(`  Warning: Could not create bucket: ${stderr}`);
					}
				}

				if (s3Endpoint) {
					console.info("Syncing assets incrementally through the shared local mirror...");
					const directory = syncLocalAssetMirror({
						sourceBucket: prodS3Bucket,
						region: awsRegion,
						targetBucket: devS3Bucket,
						endpoint: s3Endpoint,
					});
					console.info(`  Asset mirror retained for all worktrees: ${directory}`);
				} else {
					// Direct S3-to-S3 sync (both on AWS)
					console.info("Syncing S3 from prod to dev...");
					const s3Result = spawnSync(
						"aws",
						[
							"s3",
							"sync",
							`s3://${prodS3Bucket}`,
							`s3://${devS3Bucket}`,
							"--delete",
						],
						{
							stdio: ["ignore", "pipe", "pipe"],
							encoding: "utf-8",
						},
					);
					if (s3Result.status !== 0) {
						const stderr = s3Result.stderr || "";
						console.warn(`  Warning: S3 sync failed: ${stderr}`);
					} else {
						console.info("  S3 sync complete");
					}
				}
			}
		} else if (!dryRun) {
			console.info(
				"Skipping S3 sync (set PROD_S3_BUCKET and S3_BUCKET to enable).",
			);
		}
		// A failed asset refresh must not mark the complete local sync fresh.
		if (!dryRun) writeDevCheckpoint(devDb, prodWatermark);
	};

	if (dryRun) {
		console.info(
			`[dry-run] Would authorize ingress on ${sgId} for ${publicIp}/32`,
		);
		await syncBody(["--ssl-mode=VERIFY_IDENTITY", "--ssl-ca=<RDS CA bundle>"]);
		console.info("[dry-run] Would revoke ingress on", sgId);
	} else {
		await withDevSyncIngress(ec2, sgId, `${publicIp}/32`, () =>
			syncBody(rdsMysqlTlsArgs(projectDir)),
		);
	}

	console.info("sync-from-prod finished.");
}

// --- dev/prod freshness checkpoint ---

const CHECKPOINT_TABLE = "dev_sync_checkpoint";

function recreateRevisionTriggers(
	devDb: MysqlUrlParts,
	prodHasHebrewDateTable: boolean,
): void {
	const triggerNames = mysqlQuery(
		devDb,
		`SELECT TRIGGER_NAME FROM information_schema.TRIGGERS
		WHERE TRIGGER_SCHEMA = DATABASE() AND (
			TRIGGER_NAME REGEXP '^trg_starter_'
			OR TRIGGER_NAME = 'trg_tanah_article_revision_update'
			OR TRIGGER_NAME REGEXP '^trg_tanah_article_metric(_block)?_revision_'
		)`,
	)
		.split(/\r?\n/)
		.filter(Boolean);
	if (triggerNames.length > 0) {
		mysqlQuery(
			devDb,
			triggerNames
				.map((name) => `DROP TRIGGER IF EXISTS \`${name.replace(/`/g, "``")}\``)
				.join(";"),
		);
	}
	// Apply the additive dependencies before the trigger migrations so an older
	// prod snapshot can still recreate the complete revision-trigger set. The
	// production answer is authoritative here: a locally surviving table does
	// not prove that the snapshot being restored contained that table.
	for (const migration of revisionTriggerMigrations(prodHasHebrewDateTable)) {
		mysqlQuery(
			devDb,
			fs.readFileSync(path.join(projectDir, "data", "mysql", migration), "utf8"),
		);
	}
}

function mysqlQuery(
	db: MysqlUrlParts,
	sql: string,
	tlsArgs: string[] = [],
): string {
	const res = spawnSync(
		"mysql",
		[
			...tlsArgs,
			"-h",
			db.host,
			"-P",
			String(db.port),
			"-u",
			db.user,
			...(db.database ? [db.database] : []),
			"-N",
			"-B",
			"-e",
			sql,
		],
		{
			env: { ...process.env, MYSQL_PWD: db.password },
			encoding: "utf-8",
		},
	);
	if (res.error) throw res.error;
	if (res.status !== 0)
		throw new Error(`mysql query failed: ${res.stderr || `exit ${res.status}`}`);
	return res.stdout ?? "";
}

/** Per-table UPDATE_TIME on the given DB — cheap freshness watermark. */
function queryTableUpdateTimes(
	db: MysqlUrlParts,
	tlsArgs: string[],
): Map<string, string | null> {
	// stats_expiry=0 in this session returns live values instead of the
	// default day-cached information_schema statistics.
	return parseTableTimes(
		mysqlQuery(
			db,
			`SET SESSION information_schema_stats_expiry=0; SELECT TABLE_NAME, UPDATE_TIME FROM information_schema.TABLES WHERE TABLE_SCHEMA='${db.database.replace(/'/g, "")}' ORDER BY TABLE_NAME`,
			tlsArgs,
		),
	);
}

function queryDevCheckpoint(db: MysqlUrlParts): Map<string, string | null> {
	try {
		return parseTableTimes(
			mysqlQuery(
				db,
				`SELECT table_name, update_time FROM ${CHECKPOINT_TABLE}`,
			),
		);
	} catch {
		// Missing checkpoint table = never synced by this flow → empty → stale.
		// A real query failure ends up the same: the sync attempt that follows
		// reports its own error.
		return new Map();
	}
}

function writeDevCheckpoint(
	db: MysqlUrlParts,
	times: ReadonlyMap<string, string | null>,
): void {
	if (times.size === 0) return;
	mysqlQuery(
		db,
		`CREATE TABLE IF NOT EXISTS ${CHECKPOINT_TABLE} (table_name VARCHAR(128) NOT NULL PRIMARY KEY, update_time DATETIME NULL, recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
	);
	const values = [...times.entries()]
		.map(
			([name, t]) =>
				`('${name.replace(/'/g, "''")}', ${t === null ? "NULL" : `'${t}'`})`,
		)
		.join(",");
	mysqlQuery(
		db,
		`REPLACE INTO ${CHECKPOINT_TABLE} (table_name, update_time) VALUES ${values}`,
	);
	console.info(
		`  Recorded prod checkpoint for ${times.size} tables in dev DB`,
	);
}

/**
 * `check-dev-db-freshness` — the cheap probe `ensure-dev-db --sync-from-prod`
 * runs each predev instead of a blind time throttle. Same SSM/SG plumbing as
 * the sync, but one information_schema read in place of dump+restore.
 * Exit 0 = dev DB matches the recorded prod checkpoint; non-zero = sync needed
 * (or couldn't be disproven — the sync attempt then reports its own error).
 */
async function runCheckFreshness(): Promise<void> {
	const { prodDb, devDb, sgId, publicIp, ec2 } = await resolveSyncContext();
	const fresh = await withDevSyncIngress(
		ec2,
		sgId,
		`${publicIp}/32`,
		async () =>
			isCheckpointCurrent(
				queryDevCheckpoint(devDb),
				queryTableUpdateTimes(prodDb, rdsMysqlTlsArgs(projectDir)),
			),
	);
	console.info(
		fresh
			? "dev DB matches the recorded prod checkpoint — sync not needed"
			: "dev DB is stale vs prod (or checkpoint missing) — sync required",
	);
	process.exit(fresh ? 0 : 4);
}

function ensureRustfsRunning(): void {
	const dockerComposePath = path.resolve(devopsDir, "docker-compose.yml");
	console.info("Ensuring RustFS is ready via docker-compose...");
	const result = spawnSync(
		"docker",
		[
			"compose",
			"-f",
			dockerComposePath,
			"up",
			"-d",
			"--wait",
			"--wait-timeout",
			"180",
		],
		{ stdio: "inherit" },
	);
	if (result.status !== 0) {
		throw new Error(
			"RustFS startup failed. Make sure Docker Desktop is running.",
		);
	}
	const init = spawnSync(
		"docker",
		[
			"compose",
			"-f",
			dockerComposePath,
			"run",
			"--build",
			"--rm",
			"--no-deps",
			"rustfs-init",
		],
		{ stdio: "inherit" },
	);
	if (init.status !== 0) {
		throw new Error(
			"RustFS bucket initialization failed; refusing to sync assets.",
		);
	}
}

function setupPythonVenv(dir: string, name = ".", fullSetup = true) {
	const result = spawnSync(
		"python",
		["-m", "venv", "--prompt", name, ".venv"],
		{ cwd: dir, stdio: "inherit" },
	);
	if (result.error) {
		console.error(
			`Error creating virtual environment in ${dir}:`,
			result.error.message,
		);
		return false;
	}
	if (result.status !== 0) {
		console.error(`Error creating virtual environment in ${dir}:`);
		return false;
	}
	return fullSetup ? pipInstall(dir) : false;
}
// Installs the pre-commit framework's git hooks (pre-commit + post-commit
// stages); the logic lives in install-git-hooks.mjs so the root package.json
// `prepare` script runs the same code on `bun install`/`bun install --frozen-lockfile`.
function installGitHooks(): void {
	const result = spawnSync(
		"node",
		[path.join(devopsDir, "install-git-hooks.mjs")],
		{ cwd: projectDir, stdio: "inherit" },
	);
	if (result.status !== 0) {
		throw new Error("Failed to install pre-commit git hooks");
	}
}

function resolveBunCommand(): string {
	if (!isWin) return "bun";
	const lookup = spawnSync("where", ["bun"], { encoding: "utf8" });
	const candidates = (lookup.stdout ?? "")
		.trim()
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	return (
		candidates
			.flatMap((candidate) => [
				candidate,
				path.join(path.dirname(candidate), "node_modules", "bun", "bin", "bun.exe"),
			])
			.find((candidate) => /\.exe$/i.test(candidate) && fs.existsSync(candidate)) ??
		"bun"
	);
}

function bunInstall(dir: string) {
	const result = spawnSync(resolveBunCommand(), ["install"], {
		cwd: dir,
		stdio: "inherit",
	});
	if (result.error) {
		console.error(
			`Error installing packages in ${dir}:`,
			result.error.message,
		);
		return false;
	}
	return result.status === 0;
}

function pipInstall(dir: string, inVenv = true) {
	const command = inVenv
		? path.join(dir, ".venv", isWin ? "Scripts" : "bin", isWin ? "python.exe" : "python")
		: "python";
	const result = spawnSync(command, ["-m", "pip", "install", "."], {
		cwd: dir,
		stdio: "inherit",
	});
	if (result.error) {
		console.error(
			`Error installing pip packages in ${dir}:`,
			result.error.message,
		);
		return false;
	}
	return result.status === 0;
}
function assertRustVersion() {
	// TODO: check using semver, TODO: inform if Rust is not installed
	console.info("Checking Rust version...");
	const supportedRustVersions = ["1.93.1"];
	const actualRustVersion = RegExp(/rustc\s+(\d+\.\d+\.\d+)/)
		.exec(
			spawnSync("rustc", ["--version"], {
			}).stdout.toString(),
		)?.[1]
		.trim();
	if (!actualRustVersion) {
		throw new Error("Rust version not found");
	}
	if (!supportedRustVersions.includes(actualRustVersion)) {
		throw new Error(
			`Rust version ${actualRustVersion} doesn't match supported versions: ${supportedRustVersions.join(", ")}`,
		);
	}
	console.info("Rust version is OK.");
}

function assertMAUIVersion() {
	// TODO: check using semver, TODO: inform if MAUI is not installed
	console.info("Checking .NET MAUI version...");
	// `dotnet workload list` reports the SDK feature band ("SDK 11.0.100"),
	// not the workload manifest — derive the expected band from the app
	// global.json pin so this check cannot go stale on SDK bumps.
	const sdkPin = JSON.parse(
		fs.readFileSync(path.join(projectDir, "app", "global.json"), "utf8"),
	).sdk.version;
	const [sdkMajor, sdkMinor, sdkPatch] = sdkPin.split(".").map(Number);
	const supportedMauiVersions = [
		`${sdkMajor}.${sdkMinor}.${Math.floor(sdkPatch / 100) * 100}`,
	];
	const result = spawnSync("dotnet", ["workload", "list"], {
	});
	const output = result.stdout
		? result.stdout.toString()
		: result.output.toString();
	const match = RegExp(/maui\s+[^\n]*SDK\s+(\d+\.\d+\.\d+)/).exec(output);
	const actualMauiVersion = match ? match[1] : null;
	if (!actualMauiVersion) {
		throw new Error("MAUI version not found");
	}
	if (!supportedMauiVersions.includes(actualMauiVersion)) {
		throw new Error(
			`.NET MAUI version ${actualMauiVersion} doesn't match supported versions: ${supportedMauiVersions.join(", ")}`,
		);
	}
	console.info(".NET MAUI version is OK.");
}

function assertPythonVersion() {
	// TODO: check using semver, TODO: inform if Python is not installed
	console.info("Checking Python version...");
	const supportedPythonVersions = ["3.14.0", "3.14.2"];
	const actualPythonVersion = spawnSync("python", ["--version"], {
	})
		.output.toString()
		.replace("Python", "")
		.replace(/,/g, "")
		.trim();
	if (!supportedPythonVersions.includes(actualPythonVersion)) {
		throw new Error(
			`Python version ${actualPythonVersion} doesn't match supported versions: ${supportedPythonVersions.join(", ")}`,
		);
	}
	console.info("Python version is OK.");
}

function assertNodeJSVersion() {
	// TODO: check using semver, TODO: inform if NodeJS is not installed.
	console.info("Checking NodeJS version...");
	const supportedNodeVersions = ["v26.10.0"];
	const actualNodeVersion = spawnSync("node", ["--version"])
		.output.toString()
		.replace(/,/g, "")
		.trim();
	if (!supportedNodeVersions.includes(actualNodeVersion)) {
		throw new Error(
			`NodeJS version ${actualNodeVersion} doesn't match supported versions: ${supportedNodeVersions.join(", ")}`,
		);
	}
	console.info("NodeJS version is OK.");
}

// Entry point
main().catch((err) => {
	console.error(err);
	process.exit(1);
});
