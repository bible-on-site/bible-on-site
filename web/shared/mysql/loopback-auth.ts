export function isLoopbackMysqlHost(hostname: string): boolean {
	const normalized = hostname.toLowerCase();
	return (
		normalized === "localhost" ||
		normalized === "127.0.0.1" ||
		normalized === "::1" ||
		normalized === "[::1]"
	);
}

/**
 * mysql2 3.26 requires explicit opt-in before asking the server for its RSA
 * public key over plaintext. Limit that opt-in to loopback development and
 * disposable test databases; network databases must use TLS or a pinned key.
 */
export function allowLoopbackMysqlPublicKeyRetrieval(hostname: string) {
	return isLoopbackMysqlHost(hostname)
		? { allowPublicKeyRetrieval: true as const }
		: {};
}
