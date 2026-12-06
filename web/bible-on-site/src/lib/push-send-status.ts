/**
 * HTTP status for push sender results. A completely failed send is a provider
 * error even when targeted; otherwise a targeted empty result is the miss the
 * controlled delivery check needs to see.
 */
export function pushSendStatus(
	{ sent, failed }: { sent: number; failed: number },
	targeted: boolean,
): 200 | 404 | 502 {
	if (sent === 0 && failed > 0) return 502;
	if (targeted && sent === 0) return 404;
	return 200;
}
