"use client";
import { usePathname, useRouter } from "next/navigation";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { usePushSubscription } from "@/app/components/PushNotificationsToggle";
import {
	DEFAULT_DIVINE_NAME_MASKING,
	type DivineNameKey,
	type DivineNameMaskingSettings,
} from "@/lib/divine-name-masking";
import {
	DIVINE_NAME_MASKING_EVENT,
	DIVINE_NAME_MASKING_KEY,
	getDivineNameMaskingSettings,
	saveDivineNameMaskingSettings,
} from "@/lib/divine-name-settings";
import {
	FULLSCREEN_STATE_EVENTS,
	getFullscreenElement,
} from "@/lib/fullscreen";
import {
	ALIYAH_MINHAG_OPTIONS,
	ALL_MINHAGIM,
	HAFTARA_MINHAG_OPTIONS,
} from "@/lib/minhag-preferences";
import { PUSH_MESSAGES, PUSH_SECTION_HREF } from "@/lib/push-notifications";
import {
	applyReaderSettings,
	DEFAULT_READER_SETTINGS,
	getStoredReaderSettings,
	PEREK_FONT_SCALES,
	PEREK_LINE_HEIGHTS,
	PEREK_TANAKH_FONTS,
	PEREK_WORD_SPACINGS,
	READER_SETTINGS_EVENT,
	READER_SETTINGS_STORAGE_KEY,
	type ReaderSettings as ReaderState,
	setStoredReaderSettings,
	TANAHPEDIA_LINK_CHOICE_LABELS,
	TANAHPEDIA_LINK_CHOICES,
	TANAKH_FONT_LABELS,
	TAAMIM_MODE_LABELS,
	TAAMIM_MODES,
	type TanahpediaLinkChoice,
} from "@/lib/reader-settings";
import { computeReaderSettingsPosition } from "@/lib/reader-settings-position";
import {
	getTaamimContextSnapshot,
	subscribeTaamimContext,
} from "@/lib/taamim";
import {
	DEFAULT_RECITATION_SETTINGS,
	getRecitationSettings,
	OPEN_READER_SETTINGS_EVENT,
	type OpenReaderSettingsDetail,
	RECITATION_SETTINGS_EVENT,
	RECITATION_SETTINGS_KEY,
	type RecitationSettings,
	type SettingsSection,
	saveRecitationSettings,
} from "@/lib/recitation-settings";
import {
	DEFAULT_SEFER_BOOKMARK_SETTINGS,
	getSeferBookmarkSettings,
	SEFER_BOOKMARKS_EVENT,
	SEFER_BOOKMARKS_KEY,
	type SeferBookmarkSettings,
	saveSeferBookmarkSettings,
} from "@/lib/sefer-bookmark-settings";
import {
	DEFAULT_SEFER_SCROLL_SYNC_SETTINGS,
	getSeferScrollSyncSettings,
	SEFER_SCROLL_SYNC_EVENT,
	SEFER_SCROLL_SYNC_KEY,
	type SeferScrollSyncSettings,
	saveSeferScrollSyncSettings,
} from "@/lib/sefer-scroll-sync-settings";
import styles from "./reader-settings.module.css";
import SettingsIcon from "./SettingsIcon";

/** Per-name הסתר שם השם radio options; labels show the resulting spelling. */
const MASK_OPTIONS: Record<
	DivineNameKey,
	{ option: string; label: string; custom?: boolean }[]
> = {
	elohim: [
		{ option: "asis", label: "אלהים" },
		{ option: "elokim", label: "אלקים" },
		{ option: "hyphen", label: "א-להים" },
		{ option: "custom", label: "אחר", custom: true },
	],
	yhwh: [
		{ option: "heh", label: "ה'" },
		{ option: "dalet", label: "ד'" },
		{ option: "custom", label: "אחר", custom: true },
	],
	el: [
		{ option: "asis", label: "אל" },
		{ option: "hyphen", label: "א-ל" },
	],
	shaddai: [
		{ option: "asis", label: "שדי" },
		{ option: "hyphen", label: "שד-י" },
		{ option: "custom", label: "אחר", custom: true },
	],
};

const MASK_NAMES: Record<DivineNameKey, string> = {
	elohim: "אלהים",
	yhwh: "יהוה",
	el: "אל",
	shaddai: "שדי",
};

// Fixed reading-unit mappings: מסורה units are deterministic canonical
// slices; these ids overlap שמות כ ב–יד / דברים ה ו–יח. Dynamic spread
// reporting can layer on top, while flat-route visibility stays serverless.
const MASORA_TAAMIM_UNITS = new Set([
	149, 150, 151, 152, 153, 154, 155, 156, 157, 534, 535, 536, 537, 538, 539,
	540, 541, 542, 543,
]);

function pathnameHasTaamimPassage(pathname: string): boolean {
	const parts = pathname.split("/").filter(Boolean).map((part) => {
		try {
			return decodeURIComponent(part);
		} catch {
			return part;
		}
	});
	if (parts[0] === "929")
		return parts[1] === "70" || parts[1] === "158";
	if (parts[0] === "פרשה" || parts[0] === "parasha")
		return parts[1] === "יתרו" || parts[1] === "ואתחנן";
	if (parts[0] === "מסורה" || parts[0] === "masora")
		return MASORA_TAAMIM_UNITS.has(Number.parseInt(parts[1] ?? "", 10));
	return false;
}

type DisclosureKey = "spacing" | "masking" | "references";

/** Header button that reveals a group of secondary settings on demand. */
function Disclosure({
	label,
	open,
	onToggle,
	children,
}: {
	label: string;
	open: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	const bodyId = useId();
	return (
		<div className={styles.disclosure}>
			<button
				type="button"
				className={styles.disclosureToggle}
				aria-expanded={open}
				aria-controls={bodyId}
				onClick={onToggle}
			>
				{label}
				<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
					<path
						d="M4 6l4 4 4-4"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.8"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			</button>
			<div id={bodyId} className={styles.disclosureBody} hidden={!open}>
				{children}
			</div>
		</div>
	);
}

/** One independently saved Tanahpedia link-density preference. */
function TanahpediaLinkChoiceGroup({
	label,
	value,
	onChange,
}: {
	label: string;
	value: TanahpediaLinkChoice;
	onChange: (choice: TanahpediaLinkChoice) => void;
}) {
	const name = useId();
	return (
		<fieldset className={styles.nameFieldset}>
			<legend>{label}</legend>
			<div className={styles.nameOptions}>
				{TANAHPEDIA_LINK_CHOICES.map((choice) => (
					<label key={choice}>
						<input
							type="radio"
							name={name}
							value={choice}
							checked={value === choice}
							onChange={() => onChange(choice)}
						/>
						{TANAHPEDIA_LINK_CHOICE_LABELS[choice]}
					</label>
				))}
			</div>
		</fieldset>
	);
}

export default function ReaderSettings() {
	const [display, setDisplay] = useState<ReaderState>(DEFAULT_READER_SETTINGS);
	const [recitation, setRecitation] = useState<RecitationSettings>(
		DEFAULT_RECITATION_SETTINGS,
	);
	const [masking, setMasking] = useState<DivineNameMaskingSettings>(
		DEFAULT_DIVINE_NAME_MASKING,
	);
	const [bookmarks, setBookmarks] = useState<SeferBookmarkSettings>(
		DEFAULT_SEFER_BOOKMARK_SETTINGS,
	);
	const [scrollSync, setScrollSync] = useState<SeferScrollSyncSettings>(
		DEFAULT_SEFER_SCROLL_SYNC_SETTINGS,
	);
	const [scrollSyncCapable, setScrollSyncCapable] = useState(false);
	// SeferComposite exposes the active bookmark-capable view through the
	// document's data-book-view flag; plain-text readers never mount those
	// Perek tabs, so their settings stay out of the panel (#3873). Parasha
	// and Masora books share the same flag without rendering Perek tabs
	// either, so the group is scoped to the 929 reader path as well.
	const [seferMode, setSeferMode] = useState(false);
	const [section, setSection] = useState<SettingsSection>("display");
	const [scoped, setScoped] = useState(false);
	// Lives on the always-mounted root so reopening keeps the reader's groups.
	const [expanded, setExpanded] = useState<Record<DisclosureKey, boolean>>({
		spacing: false,
		masking: false,
		references: false,
	});
	const toggleExpanded = (key: DisclosureKey) =>
		setExpanded((current) => ({ ...current, [key]: !current[key] }));
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	const dialog = useRef<HTMLDialogElement>(null);
	const titleId = useId();
	const router = useRouter();
	// Reads state lazily — only when the reader opens the panel (#3732).
	const push = usePushSubscription({ auto: false });
	const updateDisplay = (patch: Partial<ReaderState>) => {
		const next = { ...display, ...patch };
		setDisplay(next);
		setStoredReaderSettings(next);
		applyReaderSettings(next);
	};
	const updateRecitation = (patch: Partial<RecitationSettings>) =>
		saveRecitationSettings({ ...recitation, ...patch });
	const updateMasking = (patch: Partial<DivineNameMaskingSettings>) =>
		saveDivineNameMaskingSettings({ ...masking, ...patch });
	// Backs up the disabled fieldset: per-name choices only change while on.
	const updateMaskingChoice = (patch: Partial<DivineNameMaskingSettings>) => {
		if (masking.enabled) updateMasking(patch);
	};
	const updateBookmarks = (patch: Partial<SeferBookmarkSettings>) =>
		saveSeferBookmarkSettings({ ...bookmarks, ...patch });
	const updateScrollSync = (enabled: boolean) =>
		saveSeferScrollSyncSettings(enabled);
	// Option edits while the layer is hidden would be invisible — the
	// disabled fieldset mirrors masking's own guard.
	const updateBookmarksChoice = (patch: Partial<SeferBookmarkSettings>) => {
		if (bookmarks.enabled) updateBookmarks(patch);
	};
	const close = useCallback(() => {
		dialog.current?.close();
		setAnchor(null);
		anchor?.focus();
	}, [anchor]);
	/**
	 * Daily browser reminder (#3732). Opt-out works straight from here;
	 * opt-in subscribes directly only when permission is already granted.
	 * "default" must not prompt from the dropdown — it navigates to the
	 * dedicated bulletin card, whose enable button is the sole
	 * requestPermission call site. "denied"/"unsupported" show their states
	 * with the checkbox disabled.
	 */
	const onReminderChange = (checked: boolean) => {
		if (!checked) {
			void push.disable();
			return;
		}
		if (Notification.permission === "granted") {
			void push.subscribe();
			return;
		}
		/* istanbul ignore else: denied/unsupported keep the checkbox disabled */
		if (Notification.permission === "default") {
			close();
			router.push(PUSH_SECTION_HREF);
		}
	};
	const pathname = usePathname();
	const seferTaamimContext = useSyncExternalStore(
		subscribeTaamimContext,
		getTaamimContextSnapshot,
		() => null,
	);
	const taamimApplicable =
		seferTaamimContext?.source === "sefer"
			? seferTaamimContext.applicable
			: pathnameHasTaamimPassage(pathname);
	useEffect(() => {
		const root = document.documentElement;
		const syncMode = () =>
			setSeferMode(
				pathname.startsWith("/929") && root.hasAttribute("data-book-view"),
			);
		syncMode();
		const observer = new MutationObserver(syncMode);
		observer.observe(root, {
			attributes: true,
			attributeFilter: ["data-book-view"],
		});
		return () => observer.disconnect();
	}, [pathname]);

	useEffect(() => {
		const storedDisplay = getStoredReaderSettings();
		setDisplay(storedDisplay);
		applyReaderSettings(storedDisplay);
		setRecitation(getRecitationSettings());
		setMasking(getDivineNameMaskingSettings());
		setBookmarks(getSeferBookmarkSettings());
		setScrollSync(getSeferScrollSyncSettings());
		const updated = (event: Event) =>
			setRecitation((event as CustomEvent<RecitationSettings>).detail);
		// Same-tab writes from the top-nav accessibility menu dispatch through
		// READER_SETTINGS_EVENT; the panel mirrors them so both controls agree.
		const displayUpdated = (event: Event) =>
			setDisplay((event as CustomEvent<ReaderState>).detail);
		const maskingUpdated = (event: Event) =>
			setMasking((event as CustomEvent<DivineNameMaskingSettings>).detail);
		const bookmarksUpdated = (event: Event) =>
			setBookmarks((event as CustomEvent<SeferBookmarkSettings>).detail);
		const scrollSyncUpdated = (event: Event) =>
			setScrollSync((event as CustomEvent<SeferScrollSyncSettings>).detail);
		// Cross-tab storage events fire for every key — only re-read the
		// preferences this panel actually shows, so unrelated writes elsewhere
		// in another tab don't churn its controls.
		const OWNED_KEYS = new Set<string>([
			READER_SETTINGS_STORAGE_KEY,
			RECITATION_SETTINGS_KEY,
			DIVINE_NAME_MASKING_KEY,
			SEFER_BOOKMARKS_KEY,
			SEFER_SCROLL_SYNC_KEY,
		]);
		const stored = (event: StorageEvent) => {
			if (!OWNED_KEYS.has(event.key ?? "")) return;
			setDisplay(getStoredReaderSettings());
			setRecitation(getRecitationSettings());
			setMasking(getDivineNameMaskingSettings());
			setBookmarks(getSeferBookmarkSettings());
			setScrollSync(getSeferScrollSyncSettings());
			applyReaderSettings(getStoredReaderSettings());
		};
		const opened = (event: Event) => {
			const detail = (event as CustomEvent<OpenReaderSettingsDetail>).detail;
			setSection(detail.section);
			setScoped(detail.scoped);
			setAnchor(detail.opener);
		};
		window.addEventListener(OPEN_READER_SETTINGS_EVENT, opened);
		window.addEventListener(RECITATION_SETTINGS_EVENT, updated);
		window.addEventListener(READER_SETTINGS_EVENT, displayUpdated);
		window.addEventListener(DIVINE_NAME_MASKING_EVENT, maskingUpdated);
		window.addEventListener(SEFER_BOOKMARKS_EVENT, bookmarksUpdated);
		window.addEventListener(SEFER_SCROLL_SYNC_EVENT, scrollSyncUpdated);
		window.addEventListener("storage", stored);
		return () => {
			window.removeEventListener(OPEN_READER_SETTINGS_EVENT, opened);
			window.removeEventListener(RECITATION_SETTINGS_EVENT, updated);
			window.removeEventListener(READER_SETTINGS_EVENT, displayUpdated);
			window.removeEventListener(DIVINE_NAME_MASKING_EVENT, maskingUpdated);
			window.removeEventListener(SEFER_BOOKMARKS_EVENT, bookmarksUpdated);
			window.removeEventListener(SEFER_SCROLL_SYNC_EVENT, scrollSyncUpdated);
			window.removeEventListener("storage", stored);
		};
	}, []);
	const position = useCallback(() => {
		if (!anchor) return;
		const panel = dialog.current;
		/* istanbul ignore next -- the portal mounts in the same commit as its anchor */
		if (!panel) return;
		const box = anchor.getBoundingClientRect();
		const next = computeReaderSettingsPosition(
			box,
			{
				width: panel.offsetWidth,
				height: Math.max(panel.scrollHeight, panel.offsetHeight),
			},
			{ width: window.innerWidth, height: window.innerHeight },
		);
		panel.style.left = `${next.left}px`;
		panel.style.top = `${next.top}px`;
		panel.style.maxHeight = `${next.maxHeight}px`;
	}, [anchor]);
	// The synchronized-scrolling choice belongs to תצוגה but is meaningful
	// only while the canonical-perek Sefer that implements it owns the page.
	// Parasha and Masora flipbooks share the generic data-sefer-view scroll
	// lock, so this observes the narrower capability marker written outside
	// React by Sefer rather than inferring support from the URL (a closing
	// overlay can share the same route).
	useEffect(() => {
		const readCapability = () =>
			setScrollSyncCapable(
				document.documentElement.hasAttribute("data-sefer-scroll-sync-capable"),
			);
		readCapability();
		const observer = new MutationObserver(readCapability);
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-sefer-scroll-sync-capable"],
		});
		return () => observer.disconnect();
	}, []);
	useEffect(() => {
		if (!anchor || !dialog.current) return;
		const panel = dialog.current;
		panel.showModal();
		// Re-read the real subscription on every open — the surface may have
		// been changed on the homepage card in another visit (#3732).
		void push.refresh();
		// Using the panel must not count as an outside click for popovers under
		// it (the download menu keeps its selected range while settings change).
		const keepUnderlyingOpen = (event: MouseEvent) => event.stopPropagation();
		panel.addEventListener("mousedown", keepUnderlyingOpen);
		// The flip-book hotkey provider listens on document. Modal key input is
		// owned by the dialog, but stopping propagation must not prevent native
		// button activation; Escape is handled here because React's delegated
		// keydown handler no longer sees it.
		const keepKeysInDialog = (event: KeyboardEvent) => {
			event.stopPropagation();
			if (event.key === "Escape") {
				event.preventDefault();
				close();
			}
		};
		panel.addEventListener("keydown", keepKeysInDialog);
		const closeOnBackdropClick = (event: MouseEvent) => {
			if (event.target !== panel) return;
			const bounds = panel.getBoundingClientRect();
			if (
				event.clientX < bounds.left ||
				event.clientX > bounds.right ||
				event.clientY < bounds.top ||
				event.clientY > bounds.bottom
			)
				close();
		};
		panel.addEventListener("click", closeOnBackdropClick);
		const fullscreenChanged = () => {
			const fullscreenElement = getFullscreenElement();
			// A popover anchored inside a fullscreen book cannot survive that
			// surface leaving the browser top layer. Close it with the surface;
			// while still fullscreen, only follow the gear's new position.
			if (!fullscreenElement?.contains(anchor)) {
				close();
				return;
			}
			position();
		};
		position();
		window.addEventListener("resize", position);
		window.addEventListener("scroll", position, true);
		for (const type of FULLSCREEN_STATE_EVENTS) {
			document.addEventListener(type, fullscreenChanged);
		}
		return () => {
			panel.close();
			panel.removeEventListener("mousedown", keepUnderlyingOpen);
			panel.removeEventListener("keydown", keepKeysInDialog);
			panel.removeEventListener("click", closeOnBackdropClick);
			window.removeEventListener("resize", position);
			window.removeEventListener("scroll", position, true);
			for (const type of FULLSCREEN_STATE_EVENTS) {
				document.removeEventListener(type, fullscreenChanged);
			}
		};
	}, [anchor, close, position, push.refresh]);
	// Disclosures and asynchronous settings rows change the panel's content
	// height without a window resize, so re-measure after every open render.
	useEffect(() => {
		position();
	});
	useEffect(() => {
		if (!anchor) return;
		const focusSelector =
			section === "display"
				? 'input[aria-label="גודל גופן"]'
				: 'input[aria-label="מהירות"]';
		dialog.current?.querySelector<HTMLInputElement>(focusSelector)?.focus();
	}, [anchor, section]);
	const fullscreenElement = anchor ? getFullscreenElement() : null;
	const portalTarget =
		anchor && fullscreenElement?.contains(anchor)
			? fullscreenElement
			: typeof document === "undefined"
				? null
				: document.body;
	return (
		<>
			<div className={styles.container} data-testid="reader-settings">
				<button
					type="button"
					className={styles.button}
					aria-label="הגדרות קריאה"
					aria-haspopup="dialog"
					aria-expanded={Boolean(anchor)}
					onClick={(event) => {
						setSection("display");
						setScoped(false);
						setAnchor(event.currentTarget);
					}}
				>
					<SettingsIcon />
				</button>
			</div>
			{anchor &&
				portalTarget &&
				createPortal(
					<dialog
						ref={dialog}
						className={styles.panel}
						dir="rtl"
						aria-labelledby={titleId}
						onCancel={(event) => {
							event.preventDefault();
							close();
						}}
					>
						<header className={styles.panelHeader}>
							<strong id={titleId}>
								{scoped && section === "recitation"
									? "הגדרות קריינות"
									: "הגדרות קריאה"}
							</strong>
							<button type="button" aria-label="סגירת הגדרות" onClick={close}>
								×
							</button>
						</header>
						{!scoped && (
							<nav className={styles.categories} aria-label="קטגוריות הגדרות">
								<button
									type="button"
									aria-pressed={section === "display"}
									onClick={() => setSection("display")}
								>
									תצוגה
								</button>
								<button
									type="button"
									aria-pressed={section === "recitation"}
									onClick={() => setSection("recitation")}
								>
									קריינות
								</button>
							</nav>
						)}
						{section === "display" ? (
							<section aria-label="תצוגה" className={styles.section}>
								<label>
									גודל גופן
									<output>
										{Math.round(PEREK_FONT_SCALES[display.fontStep] * 100)}%
									</output>
									<input
										aria-label="גודל גופן"
										type="range"
										min="0"
										max={PEREK_FONT_SCALES.length - 1}
										step="1"
										value={display.fontStep}
										onChange={(e) =>
											updateDisplay({ fontStep: Number(e.target.value) })
										}
									/>
								</label>
								<label>
									גופן פסוקים
									<select
										aria-label="גופן פסוקים"
										value={display.fontId}
										onChange={(e) =>
											updateDisplay({ fontId: Number(e.target.value) })
										}
									>
										{PEREK_TANAKH_FONTS.map((font, index) => (
											<option key={font || "default"} value={index}>
												{TANAKH_FONT_LABELS[font]}
											</option>
										))}
									</select>
									<small>גופני טעמים לפסוקים</small>
								</label>
								{taamimApplicable && (
									<label data-testid="taamim-setting">
										טעמי עשרת הדברות
										<select
											aria-label="טעמי עשרת הדברות"
											value={display.taamim}
											onChange={(e) =>
												updateDisplay({
													taamim: e.target.value as ReaderState["taamim"],
												})
											}
										>
											{TAAMIM_MODES.map((mode) => (
												<option key={mode} value={mode}>
													{TAAMIM_MODE_LABELS[mode]}
												</option>
											))}
										</select>
										<small>חל על עשרת הדברות בלבד; ברירת המחדל משולב</small>
									</label>
								)}
								<Disclosure
									label="הפניות"
									open={expanded.references}
									onToggle={() => toggleExpanded("references")}
								>
									<TanahpediaLinkChoiceGroup
										label="פסוקים"
										value={display.tanahpediaPesukim}
										onChange={(choice) =>
											updateDisplay({ tanahpediaPesukim: choice })
										}
									/>
									<TanahpediaLinkChoiceGroup
										label="מאמרים"
										value={display.tanahpediaArticles}
										onChange={(choice) =>
											updateDisplay({ tanahpediaArticles: choice })
										}
									/>
									<small>
										ההגדרה למאמרים חלה גם על קישורים בין ערכי תנכפדיה.
									</small>
								</Disclosure>
								<label>
									מנהג חלוקת העליות
									<select
										aria-label="מנהג חלוקת העליות"
										value={display.aliyahCustom}
										onChange={(e) =>
											updateDisplay({
												aliyahCustom: e.target
													.value as ReaderState["aliyahCustom"],
											})
										}
									>
										<option value={ALL_MINHAGIM}>כל המנהגים</option>
										{ALIYAH_MINHAG_OPTIONS.map((option) => (
											<option key={option.id} value={option.id}>
												{option.label}
											</option>
										))}
									</select>
									<small>חלוקת העליות בפרשה ובתצוגת הספר</small>
								</label>
								<label>
									מנהג קריאת ההפטרה
									<select
										aria-label="מנהג קריאת ההפטרה"
										value={display.haftaraCustom}
										onChange={(e) =>
											updateDisplay({
												haftaraCustom: e.target
													.value as ReaderState["haftaraCustom"],
											})
										}
									>
										<option value={ALL_MINHAGIM}>כל המנהגים</option>
										{HAFTARA_MINHAG_OPTIONS.map((option) => (
											<option key={option.id} value={option.id}>
												{option.label}
											</option>
										))}
									</select>
									<small>הפטרות בפרשה ובתצוגת הספר</small>
								</label>
								{scrollSyncCapable && (
									<fieldset className={styles.maskingGroup}>
										<legend>
											<label>
												גלילה מסונכרנת של הפרק והפירושים
												<input
													className={styles.maskingToggle}
													type="checkbox"
													checked={scrollSync.enabled}
													onChange={(event) =>
														updateScrollSync(event.target.checked)
													}
												/>
											</label>
										</legend>
										<small>
											גלילה בפרק מקרבת את הפירוש לפסוק המתאים, וגלילה בפירוש
											מקרבת את הפרק לאותו פסוק
										</small>
									</fieldset>
								)}
								<Disclosure
									label="ריווח"
									open={expanded.spacing}
									onToggle={() => toggleExpanded("spacing")}
								>
									<label>
										ריווח אופקי<output>{display.wordStep + 1}</output>
										<input
											aria-label="ריווח אופקי"
											type="range"
											min="0"
											max={PEREK_WORD_SPACINGS.length - 1}
											step="1"
											value={display.wordStep}
											onChange={(e) =>
												updateDisplay({ wordStep: Number(e.target.value) })
											}
										/>
										<small>רווח בין מילים</small>
									</label>
									<label>
										ריווח אנכי<output>{display.lineStep + 1}</output>
										<input
											aria-label="ריווח אנכי"
											type="range"
											min="0"
											max={PEREK_LINE_HEIGHTS.length - 1}
											step="1"
											value={display.lineStep}
											onChange={(e) =>
												updateDisplay({ lineStep: Number(e.target.value) })
											}
										/>
										<small>רווח בין שורות</small>
									</label>
								</Disclosure>
								<fieldset className={styles.maskingGroup}>
									<legend>
										<label>
											הסתר שם השם
											<input
												className={styles.maskingToggle}
												type="checkbox"
												checked={masking.enabled}
												onChange={(e) =>
													updateMasking({ enabled: e.target.checked })
												}
											/>
										</label>
									</legend>
									<small>
										הצגת שמות ה' בכתיב מקוצר (למשל ה' וא-להים). ההגדרה חלה על
										התצוגה בלבד
									</small>
									<Disclosure
										label="כתיב השמות"
										open={expanded.masking}
										onToggle={() => toggleExpanded("masking")}
									>
										<fieldset
											className={styles.choices}
											disabled={!masking.enabled}
										>
											{(Object.keys(MASK_OPTIONS) as DivineNameKey[]).map(
												(name) => (
													<fieldset key={name} className={styles.nameFieldset}>
														<legend>{MASK_NAMES[name]}</legend>
														<div className={styles.nameOptions}>
															{MASK_OPTIONS[name].map(({ option, label }) => (
																<label key={option}>
																	<input
																		type="radio"
																		name={`mask-${name}`}
																		value={option}
																		checked={masking[name] === option}
																		onChange={() =>
																			updateMaskingChoice({
																				[name]: option,
																			} as Partial<DivineNameMaskingSettings>)
																		}
																	/>
																	{label}
																</label>
															))}
														</div>
														{MASK_OPTIONS[name].some((o) => o.custom) && (
															<input
																aria-label={`כתיב חלופי עבור ${MASK_NAMES[name]}`}
																className={styles.customText}
																type="text"
																dir="rtl"
																placeholder="כתיב חלופי"
																value={
																	masking[
																		`${name}Custom` as keyof DivineNameMaskingSettings
																	] as string
																}
																disabled={masking[name] !== "custom"}
																onChange={(e) =>
																	updateMaskingChoice({
																		[`${name}Custom`]: e.target.value,
																	} as Partial<DivineNameMaskingSettings>)
																}
															/>
														)}
													</fieldset>
												),
											)}
										</fieldset>
									</Disclosure>
								</fieldset>
								{seferMode && (
									<fieldset className={styles.maskingGroup}>
										<legend>
											<label>
												סימניות פרקים
												<input
													className={styles.maskingToggle}
													type="checkbox"
													checked={bookmarks.enabled}
													onChange={(e) =>
														updateBookmarks({ enabled: e.target.checked })
													}
												/>
											</label>
										</legend>
										<small>לשוניות פרקים בשולי הספר לניווט מהיר</small>
										{/* קיבוע is the only remaining perek-tab choice
									   (#2974): placement, orientation, order and the
									   upcoming-only filter are fixed reader constants, so
									   the option group no longer needs its own disclosure. */}
										<fieldset
											className={styles.choices}
											disabled={!bookmarks.enabled}
										>
											<label>
												קיבוע
												<select
													aria-label="קיבוע סימניות"
													value={bookmarks.attachment}
													onChange={(e) =>
														updateBookmarksChoice({
															attachment: e.target
																.value as SeferBookmarkSettings["attachment"],
														})
													}
												>
													<option value="leaf">מסתובב עם הדף</option>
													<option value="pinned">קבוע לספר</option>
												</select>
											</label>
										</fieldset>
									</fieldset>
								)}
								{/* Daily browser reminder (#3732): same shared
								    subscription state and operations as the
								    dedicated bulletin card. Hidden entirely when
								    the deployment has push turned off. */}
								{push.status !== "hidden" && push.status !== "loading" && (
									<fieldset className={styles.maskingGroup}>
										<legend>
											<label>
												התראה יומית בדפדפן
												<input
													className={styles.maskingToggle}
													type="checkbox"
													checked={push.status === "on"}
													disabled={
														push.busy ||
														push.status === "denied" ||
														push.status === "unsupported"
													}
													onChange={(event) =>
														onReminderChange(event.target.checked)
													}
												/>
											</label>
										</legend>
										<small>
											{push.failed
												? PUSH_MESSAGES.error
												: (PUSH_MESSAGES[push.status] ??
													"התראה עם הפרק היומי, גם כשהאתר סגור")}
										</small>
									</fieldset>
								)}
							</section>
						) : (
							<section aria-label="קריינות" className={styles.section}>
								<label>
									מהירות<output dir="ltr">{recitation.speed}×</output>
									<input
										aria-label="מהירות"
										type="range"
										min="0.5"
										max="2"
										step="0.25"
										value={recitation.speed}
										onChange={(e) =>
											updateRecitation({ speed: Number(e.target.value) })
										}
									/>
								</label>
								<label>
									גלילה אוטומטית בזמן הקריינות
									<input
										aria-label="גלילה אוטומטית בזמן הקריינות"
										className={styles.maskingToggle}
										type="checkbox"
										checked={recitation.autoScroll}
										onChange={(event) =>
											updateRecitation({ autoScroll: event.target.checked })
										}
									/>
									<small>
										הפסוק או המילה המושמעים נשארים גלויים בזמן ההשמעה
									</small>
								</label>
								<label>
									אורך הפסקה בין פסוקים
									<select
										aria-label="אורך הפסקה בין פסוקים"
										value={recitation.versePauseMs ?? "original"}
										onChange={(e) =>
											updateRecitation({
												versePauseMs:
													e.target.value === "original"
														? null
														: Number(e.target.value),
											})
										}
									>
										<option value="original">לפי ההקלטה</option>
										{[0, 500, 1000, 1500, 2000, 3000, 5000].map((ms) => (
											<option key={ms} value={ms}>
												{ms === 0 ? "ללא הפסקה" : `${ms / 1000} שניות`}
											</option>
										))}
									</select>
									<small>הפסקה מותאמת זמינה בפרקים עם חלוקה לפסוקים</small>
								</label>
								<label>
									עוצמה<output>{Math.round(recitation.volume * 100)}%</output>
									<input
										aria-label="עוצמה"
										type="range"
										min="0"
										max="1"
										step="0.05"
										value={recitation.volume}
										onChange={(e) =>
											updateRecitation({ volume: Number(e.target.value) })
										}
									/>
								</label>
							</section>
						)}
					</dialog>,
					portalTarget,
				)}
		</>
	);
}
