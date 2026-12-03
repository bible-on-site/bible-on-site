import { useSyncExternalStore } from "react";

function subscribe(listener: () => void) {
	document.addEventListener("visibilitychange", listener);
	return () => document.removeEventListener("visibilitychange", listener);
}

export function useContributionPageVisible() {
	return useSyncExternalStore(
		subscribe,
		() => document.visibilityState === "visible",
		() => false,
	);
}
