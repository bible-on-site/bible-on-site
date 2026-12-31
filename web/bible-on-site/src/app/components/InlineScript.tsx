"use client";

/**
 * Emits an executable parser-inserted script in server HTML while rendering
 * inert text/plain markup on the client. React intentionally does not execute
 * scripts mounted during client rendering; the client type makes that contract
 * explicit and suppresses the development warning for executable scripts.
 */
export function InlineScript({ html }: { html: string }) {
	return (
		<script
			type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
			suppressHydrationWarning
			// biome-ignore lint/security/noDangerouslySetInnerHtml: the caller supplies a static build-time bootstrap, never request or user input.
			dangerouslySetInnerHTML={{ __html: html }}
		/>
	);
}
