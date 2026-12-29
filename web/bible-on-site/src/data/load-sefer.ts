import type { Perek, SefarimItem } from "./db/tanah-view-types";

export class BookRequestError extends Error {
	constructor(readonly status: number) {
		super(`Book request failed: ${status}`);
		this.name = "BookRequestError";
	}
}

// Keep a few recent books, rather than reconstructing the complete corpus in memory.
const cache = new Map<string, Promise<SefarimItem>>();
const resolvedCache = new Map<string, SefarimItem>();
const MAX_CACHED_BOOKS = 4;

/** Return a sefer already resolved in memory, or undefined if not yet loaded. */
export function getCachedSefer(file: string): SefarimItem | undefined {
	return resolvedCache.get(file);
}

/** Map every perekId in a loaded sefer JSON to its Perek. */
export function seferPerekMap(sefer: SefarimItem): Map<number, Perek> {
	const map = new Map<number, Perek>();
	if ("perakim" in sefer) {
		sefer.perakim.forEach((perek, idx) => {
			map.set(sefer.perekFrom + idx, perek);
		});
		return map;
	}
	for (const additional of sefer.additionals) {
		additional.perakim.forEach((perek, idx) => {
			map.set(additional.perekFrom + idx, perek);
		});
	}
	return map;
}

export function loadSefer(file: string): Promise<SefarimItem> {
	const existing = cache.get(file);
	if (existing) {
		cache.delete(file);
		cache.set(file, existing);
		return existing;
	}
	const request: Promise<SefarimItem> = Promise.resolve()
		.then(async () => {
			// The asset URL is content-addressed and served with immutable
			// caching, so the browser cache may serve repeat opens — a forced
			// revalidation would keep every book open on the network.
			const response = await fetch(file);
			if (!response.ok)
				throw new BookRequestError(response.status);
			const sefer = (await response.json()) as SefarimItem;
			if (cache.get(file) === request) {
				resolvedCache.set(file, sefer);
			}
			return sefer;
		})
		.catch((error) => {
			if (cache.get(file) === request) {
				cache.delete(file);
				resolvedCache.delete(file);
			}
			throw error;
		});
	cache.set(file, request);
	while (cache.size > MAX_CACHED_BOOKS) {
		for (const oldest of cache.keys()) {
			cache.delete(oldest);
			resolvedCache.delete(oldest);
			break;
		}
	}
	return request;
}
