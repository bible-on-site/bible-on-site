import { NextResponse } from "next/server";
import { readBoundedJson } from "@/lib/bounded-json";

const QA_UPSTREAM_TIMEOUT_MS = 8_000;
const MAX_QA_BODY_BYTES = 8 * 1024;
const MAX_QUESTION_LENGTH = 500;
const MAX_PEREK_ID = 929;
const MAX_PEREK_IDS = 929;

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function qaServiceUrl(): string | null {
	const configured = process.env.QA_SERVICE_URL?.trim();
	return configured ? configured.replace(/\/+$/, "") : null;
}

interface QaRequestPayload {
	question: string;
	perekIds?: number[];
}

function positiveInteger(value: unknown): value is number {
	return Number.isSafeInteger(value) && (value as number) > 0;
}

function parseQaPayload(body: unknown): QaRequestPayload | null {
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		return null;
	}
	const input = body as { question?: unknown; perekIds?: unknown };
	if (
		typeof input.question !== "string" ||
		input.question.trim().length === 0 ||
		input.question.length > MAX_QUESTION_LENGTH
	) {
		return null;
	}
	const payload: QaRequestPayload = { question: input.question.trim() };
	if (input.perekIds !== undefined) {
		if (
			!Array.isArray(input.perekIds) ||
			input.perekIds.length > MAX_PEREK_IDS ||
			input.perekIds.some(
				(id) => !positiveInteger(id) || id > MAX_PEREK_ID,
			)
		) {
			return null;
		}
		if (input.perekIds.length > 0) {
			payload.perekIds = [...new Set(input.perekIds)].sort((a, b) => a - b);
		}
	}
	return payload;
}

function validSource(source: unknown): boolean {
	if (typeof source !== "object" || source === null) return false;
	const value = source as Record<string, unknown>;
	if (
		typeof value.name !== "string" ||
		typeof value.author !== "string" ||
		!positiveInteger(value.perekId) ||
		(value.perekId as number) > MAX_PEREK_ID
	) {
		return false;
	}
	if (value.type === "article") {
		return positiveInteger(value.articleId);
	}
	if (value.type === "perush") {
		return (
			typeof value.perushSlug === "string" &&
			value.perushSlug.length > 0 &&
			positiveInteger(value.pasuk) &&
			Number.isSafeInteger(value.noteIdx) &&
			(value.noteIdx as number) >= 0
		);
	}
	return false;
}

function validServiceResponse(data: unknown): boolean {
	if (typeof data !== "object" || data === null) return false;
	const value = data as { answers?: unknown; noAnswer?: unknown };
	return (
		typeof value.noAnswer === "boolean" &&
		Array.isArray(value.answers) &&
		value.answers.every((answer) => {
			if (typeof answer !== "object" || answer === null) return false;
			const item = answer as Record<string, unknown>;
			return (
				typeof item.text === "string" &&
				item.text.length > 0 &&
				typeof item.confidence === "number" &&
				Number.isFinite(item.confidence) &&
				item.confidence >= 0 &&
				item.confidence <= 1 &&
				typeof item.context === "string" &&
				item.context.length > 0 &&
				validSource(item.source)
			);
		})
	);
}

function noAnswer(unavailable: boolean, status = 200): NextResponse {
	return NextResponse.json(
		{ answers: [], noAnswer: true, ...(unavailable ? { unavailable } : {}) },
		{ status, headers: NO_STORE_HEADERS },
	);
}

/**
 * POST /api/qa/ask — validates the small public payload, then proxies it to
 * the configured QA service. Upstream absence or failure degrades to an
 * explicit unavailable response instead of a public 5xx.
 */
export async function POST(request: Request): Promise<NextResponse> {
	const body = await readBoundedJson(request, MAX_QA_BODY_BYTES);
	if (body.status !== "parsed") return noAnswer(false, 400);
	const payload = parseQaPayload(body.value);
	if (!payload) return noAnswer(false, 400);
	const upstream = qaServiceUrl();
	if (!upstream) return noAnswer(true);

	const controller = new AbortController();
	const timeout = setTimeout(
		() => controller.abort(),
		QA_UPSTREAM_TIMEOUT_MS,
	);
	try {
		const res = await fetch(`${upstream}/ask`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
			signal: controller.signal,
			cache: "no-store",
		});
		if (!res.ok) return noAnswer(true);
		const data: unknown = await res.json();
		if (!validServiceResponse(data)) {
			console.warn("QA service returned a malformed response");
			return noAnswer(true);
		}
		return NextResponse.json(data, {
			status: 200,
			headers: NO_STORE_HEADERS,
		});
	} catch (error) {
		console.warn("QA service ask failed", error);
		return noAnswer(true);
	} finally {
		clearTimeout(timeout);
	}
}
