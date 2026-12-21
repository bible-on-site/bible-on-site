import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { PerekIntro } from "../../../src/app/929/[number]/components/PerekIntro";
import { PerekText } from "../../../src/app/929/[number]/components/PerekText";
import { partitionPerekIllustrations } from "../../../src/lib/seo/perek-illustrations";
import { sampleImage } from "./perek-image-fixture";
import type { PerekObj } from "../../../src/data/perek-dto";
import type { PerekEntityReference } from "../../../src/lib/tanahpedia/service";

jest.mock("next/link", () => ({
	__esModule: true,
	default({ href, children }: { href: string; children: ReactNode }) {
		return <a href={href}>{children}</a>;
	},
}));

jest.mock("../../../src/app/929/[number]/components/ScrollToPasuk", () => ({
	ScrollToPasuk: () => null,
}));

const recordingTimeFrame = {
	from: "00:00:00",
	to: "00:00:00",
};

const perekObj: PerekObj = {
	perekId: 1,
	perekHeb: "א",
	header: "בראשית",
	helek: "תורה",
	sefer: "בראשית",
	source: "בראשית א",
	pesukim: [
		{
			segments: [
				{ type: "qri", value: "אוֹר", recordingTimeFrame },
				{ type: "qri", value: "בין", recordingTimeFrame },
				{ type: "qri", value: "אוֹר", recordingTimeFrame },
			],
		},
	],
};

function pasuk(value: string) {
	return {
		segments: [{ type: "qri" as const, value, recordingTimeFrame }],
	};
}

const threePasukPerek: PerekObj = {
	...perekObj,
	pesukim: [pasuk("פסוק ראשון"), pasuk("פסוק שני"), pasuk("פסוק שלישי")],
};

function reference(segmentStart: number): PerekEntityReference {
	return {
		entityId: "light",
		entityName: "אור",
		entityType: "OBJECT",
		entryUniqueName: "אור",
		pasukNumber: 1,
		segmentStart,
		segmentEnd: segmentStart,
	};
}

it("links each recorded occurrence in perek text", () => {
	render(
		<PerekText perekObj={perekObj} entityRefs={[reference(0), reference(2)]} />,
	);

	const links = screen.getAllByRole("link", { name: "אוֹר" });
	expect(links).toHaveLength(2);
	for (const link of links) {
		expect(link).toHaveAttribute("href", "/pedia/%D7%90%D7%95%D7%A8");
	}
	expect(screen.getByText("בין").closest("a")).toBeNull();
});

it("links all Jerusalem spellings to the canonical Hebrew entry without changing their text", () => {
	const spellings = ["יְרוּשָׁלִַם", "בִּירוּשָׁלַיִם", "ירושליים"];
	render(
		<PerekText
			perekObj={{
				...perekObj,
				pesukim: [
					{
						segments: spellings.map((value) => ({
							type: "qri",
							value,
							recordingTimeFrame,
						})),
					},
				],
			}}
			entityRefs={spellings.map((_, index) => ({
				entityId: "jerusalem",
				entityName: "ירושלים",
				entityType: "PLACE",
				entryUniqueName: "ירושלים",
				pasukNumber: 1,
				segmentStart: index,
				segmentEnd: index,
			}))}
		/>,
	);
	for (const spelling of spellings) {
		expect(screen.getByRole("link", { name: spelling })).toHaveAttribute(
			"href",
			`/pedia/${encodeURIComponent("ירושלים")}`,
		);
	}
});

it("places an illustration immediately before its pasuk without entering the verse span", () => {
	const image = {
		...sampleImage,
		verseRanges: [{ perekId: 1, pasukFrom: 2, pasukTo: 2 }],
	};
	const { container } = render(
		<PerekText
			perekObj={threePasukPerek}
			entityRefs={[]}
			imagesByPasuk={new Map([[2, [image]]])}
			priorityImageId={image.id}
		/>,
	);

	const figure = container.querySelector("article > figure");
	const pasuk2 = container.querySelector("#pasuk-2");
	expect(figure).not.toBeNull();
	expect(figure?.nextElementSibling).toBe(pasuk2);
	expect(pasuk2?.contains(figure ?? null)).toBe(false);
	expect(
		container.querySelectorAll('img[alt="איור לדוגמה לפרק"]'),
	).toHaveLength(1);
	expect(screen.getByRole("img", { name: image.alt })).toHaveAttribute(
		"loading",
		"eager",
	);
});

it("keeps editorial order for several illustrations before the same pasuk", () => {
	const first = { ...sampleImage, id: 21, alt: "איור ראשון" };
	const second = { ...sampleImage, id: 22, alt: "איור שני", avifSrcSet: "" };
	const { container } = render(
		<PerekText
			perekObj={threePasukPerek}
			entityRefs={[]}
			imagesByPasuk={new Map([[2, [first, second]]])}
			priorityImageId={first.id}
		/>,
	);

	const figures = [...container.querySelectorAll("article > figure")];
	expect(figures).toHaveLength(2);
	expect(
		figures.map((figure) => figure.querySelector("img")?.getAttribute("alt")),
	).toEqual(["איור ראשון", "איור שני"]);
	expect(figures[1].nextElementSibling).toBe(
		container.querySelector("#pasuk-2"),
	);
	expect(figures[0].querySelector("img")).toHaveAttribute("loading", "eager");
	expect(figures[1].querySelector("img")).toHaveAttribute("loading", "lazy");
});

it("renders inline caption emphasis and credit together", () => {
	const image = {
		...sampleImage,
		caption: "כיתוב רגיל",
		captionMarkdown: "**מילה -** הסבר",
		credit: "מאייר",
	};
	const { container } = render(
		<PerekText
			perekObj={threePasukPerek}
			entityRefs={[]}
			imagesByPasuk={new Map([[2, [image]]])}
			priorityImageId={image.id}
		/>,
	);

	const caption = container.querySelector("figcaption");
	expect(caption?.querySelector("strong")?.textContent).toBe("מילה -");
	expect(caption?.textContent).toBe("מילה - הסבר · מאייר");
});

it("keeps unranged images in the introduction and renders each image once", () => {
	const inline = {
		...sampleImage,
		id: 31,
		alt: "איור בתוך הפרק",
		verseRanges: [{ perekId: 1, pasukFrom: 2, pasukTo: 3 }],
	};
	const introduction = {
		...sampleImage,
		id: 32,
		alt: "איור בפתיחה",
		verseRanges: [],
	};
	const placement = partitionPerekIllustrations([inline, introduction], 1, 3);
	const { container } = render(
		<>
			<PerekIntro
				images={placement.introduction}
				priorityImageId={placement.priorityImageId}
			/>
			<PerekText
				perekObj={threePasukPerek}
				entityRefs={[]}
				imagesByPasuk={placement.byPasuk}
				priorityImageId={placement.priorityImageId}
			/>
		</>,
	);

	expect(screen.getAllByRole("img")).toHaveLength(2);
	expect(container.querySelectorAll('img[alt="איור בתוך הפרק"]')).toHaveLength(
		1,
	);
	expect(container.querySelectorAll('img[alt="איור בפתיחה"]')).toHaveLength(1);
	const inlineFigure = screen
		.getByRole("img", { name: "איור בתוך הפרק" })
		.closest("figure");
	expect(inlineFigure?.nextElementSibling).toBe(
		container.querySelector("#pasuk-2"),
	);
	expect(screen.getByRole("img", { name: "איור בפתיחה" })).toHaveAttribute(
		"loading",
		"eager",
	);
	expect(screen.getByRole("img", { name: "איור בתוך הפרק" })).toHaveAttribute(
		"loading",
		"lazy",
	);
});

it("server-renders a crawlable figure between the surrounding pesukim", () => {
	const image = {
		...sampleImage,
		verseRanges: [{ perekId: 1, pasukFrom: 2, pasukTo: 2 }],
	};
	const html = renderToString(
		<PerekText
			perekObj={threePasukPerek}
			entityRefs={[]}
			imagesByPasuk={new Map([[2, [image]]])}
			priorityImageId={image.id}
		/>,
	);

	const pasuk1 = html.indexOf('id="pasuk-1"');
	const figure = html.indexOf("<figure");
	const img = html.indexOf("<img");
	const pasuk2 = html.indexOf('id="pasuk-2"');
	const pasuk3 = html.indexOf('id="pasuk-3"');
	expect(pasuk1).toBeGreaterThanOrEqual(0);
	expect(figure).toBeGreaterThan(pasuk1);
	expect(img).toBeGreaterThan(figure);
	expect(pasuk2).toBeGreaterThan(img);
	expect(pasuk3).toBeGreaterThan(pasuk2);
	expect(html).toContain(
		'src="https://example-bucket.s3.il-central-1.amazonaws.com/perakim/sample.webp"',
	);
	expect(html).toContain('loading="eager"');
	expect(html.match(/sample\.webp/g)).toHaveLength(1);
});
