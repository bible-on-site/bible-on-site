/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, within } from "@testing-library/react";

jest.mock("next/image", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<span
			role="img"
			aria-label={props.alt as string}
			data-src={props.src as string}
			data-width={props.width as number}
			data-height={props.height as number}
			data-sizes={props.sizes as string}
			data-loading={props.loading as string}
			data-draggable={String(props.draggable)}
			className={props.className as string}
		/>
	),
}));

jest.mock("@/app/929/[number]/components/sefer.module.css", () => ({
	__esModule: true,
	default: new Proxy(
		{},
		{
			get: (_target, prop) => (typeof prop === "string" ? prop : ""),
		},
	),
}));
jest.mock("@/app/929/[number]/components/carousel.module.css", () => ({
	__esModule: true,
	default: new Proxy(
		{},
		{
			get: (_target, prop) => (typeof prop === "string" ? prop : ""),
		},
	),
}));

import { SeferIllustrationGallery } from "@/app/929/[number]/components/SeferIllustrationGallery";
import type { PerekIllustration } from "@/lib/seo/perek-illustrations";
import { sampleImage } from "./perek-image-fixture";

const SLIDE_WIDTH = 400;

function illustration(
	id: number,
	overrides: Partial<PerekIllustration> = {},
): PerekIllustration {
	return {
		...sampleImage,
		id,
		alt: `איור ${id}`,
		caption: `כיתוב ${id}`,
		captionMarkdown: null,
		credit: null,
		avifSrcSet: "",
		...overrides,
	};
}

function layout(scroller: HTMLElement, count: number, scrollLeft = 0) {
	Object.defineProperties(scroller, {
		scrollWidth: { configurable: true, value: count * SLIDE_WIDTH },
		clientWidth: { configurable: true, value: SLIDE_WIDTH },
		scrollLeft: { configurable: true, writable: true, value: scrollLeft },
	});
	scroller.style.direction = "rtl";
	scroller.getBoundingClientRect = () =>
		({ left: 0, right: SLIDE_WIDTH, width: SLIDE_WIDTH }) as DOMRect;
	Array.from(scroller.children).forEach((slide, index) => {
		const start = -(index * SLIDE_WIDTH);
		slide.getBoundingClientRect = () =>
			({
				left: start - scroller.scrollLeft,
				right: start - scroller.scrollLeft + SLIDE_WIDTH,
				width: SLIDE_WIDTH,
			}) as DOMRect;
	});
}

function renderGallery(illustrations: PerekIllustration[]) {
	const view = render(
		<div dir="rtl">
			<SeferIllustrationGallery illustrations={illustrations} />
		</div>,
	);
	return {
		...view,
		scroller: view.container.querySelector(
			".illustrationCarousel",
		) as HTMLElement | null,
	};
}

describe("SeferIllustrationGallery", () => {
	it("reserves no space when the perek has no illustrations", () => {
		const { container } = renderGallery([]);
		expect(container.querySelector("figure")).toBeNull();
		expect(container.querySelector("img")).toBeNull();
	});

	it("renders one illustration without gallery controls", () => {
		const image = illustration(17, {
			avifSrcSet: sampleImage.avifSrcSet,
			captionMarkdown: "כיתוב **מודגש** ראשון",
			credit: "צלם לדוגמה",
		});
		const { container } = renderGallery([image]);

		expect(screen.getByRole("img", { name: image.alt })).toHaveAttribute(
			"data-loading",
			"lazy",
		);
		expect(screen.getByRole("img", { name: image.alt })).toHaveAttribute(
			"data-draggable",
			"false",
		);
		expect(
			container.querySelector('picture source[type="image/avif"]'),
		).toHaveAttribute("srcset", expect.stringContaining("sample-640.avif"));
		expect(screen.getByText("מודגש").tagName).toBe("STRONG");
		expect(screen.getByText(/צלם לדוגמה/)).toBeInTheDocument();
		expect(container.querySelector("[data-flipbook-no-flip]")).toBeNull();
		expect(
			screen.queryByRole("button", { name: "איור הבא" }),
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "איור קודם" }),
		).not.toBeInTheDocument();
	});

	it("keeps multiple illustrations in editorial order with captions paired to their figures", () => {
		const images = [
			illustration(17, { credit: "קרדיט ראשון" }),
			illustration(18, {
				captionMarkdown: "כיתוב **שני**",
				credit: "קרדיט שני",
			}),
			illustration(19),
		];
		const { container } = renderGallery(images);
		const figures = Array.from(container.querySelectorAll("figure"));

		expect(figures).toHaveLength(3);
		expect(container.querySelector("[data-flipbook-no-flip]")).toContainElement(
			figures[0],
		);
		figures.forEach((figure, index) => {
			const image = images[index];
			expect(
				within(figure).getByRole("img", { name: image.alt }),
			).toBeInTheDocument();
		});
		expect(within(figures[0]).getByText(/כיתוב 17/)).toBeInTheDocument();
		expect(within(figures[2]).getByText(/כיתוב 19/)).toBeInTheDocument();
		expect(within(figures[0]).getByText(/קרדיט ראשון/)).toBeInTheDocument();
		expect(within(figures[1]).getByText("שני").tagName).toBe("STRONG");
		expect(within(figures[1]).getByText(/קרדיט שני/)).toBeInTheDocument();
	});

	it("marks multi-image interaction as no-flip and scrolls one slide in each RTL direction", () => {
		const images = [illustration(17), illustration(18), illustration(19)];
		const { container, scroller } = renderGallery(images);
		expect(scroller).not.toBeNull();
		const noFlip = container.querySelector("[data-flipbook-no-flip]");
		expect(noFlip).not.toBeNull();
		expect(noFlip?.contains(scroller)).toBe(true);

		layout(scroller as HTMLElement, images.length);
		(scroller as HTMLElement).scrollBy = jest.fn();
		fireEvent.scroll(scroller as HTMLElement);

		const previous = screen.getByRole("button", { name: "איור קודם" });
		const next = screen.getByRole("button", { name: "איור הבא" });
		expect(previous).toBeDisabled();
		expect(next).toBeEnabled();
		expect(screen.getByTestId("carousel-position")).toHaveTextContent("1 / 3");

		fireEvent.click(next);
		expect((scroller as HTMLElement).scrollBy).toHaveBeenCalledWith(
			expect.objectContaining({ left: -SLIDE_WIDTH }),
		);

		layout(scroller as HTMLElement, images.length, -SLIDE_WIDTH);
		fireEvent.scroll(scroller as HTMLElement);
		expect(previous).toBeEnabled();
		expect(screen.getByTestId("carousel-position")).toHaveTextContent("2 / 3");
		fireEvent.click(previous);
		expect((scroller as HTMLElement).scrollBy).toHaveBeenLastCalledWith(
			expect.objectContaining({ left: SLIDE_WIDTH }),
		);

		const documentKeyDown = jest.fn();
		document.addEventListener("keydown", documentKeyDown);
		fireEvent.keyDown(next, { key: " " });
		expect(documentKeyDown).not.toHaveBeenCalled();

		for (const key of ["ArrowLeft", "ArrowRight"]) {
			documentKeyDown.mockClear();
			expect(fireEvent.keyDown(scroller as HTMLElement, { key })).toBe(true);
			expect(documentKeyDown).not.toHaveBeenCalled();
		}

		documentKeyDown.mockClear();
		fireEvent.keyDown(scroller as HTMLElement, {
			key: "ArrowLeft",
			ctrlKey: true,
		});
		expect(documentKeyDown).toHaveBeenCalledTimes(1);

		documentKeyDown.mockClear();
		fireEvent.keyDown(next, { key: "s", ctrlKey: true });
		expect(documentKeyDown).toHaveBeenCalledTimes(1);
		for (const modifier of [
			{ ctrlKey: true },
			{ metaKey: true },
			{ altKey: true },
			{ shiftKey: true },
		]) {
			documentKeyDown.mockClear();
			fireEvent.keyDown(next, { key: " ", ...modifier });
			expect(documentKeyDown).toHaveBeenCalledTimes(1);
		}
		document.removeEventListener("keydown", documentKeyDown);
	});
});
