"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import SettingsIcon from "@/app/929/[number]/components/SettingsIcon";
import {
	FULLSCREEN_STATE_EVENTS,
	getFullscreenElement,
} from "@/lib/fullscreen";
import { openReaderSettings } from "@/lib/recitation-settings";

/**
 * Bottom-toolbar entry point to the shared reader-settings popover. It exists
 * only while this book's own wrapper is the active fullscreen element, so the
 * ordinary top-bar trigger remains the sole entry point outside fullscreen.
 */
export function FullscreenReaderSettingsButton({
	targetRef,
}: {
	targetRef: React.RefObject<HTMLElement | null>;
}) {
	const [active, setActive] = useState(false);
	const buttonRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		const update = () => {
			const target = targetRef.current;
			setActive(Boolean(target && getFullscreenElement() === target));
		};
		update();
		for (const type of FULLSCREEN_STATE_EVENTS) {
			document.addEventListener(type, update);
		}
		return () => {
			for (const type of FULLSCREEN_STATE_EVENTS) {
				document.removeEventListener(type, update);
			}
		};
	}, [targetRef]);

	useEffect(() => {
		if (!active) return;
		const button = buttonRef.current;
		/* istanbul ignore next -- the button mounts in the same commit that activates it */
		if (!button) return;
		// Space/Enter must activate this button rather than bubble into the
		// flip-book's document-level next-page shortcut. Stopping propagation
		// leaves the native activation behavior intact.
		const keepActivationOnButton = (event: KeyboardEvent) => {
			if (event.key === " " || event.key === "Enter") event.stopPropagation();
		};
		button.addEventListener("keydown", keepActivationOnButton);
		return () => button.removeEventListener("keydown", keepActivationOnButton);
	}, [active]);

	if (!active) return null;

	return (
		<button
			ref={buttonRef}
			type="button"
			className="flipbook-toolbar-button flipbook-toolbar-action flipbook-toolbar-reader-settings"
			aria-label="הגדרות קריאה"
			aria-haspopup="dialog"
			title="הגדרות קריאה"
			onClick={(event) =>
				openReaderSettings("display", event.currentTarget)
			}
		>
			<SettingsIcon />
		</button>
	);
}
