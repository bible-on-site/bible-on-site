import path from "node:path";

export function rdsMysqlTlsArgs(
	projectDir: string,
	env: Pick<NodeJS.ProcessEnv, "PROD_RDS_CA_PATH"> = process.env,
): string[] {
	const configured = env.PROD_RDS_CA_PATH;
	const ca = configured
		? path.resolve(projectDir, configured)
		: path.resolve(
				projectDir,
				"web",
				"bulletin",
				"src",
				"rds-il-central-1-rsa2048-g1.pem",
			);
	return ["--ssl-mode=VERIFY_IDENTITY", `--ssl-ca=${ca}`];
}
