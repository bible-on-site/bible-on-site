import React from "react";
import type { Segment } from "@/data/db/tanah-view-types";
import { isQriDifferentThanKtiv } from "@/data/db/tanah-view-types";
import { pointedSegment, segmentFlags } from "@/lib/tanach/niqqud";
import type { EntityRefLookup } from "@/lib/tanahpedia/entity-ref-lookup";
import { getSegmentRuns } from "@/lib/tanahpedia/entity-ref-lookup";
import { getTaamimPassage, isTaamimSegment } from "@/lib/taamim";
import {
	renderReadingText,
	TaamimVariantSpace,
	TaamimVariantText,
} from "./TaamimSegmentText";

type WordWrapper = (
	pasuk: number,
	segment: number,
	text: React.ReactNode,
) => React.ReactNode;

interface SegmentRangeResult {
	content: React.ReactNode[];
	trailingSpace: React.ReactNode;
}

export function renderSegmentRange(
	segments: Segment[],
	startIdx: number,
	endIdx: number,
	pasukIdx: number,
	ptuha: () => React.ReactNode,
	stuma: () => React.ReactNode,
	qriClassName: string,
	wordWrapper?: WordWrapper,
	perekId = 0,
): SegmentRangeResult {
	const content: React.ReactNode[] = [];
	const hasTaamim = getTaamimPassage(perekId) !== null;
	for (let i = startIdx; i <= endIdx; i++) {
		const segment = segments[i];
		const isQriWithDifferentKtiv =
			segment.type === "qri" && isQriDifferentThanKtiv(segment);
		// הסתר שם השם is display-only: the wrapped element reads the stored
		// preference and renders the masked form, while segment identity —
		// keys, word indices, recitation alignment — stays canonical.
		// Ordinary words never change with the preference, so they need no
		// client component or external-store subscription.
		const taamimSegment =
			hasTaamim &&
			(segment.type === "ktiv" || segment.type === "qri") &&
			isTaamimSegment(perekId, pasukIdx + 1, i + 1);
		let value: React.ReactNode = null;
		if (segment.type === "ktiv" || segment.type === "qri") {
			const pointed = pointedSegment(segment);
			const flags = segmentFlags(segment);
			value = taamimSegment ? (
				<TaamimVariantText
					perekId={perekId}
					pasuk={pasukIdx + 1}
					segmentIndex={i + 1}
					value={pointed}
					flags={flags}
				/>
			) : (
				renderReadingText(pointed, flags)
			);
		}
		const segmentContent =
			segment.type === "ktiv" ? (
				value
			) : segment.type === "qri" ? (
				isQriWithDifferentKtiv ? (
					<>
						(<span data-qri-label="" />
						{wordWrapper?.(pasukIdx + 1, i + 1, value) ?? value})
					</>
				) : (
					(wordWrapper?.(pasukIdx + 1, i + 1, value) ?? value)
				)
			) : segment.type === "ptuha" ? (
				ptuha()
			) : (
				stuma()
			);
		// The recitation control already owns each word's element. Ordinary
		// words and spaces need no extra layout objects when a chapter mounts.
		// Separate primitive array entries also preserve their text-node shaping
		// boundaries. Do not join them or allocate a fragment/key for each word.
		if (typeof segmentContent === "string") content.push(segmentContent);
		else {
			const segmentKey = `${pasukIdx + 1}-${i + 1}`;
			content.push(
				isQriWithDifferentKtiv ? (
					<span key={segmentKey} className={qriClassName}>
						{segmentContent}
					</span>
				) : (
					<React.Fragment key={segmentKey}>{segmentContent}</React.Fragment>
				),
			);
		}
		if (i < segments.length - 1 && i < endIdx) {
			content.push(
				taamimSegment && (segment.type === "ktiv" || segment.type === "qri") ? (
					<TaamimVariantSpace
						key={`space-${pasukIdx + 1}-${i + 1}`}
						perekId={perekId}
						pasuk={pasukIdx + 1}
						segmentIndex={i + 1}
						value={segment.value}
					/>
				) : (segment.type === "ktiv" || segment.type === "qri") &&
					segment.value.at(-1) === "־" ? null : (
					" "
				),
			);
		}
	}
	const lastSeg = segments[endIdx];
	const lastTaamimSegment =
		hasTaamim &&
		(lastSeg.type === "ktiv" || lastSeg.type === "qri") &&
		isTaamimSegment(perekId, pasukIdx + 1, endIdx + 1);
	const trailingSpace =
		endIdx >= segments.length - 1 ? null : lastTaamimSegment &&
			(lastSeg.type === "ktiv" || lastSeg.type === "qri") ? (
			<TaamimVariantSpace
				perekId={perekId}
				pasuk={pasukIdx + 1}
				segmentIndex={endIdx + 1}
				value={lastSeg.value}
			/>
		) : (lastSeg.type === "ktiv" || lastSeg.type === "qri") &&
			lastSeg.value.at(-1) === "־" ? null : (
			" "
		);
	return { content, trailingSpace };
}

/**
 * Intersects pasuk runs with a segment bound for partial-pasuk rendering
 * (reading-division range bounds may start or end mid-pasuk). Runs fully
 * outside the bound are dropped; boundary runs are clipped.
 */
export function clipSegmentRuns<T extends { startIdx: number; endIdx: number }>(
	runs: T[],
	startIdx: number,
	endIdx: number,
): T[] {
	return runs
		.map((run) => ({
			...run,
			startIdx: Math.max(run.startIdx, startIdx),
			endIdx: Math.min(run.endIdx, endIdx),
		}))
		.filter((run) => run.startIdx <= run.endIdx);
}

/**
 * Renders a pasuk's segments with entity ref links.
 * linkWrapper: renders a linked run (receives entryUniqueName, children, key).
 */
export function renderPasukWithEntityRefs(
	segments: Segment[],
	pasukIdx: number,
	entityRefLookup: EntityRefLookup,
	ptuha: () => React.ReactNode,
	stuma: () => React.ReactNode,
	qriClassName: string,
	linkWrapper: (
		entryUniqueName: string,
		children: React.ReactNode[],
		key: string,
	) => React.ReactNode,
	wordWrapper?: WordWrapper,
	perekId = 0,
): React.ReactNode[] {
	return renderPasukSegmentsWithEntityRefs(
		segments,
		pasukIdx,
		0,
		segments.length - 1,
		entityRefLookup,
		ptuha,
		stuma,
		qriClassName,
		linkWrapper,
		wordWrapper,
		perekId,
	);
}

/**
 * Renders a segment sub-range of a pasuk with entity ref links — the
 * shared text resolver for reading-division units whose bounds may cut
 * inside a pasuk (מסורה intra-pasuk breaks, Haftarah partial pesukim).
 * Entity-ref runs are clipped to the bound, so a linked phrase cut by a
 * unit boundary keeps its link on the included portion.
 */
export function renderPasukSegmentsWithEntityRefs(
	segments: Segment[],
	pasukIdx: number,
	startIdx: number,
	endIdx: number,
	entityRefLookup: EntityRefLookup,
	ptuha: () => React.ReactNode,
	stuma: () => React.ReactNode,
	qriClassName: string,
	linkWrapper: (
		entryUniqueName: string,
		children: React.ReactNode[],
		key: string,
	) => React.ReactNode,
	wordWrapper?: WordWrapper,
	perekId = 0,
): React.ReactNode[] {
	if (!entityRefLookup.has(pasukIdx + 1)) {
		const clippedStart = Math.max(0, startIdx);
		const clippedEnd = Math.min(segments.length - 1, endIdx);
		if (clippedStart > clippedEnd) return [];
		const { content, trailingSpace } = renderSegmentRange(
			segments,
			clippedStart,
			clippedEnd,
			pasukIdx,
			ptuha,
			stuma,
			qriClassName,
			wordWrapper,
			perekId,
		);
		if (trailingSpace != null) content.push(trailingSpace);
		return content;
	}
	const runs = clipSegmentRuns(
		getSegmentRuns(entityRefLookup, pasukIdx + 1, segments.length),
		startIdx,
		endIdx,
	);
	return runs.map((run) => {
		const { content, trailingSpace } = renderSegmentRange(
			segments,
			run.startIdx,
			run.endIdx,
			pasukIdx,
			ptuha,
			stuma,
			qriClassName,
			wordWrapper,
			perekId,
		);
		const trailSpace = trailingSpace;
		const runKey = `run-${pasukIdx + 1}-${run.startIdx}`;
		if (run.ref?.entryUniqueName) {
			return (
				<React.Fragment key={runKey}>
					{linkWrapper(run.ref.entryUniqueName, content, runKey)}
					{trailSpace}
				</React.Fragment>
			);
		}
		return (
			<React.Fragment key={runKey}>
				{content}
				{trailSpace}
			</React.Fragment>
		);
	});
}
