export function contributionReviewerDatabase(): URL {
	const configured = URL.parse(process.env.DB_URL ?? "");
	if (
		configured?.protocol !== "mysql:" ||
		!["localhost", "127.0.0.1", "[::1]"].includes(configured.hostname) ||
		!/^\/tanah_(?:test|e2e_[a-f0-9]{4,16})$/.test(configured.pathname)
	)
		throw new Error(
			"Reviewer E2E requires a disposable loopback Tanah fixture",
		);
	return configured;
}
