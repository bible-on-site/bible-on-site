import {
	allowedLiteralArticleCoordinates,
	assertLiteralArticleCoverage,
} from "~/lib/tanahpedia/contribution-article-grounding";
import type {
	ArticleLinkChange,
	ArticleLinkChangeInput,
	ArticleLinkState,
} from "~/lib/tanahpedia/contribution-article-links";
import { type Contribution, sameState } from "~/lib/tanahpedia/contributions";
import { objectSchema } from "./contribution-agent-protocol";
import type { ModelCatalogue } from "./contribution-llm.server";

export const ARTICLE_LINK_AGENT_GUIDE =
	"article_links: existing decimal article targetId required; after:{commands:[{relationshipKey,action,target}]}. Keep all commands for one article in a single article_links change and a separate PR; do not mix article_links with other change kinds. primaryPerek:replace {perekId}; coveringSources:add|remove|replace|clear {pasukCoordinates:[{perekId,pasuk}]}; dedicationAssignments:add|remove|replace {dedicationId,expiresAt?:UTC datetime|null}; moadim:add|remove|replace|clear {moedIds:number[]}. Use supplied perek/dedication/moed IDs only. New coveringSources add/replace coordinates must be exact paired points from this article's resolved literal citations; semantic meaning-only links are deferred. Ranges expand deterministically. Retain existing canonical/current-PR proposed points when preserving a sequence. If an explicit citation is unresolved, clarify instead of guessing; removal/clear and other metadata keep their normal validation. Reuse chapter IDs already supplied by currentRecords or catalogue. When a chapter identity is missing, search kind perek with its book/chapter label, then use its returned id for the appropriate perekId field and an integer pasuk verse number. currentRecords targets are already read; article_text supplies the remaining paged source prose. Keep an existing standalone coverage verification only by copying the current PR's complete coveringSources sequence exactly, for the same unchanged source and canonical covering verses. Never introduce a new verification action. Omit author attribution, article prose and pipeline-owned links.";

function referenceIds(catalogue: ModelCatalogue, family: string): number[] {
	return [
		...new Set(
			(catalogue.references?.[family] ?? []).flatMap((row) => {
				const id = Number(row.id);
				return Number.isSafeInteger(id) &&
					id > 0 &&
					id <= 2147483647 &&
					String(id) === String(row.id)
					? [id]
					: [];
			}),
		),
	];
}

function coveringCommands(after: ArticleLinkChange) {
	return after.commands.filter(
		(command) => command.relationshipKey === "coveringSources",
	);
}

function retainedVerification(
	articleId: string,
	current: unknown,
	preservedChanges: Contribution["changes"],
) {
	const saved = preservedChanges.find(
		(change) =>
			change.kind === "article_links" && change.targetId === articleId,
	);
	if (!saved?.after || !saved.before) return null;
	const live = current as Pick<
		ArticleLinkState,
		"sourceHash" | "coveringSources"
	> | null;
	if (
		!live ||
		live.sourceHash !== saved.before.sourceHash ||
		!sameState(live.coveringSources, saved.before.coveringSources)
	)
		return null;
	const commands = coveringCommands(saved.after as ArticleLinkChange);
	const command = commands.find(
		(command) =>
			command.action === "add" &&
			!command.target.pasukCoordinates.length &&
			typeof command.target.coverageVerified === "boolean",
	);
	return command ? { commands, value: command.target.coverageVerified } : null;
}

/** An agent revision may carry forward verification already in the reviewed sequence. */
export function agentArticleLinkVariant(
	catalogue: ModelCatalogue,
	preservedChanges: Contribution["changes"] = [],
) {
	const targets = catalogue.targets
		.filter((target) => target.kind === "article_links")
		.map((target) => target.id);
	if (!targets.length) return null;
	const variants = targets.map((id) =>
		articleLinkVariantForTarget(catalogue, id, preservedChanges),
	);
	return variants.length === 1
		? variants[0]
		: {
				...objectSchema(
					{
						kind: { const: "article_links" },
						targetId: { type: "string", enum: targets },
						after: { type: "object" },
					},
					["kind", "targetId", "after"],
				),
				oneOf: variants,
			};
}

function articleLinkVariantForTarget(
	catalogue: ModelCatalogue,
	articleId: string,
	preservedChanges: Contribution["changes"],
) {
	const target = catalogue.targets.find(
		(target) => target.kind === "article_links" && target.id === articleId,
	);
	const allowed = allowedLiteralArticleCoordinates(
		articleId,
		target?.current ?? target?.after,
		catalogue.articleGroundings ?? [],
		preservedChanges,
	);
	const retained = retainedVerification(
		articleId,
		target?.current ?? target?.after,
		preservedChanges,
	);
	const perakim = referenceIds(catalogue, "perek");
	const dedications = referenceIds(catalogue, "dedication");
	const moadim = referenceIds(catalogue, "moed");
	const commands: Record<string, unknown>[] = [];
	const command = (
		relationshipKey: string,
		action: Record<string, unknown>,
		target: Record<string, unknown>,
	) =>
		objectSchema(
			{ relationshipKey: { const: relationshipKey }, action, target },
			["relationshipKey", "action", "target"],
		);
	if (perakim.length) {
		commands.push(
			command(
				"primaryPerek",
				{ const: "replace" },
				objectSchema({ perekId: { type: "integer", enum: perakim } }, [
					"perekId",
				]),
			),
		);
	}
	const coordinates = perakim.length
		? {
				type: "array",
				uniqueItems: true,
				maxItems: 1000,
				items: objectSchema(
					{
						perekId: { type: "integer", enum: perakim },
						pasuk: { type: "integer", minimum: 1, maximum: 2147483647 },
					},
					["perekId", "pasuk"],
				),
			}
		: { type: "array", maxItems: 0 };
	if (perakim.length)
		commands.push(
			command(
				"coveringSources",
				{ const: "remove" },
				objectSchema({ pasukCoordinates: { ...coordinates, minItems: 1 } }, [
					"pasukCoordinates",
				]),
			),
		);
	if (retained)
		commands.push(
			command(
				"coveringSources",
				{ const: "add" },
				objectSchema(
					{
						pasukCoordinates: { type: "array", maxItems: 0 },
						coverageVerified: { const: retained.value },
					},
					["pasukCoordinates", "coverageVerified"],
				),
			),
		);
	const versesByChapter = new Map<number, number[]>();
	for (const coordinate of allowed) {
		const verses = versesByChapter.get(coordinate.perekId) ?? [];
		verses.push(coordinate.pasuk);
		versesByChapter.set(coordinate.perekId, verses);
	}
	const groundedCoordinates = allowed.length
		? {
				type: "array",
				uniqueItems: true,
				maxItems: 1000,
				items: {
					oneOf: [...versesByChapter].map(([perekId, verses]) =>
						objectSchema(
							{
								perekId: { const: perekId },
								pasuk: { type: "integer", enum: verses },
							},
							["perekId", "pasuk"],
						),
					),
				},
			}
		: { type: "array", maxItems: 0 };
	if (allowed.length)
		commands.push(
			command(
				"coveringSources",
				{ const: "add" },
				objectSchema(
					{ pasukCoordinates: { ...groundedCoordinates, minItems: 1 } },
					["pasukCoordinates"],
				),
			),
		);
	commands.push(
		command(
			"coveringSources",
			{ const: "replace" },
			objectSchema({ pasukCoordinates: groundedCoordinates }, [
				"pasukCoordinates",
			]),
		),
		command(
			"coveringSources",
			{ const: "clear" },
			objectSchema({ pasukCoordinates: { type: "array", maxItems: 0 } }, [
				"pasukCoordinates",
			]),
		),
	);
	if (dedications.length)
		commands.push(
			command(
				"dedicationAssignments",
				{ enum: ["add", "remove", "replace"] },
				objectSchema(
					{
						dedicationId: { type: "integer", enum: dedications },
						expiresAt: {
							type: ["string", "null"],
							pattern: "^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}$",
						},
					},
					["dedicationId"],
				),
			),
		);
	if (moadim.length)
		commands.push(
			command(
				"moadim",
				{ enum: ["add", "remove"] },
				objectSchema(
					{
						moedIds: {
							type: "array",
							uniqueItems: true,
							minItems: 1,
							maxItems: 1000,
							items: { type: "integer", enum: moadim },
						},
					},
					["moedIds"],
				),
			),
		);
	commands.push(
		command(
			"moadim",
			{ const: "replace" },
			objectSchema(
				{
					moedIds: moadim.length
						? {
								type: "array",
								uniqueItems: true,
								maxItems: 1000,
								items: { type: "integer", enum: moadim },
							}
						: { type: "array", maxItems: 0 },
				},
				["moedIds"],
			),
		),
		command(
			"moadim",
			{ const: "clear" },
			objectSchema({ moedIds: { type: "array", maxItems: 0 } }, ["moedIds"]),
		),
	);
	return objectSchema(
		{
			kind: { const: "article_links" },
			targetId: { type: "string", enum: [articleId] },
			after: objectSchema(
				{
					commands: {
						type: "array",
						uniqueItems: true,
						minItems: 1,
						maxItems: 40,
						items: { oneOf: commands },
					},
				},
				["commands"],
			),
		},
		["kind", "targetId", "after"],
	);
}

export function assertAgentArticleLinkReferences(
	change: ArticleLinkChangeInput,
	catalogue: ModelCatalogue,
	preservedChanges: Contribution["changes"] = [],
): void {
	const target = catalogue.targets.find(
		(target) =>
			target.kind === "article_links" && target.id === change.targetId,
	);
	if (!target)
		throw new Error("The agent did not read this article's current link state");
	const current = target.current ?? target.after;
	const retained = retainedVerification(
		change.targetId,
		current,
		preservedChanges,
	);
	const keepsVerification = Boolean(
		retained && sameState(coveringCommands(change.after), retained.commands),
	);
	const identities = {
		perek: new Set(referenceIds(catalogue, "perek")),
		dedication: new Set(referenceIds(catalogue, "dedication")),
		moed: new Set(referenceIds(catalogue, "moed")),
	};
	const known = (family: keyof typeof identities, id: number) => {
		if (!identities[family].has(id))
			throw new Error(
				"The agent referenced an article link outside its read catalogue",
			);
	};
	for (const command of change.after.commands) {
		switch (command.relationshipKey) {
			case "primaryPerek":
				known("perek", command.target.perekId);
				break;
			case "coveringSources":
				if (
					Object.hasOwn(command.target, "coverageVerified") &&
					!keepsVerification
				)
					throw new Error("Agents cannot change article coverage verification");
				for (const coordinate of command.target.pasukCoordinates)
					known("perek", coordinate.perekId);
				break;
			case "dedicationAssignments":
				known("dedication", command.target.dedicationId);
				break;
			case "moadim":
				for (const id of command.target.moedIds) known("moed", id);
				break;
		}
	}
	assertLiteralArticleCoverage(
		change,
		current,
		catalogue.articleGroundings ?? [],
		preservedChanges,
	);
}
