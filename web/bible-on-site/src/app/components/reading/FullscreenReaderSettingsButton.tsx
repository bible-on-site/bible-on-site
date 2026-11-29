"use client";

import type React from "react";
import { useEffect, useState } from "react";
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

	if (!active) return null;

	return (
		<button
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
