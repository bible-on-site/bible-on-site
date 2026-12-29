import { MOCK_DATE_COOKIE } from "@/util/date";

function writeCookie(cookie: string) {
	// Use the same path for setup and expiry even when a test visits a nested URL.
	// biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API and getCurrentDate reads its cookie jar synchronously.
	document.cookie = `${cookie}; Path=/`;
}

/** Expose the raw cookie value only for the synchronous read or render. */
export function withMockDateCookie<T>(value: string, read: () => T): T {
	writeCookie(`${MOCK_DATE_COOKIE}=${value}`);
	try {
		return read();
	} finally {
		writeCookie(`${MOCK_DATE_COOKIE}=; Max-Age=0`);
	}
}
