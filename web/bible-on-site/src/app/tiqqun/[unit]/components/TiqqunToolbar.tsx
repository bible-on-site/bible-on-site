"use client";

import { type ReactNode, type RefObject, useSyncExternalStore } from "react";
import {
	FULLSCREEN_STATE_EVENTS,
	getFullscreenElement,
} from "@/lib/fullscreen";
import {
	saveTiqqunSettings,
	TIQQUN_CASINGS,
	TIQQUN_VIEWS,
	type TiqqunCasing,
	type TiqqunSettings,
	UNIT_START_ANCHOR,
} from "@/lib/tiqqun";
import styles from "../tiqqun.module.css";

function Icon({ children }: { children: ReactNode }) {
	return (
		<svg
			className={styles.icon}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			{children}
		</svg>
	);
}

const CASING_ICONS: Record<TiqqunCasing, ReactNode> = {
	rollers: (
		<Icon>
			<rect x="2.5" y="3" width="4.5" height="18" rx="2.2" />
			<rect x="17" y="3" width="4.5" height="18" rx="2.2" />
			<path d="M7 6h10M7 18h10M10 10.500h4M10 13.500h4" />
		</Icon>
	),
	tik: (
		<Icon>
			<path d="M12 2c.5 4 2.500 6 6 8H6c3.500-2 5.500-4 6-8zM7 10v8M17 10v8M4.500 21l1.500-3h12l1.500 3zM10 13.500h4" />
		</Icon>
	),
};

function Choice<K extends keyof TiqqunSettings>({
	legend,
	name,
	options,
	icons,
	settings,
	onBeforeChoose,
}: {
	legend: string;
	name: K;
	options: readonly { id: TiqqunSettings[K]; label: string }[];
	icons?: Record<TiqqunSettings[K], ReactNode>;
	settings: TiqqunSettings;
	onBeforeChoose: () => void;
}) {
	return (
		<fieldset className={styles.choice}>
			<legend className={styles.visuallyHidden}>{legend}</legend>
			{options.map(({ id, label }) => {
				const choose = () => {
					if (settings[name] === id) return;
					onBeforeChoose();
					saveTiqqunSettings({ ...settings, [name]: id });
				};
				return (
					<label key={id} title={icons && label}>
						<input
							type="radio"
							name={`tiqqun-${name}`}
							checked={settings[name] === id}
							onChange={choose}
							// A press before hydration already checked the radio, so
							// pressing it again fires a click but no change.
							onClick={choose}
						/>
						<span className={styles.option}>
							{icons?.[id]}
							<span className={icons && styles.besideIcon}>{label}</span>
						</span>
					</label>
				);
			})}
		</fieldset>
	);
}

function subscribeFullscreen(onChange: () => void): () => void {
	for (const event of FULLSCREEN_STATE_EVENTS)
		document.addEventListener(event, onChange);
	return () => {
		for (const event of FULLSCREEN_STATE_EVENTS)
			document.removeEventListener(event, onChange);
	};
}

/** Fills the screen with the scroll, where the browser allows it. */
function FullscreenButton({ target }: { target: RefObject<Element | null> }) {
	const isSupported = useSyncExternalStore(
		subscribeFullscreen,
		() => document.fullscreenEnabled === true,
		/* istanbul ignore next: server snapshot */ () => false,
	);
	const isFull = useSyncExternalStore(
		subscribeFullscreen,
		() => getFullscreenElement() !== null,
		/* istanbul ignore next: server snapshot */ () => false,
	);
	if (!isSupported) return null;
	const label = isFull ? "יציאה ממסך מלא" : "מסך מלא";
	return (
		<button
			type="button"
			className={styles.action}
			title={label}
			onClick={() => {
				const change = isFull
					? document.exitFullscreen()
					: target.current?.requestFullscreen();
				// A refusal leaves the page as it was.
				change?.catch(() => undefined);
			}}
		>
			<Icon>
				<path
					d={
						isFull
							? "M8 3v5H3M21 8h-5V3M16 21v-5h5M3 16h5v5"
							: "M8 3H3v5M21 8V3h-5M16 21h5v-5M3 16v5h5"
					}
				/>
			</Icon>
			<span className={styles.besideIcon}>{label}</span>
		</button>
	);
}

/** The reader's choices, in a bar that stays in view along the scroll. */
export function TiqqunToolbar({
	title,
	startLabel,
	settings,
	fullscreenTarget,
	onBeforeChoose,
}: {
	title: string;
	/** Left out where no Torah scroll is shown. */
	startLabel?: string;
	settings: TiqqunSettings;
	fullscreenTarget: RefObject<Element | null>;
	/** Runs while the old view is still on the page. */
	onBeforeChoose: () => void;
}) {
	return (
		<div className={styles.toolbar}>
			<div className={styles.toolbarRow}>
				<Choice
					legend="תצוגה"
					name="view"
					options={TIQQUN_VIEWS}
					settings={settings}
					onBeforeChoose={onBeforeChoose}
				/>
				<Choice
					legend="מראה הספר"
					name="casing"
					options={TIQQUN_CASINGS}
					icons={CASING_ICONS}
					settings={settings}
					onBeforeChoose={onBeforeChoose}
				/>
				<span className={styles.toolbarTitle} aria-hidden="true">
					{title}
				</span>
				<div className={styles.actions}>
					{startLabel && (
						<a
							className={styles.action}
							title={startLabel}
							href={`#${settings.view === "scroll" ? "written" : "pointed"}-${UNIT_START_ANCHOR}`}
						>
							<Icon>
								<path d="M5 4h14M12 20V9M7 13l5-5 5 5" />
							</Icon>
							<span className={styles.besideIcon}>{startLabel}</span>
						</a>
					)}
					<FullscreenButton target={fullscreenTarget} />
				</div>
			</div>
		</div>
	);
}
