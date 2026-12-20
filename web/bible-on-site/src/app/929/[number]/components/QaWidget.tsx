"use client";

import { toLetters } from "gematry";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	QA_NAVIGATE_SEFER_EVENT,
	QA_WIDGET_TOGGLE_EVENT,
} from "./qa-navigation";
import styles from "./qa-widget.module.css";

type SearchScope = "perek" | "sefer" | "all";

interface QaAnswerSource {
	type: "article" | "perush";
	name: string;
	author: string;
	perekId: number;
	articleId?: number;
	perushSlug?: string;
	pasuk?: number;
	noteIdx?: number;
}

interface QaAnswer {
	text: string;
	confidence: number;
	source: QaAnswerSource;
}

interface QaAskResponse {
	answers: QaAnswer[];
	noAnswer: boolean;
	unavailable?: boolean;
}

const SOURCE_LABELS: Record<QaAnswerSource["type"], string> = {
	article: "מאמר",
	perush: "פירוש",
};
const QA_ASK_TIMEOUT_MS = 8_000;

interface QaWidgetProps {
	perekId: number;
	seferPerekIds: number[];
}

function isBookView(): boolean {
	return document.documentElement.dataset.bookView != null;
}

function currentReaderPerekId(fallbackPerekId: number): number {
	if (!isBookView()) return fallbackPerekId;
	const published = Number(document.documentElement.dataset.qaActivePerek);
	return Number.isSafeInteger(published) && published > 0
		? published
		: fallbackPerekId;
}

function buildCitationHref(source: QaAnswerSource): string {
	if (source.type === "article" && source.articleId != null) {
		return `/929/${source.perekId}/${source.articleId}`;
	}
	if (source.type === "perush" && source.perushSlug) {
		const base = `/929/${source.perekId}/${encodeURIComponent(source.perushSlug)}`;
		if (source.pasuk != null && source.noteIdx != null) {
			const params = new URLSearchParams({
				pasuk: String(source.pasuk),
				note: String(source.noteIdx),
			});
			return `${base}?${params.toString()}`;
		}
		return base;
	}
	return `/929/${source.perekId}`;
}

function answerKey(answer: QaAnswer): string {
	return JSON.stringify([
		answer.source.type,
		answer.source.perekId,
		answer.source.articleId,
		answer.source.perushSlug,
		answer.source.pasuk,
		answer.source.noteIdx,
		answer.text,
	]);
}

function citationLabel(source: QaAnswerSource): string {
	const kind = SOURCE_LABELS[source.type];
	if (source.type === "perush" && source.pasuk != null) {
		return `${kind}: ${source.name} - פסוק ${toLetters(source.pasuk)}`;
	}
	return `${kind}: ${source.name} - ${source.author}`;
}

function QaWidgetContent({ perekId, seferPerekIds }: QaWidgetProps) {
	const [open, setOpen] = useState(false);
	const [question, setQuestion] = useState("");
	const [loading, setLoading] = useState(false);
	const [response, setResponse] = useState<QaAskResponse | null>(null);
	const [error, setError] = useState(false);
	const [scope, setScope] = useState<SearchScope>("perek");
	const [inBookView, setInBookView] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const backdropRef = useRef<HTMLButtonElement>(null);
	const restoreFocusRef = useRef<HTMLElement | null>(null);
	const titleId = useId();

	const openWidget = useCallback(() => {
		restoreFocusRef.current =
			// activeElement is null only when the document itself is unfocused,
			// and SVGElements are not HTMLElements; neither is a restore target.
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: /* istanbul ignore next -- unfocused-document edge, see comment above */ null;
		setOpen(true);
	}, []);
	const closeWidget = useCallback(() => setOpen(false), []);
	const toggleWidget = useCallback(() => {
		if (open) closeWidget();
		else openWidget();
	}, [open, openWidget, closeWidget]);

	useEffect(() => {
		if (!open) {
			restoreFocusRef.current?.focus();
			restoreFocusRef.current = null;
			return;
		}
		inputRef.current?.focus();
		function onKey(event: KeyboardEvent) {
			if (event.key === "Escape") {
				closeWidget();
				return;
			}
			if (event.key !== "Tab" || !panelRef.current) return;
			const focusable = Array.from(
				panelRef.current.querySelectorAll<HTMLElement>(
					'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
				),
			);
			/* istanbul ignore if -- the panel always renders its close button */
			if (focusable.length === 0) return;
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;
			const outside = !panelRef.current.contains(active);
			if (event.shiftKey && (active === first || outside)) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && (active === last || outside)) {
				event.preventDefault();
				first.focus();
			}
		}
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, closeWidget]);

	// aria-modal does not by itself remove the page underneath from assistive
	// technology or focus order. The portal's backdrop and panel are direct body
	// children, so every other body child stays inert while the dialog is open.
	useEffect(() => {
		if (!open) return;
		const overlay = new Set<Element>(
			[backdropRef.current, panelRef.current].filter(
				(element): element is HTMLElement => element != null,
			),
		);
		const inerted: Element[] = [];
		for (const sibling of document.body.children) {
			if (overlay.has(sibling) || sibling.hasAttribute("inert")) continue;
			sibling.setAttribute("inert", "");
			inerted.push(sibling);
		}
		return () => {
			for (const element of inerted) element.removeAttribute("inert");
		};
	}, [open]);

	useEffect(() => {
		const check = () => setInBookView(isBookView());
		check();
		const observer = new MutationObserver(check);
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-book-view"],
		});
		return () => observer.disconnect();
	}, []);

	// The sefer toolbar cannot be a parent of this body-level portal, so it
	// toggles the widget through a document event.
	useEffect(() => {
		document.addEventListener(QA_WIDGET_TOGGLE_EVENT, toggleWidget);
		return () =>
			document.removeEventListener(QA_WIDGET_TOGGLE_EVENT, toggleWidget);
	}, [toggleWidget]);

	const handleAsk = useCallback(async () => {
		const q = question.trim();
		if (!q || loading) return;
		setLoading(true);
		setResponse(null);
		setError(false);

		const payload: Record<string, unknown> = { question: q };
		if (scope === "perek") {
			// In book view the server-rendered perek prop is stale after a page
			// turn, so read the chapter the flipbook publishes at click time.
			payload.perekIds = [currentReaderPerekId(perekId)];
		} else if (scope === "sefer") {
			payload.perekIds = [...seferPerekIds].sort((a, b) => a - b);
		}

		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), QA_ASK_TIMEOUT_MS);
		try {
			const res = await fetch("/api/qa/ask", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
				signal: controller.signal,
			});
			if (!res.ok) throw new Error(`QA ask failed with status ${res.status}`);
			setResponse((await res.json()) as QaAskResponse);
		} catch (askError) {
			console.warn("QA ask failed", askError);
			setError(true);
		} finally {
			clearTimeout(timeout);
			setLoading(false);
		}
	}, [question, loading, perekId, seferPerekIds, scope]);

	const handleCitationClick = useCallback(
		(source: QaAnswerSource) => {
			document.dispatchEvent(
				new CustomEvent(QA_NAVIGATE_SEFER_EVENT, { detail: source }),
			);
			closeWidget();
		},
		[closeWidget],
	);

	const changeScope = useCallback((nextScope: SearchScope) => {
		setScope(nextScope);
		setResponse(null);
		setError(false);
	}, []);

	const hasResults =
		response && !response.noAnswer && response.answers.length > 0;
	const serviceUnavailable = error || response?.unavailable === true;

	return (
		<>
			{/* In sefer view the toolbar owns the visible entry point. */}
			{!inBookView && (
				<button
					type="button"
					className={styles.fab}
					onClick={toggleWidget}
					aria-label={open ? "סגור חיפוש" : "שאלה על הפרק"}
					data-flipbook-no-flip
				>
					{open ? "✕" : "?"}
				</button>
			)}

			{open && (
				<button
					ref={backdropRef}
					type="button"
					className={styles.backdrop}
					onClick={closeWidget}
					aria-label="סגור"
					data-flipbook-no-flip
				/>
			)}

			{open && (
				<aside
					ref={panelRef}
					className={styles.panel}
					data-flipbook-no-flip
					role="dialog"
					aria-modal="true"
					aria-labelledby={titleId}
				>
					<header className={styles.panelHeader}>
						<div>
							<h2 className={styles.panelTitle} id={titleId}>
								שאלה על הפרק
							</h2>
							<p className={styles.panelSubtitle}>חיפוש במפרשים ובמאמרים</p>
						</div>
						<button
							type="button"
							className={styles.closeBtn}
							onClick={closeWidget}
							aria-label="סגור חלון התשובות"
						>
							×
						</button>
					</header>

					<fieldset className={styles.scopeGroup} disabled={loading}>
						<legend className={styles.srOnly}>טווח חיפוש</legend>
						{(
							[
								["perek", "בפרק זה"],
								["sefer", "בספר זה"],
								["all", 'בכל התנ"ך'],
							] as [SearchScope, string][]
						).map(([value, label]) => (
							<label key={value} className={styles.scopeLabel}>
								<input
									type="radio"
									name="qa-scope"
									className={styles.scopeRadio}
									value={value}
									checked={scope === value}
									onChange={() => changeScope(value)}
								/>
								<span className={styles.scopeText}>{label}</span>
							</label>
						))}
					</fieldset>

					<div className={styles.form}>
						<input
							ref={inputRef}
							type="text"
							className={styles.input}
							placeholder="הקלד שאלה בעברית..."
							value={question}
							onChange={(event) => setQuestion(event.target.value)}
							onKeyDown={(event) => event.key === "Enter" && handleAsk()}
							aria-label="שאלה על הפרק"
							maxLength={500}
							disabled={loading}
						/>
						<button
							type="button"
							className={styles.sendBtn}
							onClick={handleAsk}
							disabled={loading || !question.trim()}
							aria-label="שליחת שאלה"
						>
							{loading ? "..." : "›"}
						</button>
					</div>

					<div className={styles.results} aria-live="polite">
						{serviceUnavailable && (
							<p className={styles.noAnswer}>שירות התשובות אינו זמין כעת.</p>
						)}
						{response &&
							!serviceUnavailable &&
							(!hasResults ? (
								<p className={styles.noAnswer}>לא נמצאו תשובות מתאימות.</p>
							) : (
								<ul className={styles.list}>
									{response.answers.map((answer) => (
										<li
											key={answerKey(answer)}
											className={styles.card}
										>
											<p className={styles.text}>{answer.text}</p>
											<footer className={styles.cardFooter}>
												{inBookView &&
												seferPerekIds.includes(answer.source.perekId) ? (
													<button
														type="button"
														className={styles.citation}
														onClick={() => handleCitationClick(answer.source)}
													>
														{citationLabel(answer.source)}
													</button>
												) : (
													// Citations outside the mounted sefer cannot use
													// the in-book navigation event; keep them real links.
													<Link
														href={buildCitationHref(answer.source)}
														target={inBookView ? "_blank" : undefined}
														rel={inBookView ? "noreferrer" : undefined}
														className={styles.citation}
														onClick={closeWidget}
													>
														{citationLabel(answer.source)}
													</Link>
												)}
												<span className={styles.confidence}>
													{`התאמה ${Math.round(answer.confidence * 100)}%`}
												</span>
											</footer>
										</li>
									))}
								</ul>
							))}
					</div>
				</aside>
			)}
		</>
	);
}

/**
 * Renders the QA widget via a React portal on document.body so that
 * fixed-position elements escape all ancestor stacking contexts.
 */
export function QaWidget(props: QaWidgetProps) {
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);
	if (!mounted) return null;
	return createPortal(<QaWidgetContent {...props} />, document.body);
}
