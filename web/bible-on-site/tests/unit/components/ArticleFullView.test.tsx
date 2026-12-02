/**
 * @jest-environment jsdom
 */

jest.mock("next/image", () => ({
	__esModule: true,
	default: (props: Record<string, unknown>) => (
		<span data-testid="mock-image" data-alt={props.alt as string} />
	),
}));

jest.mock("next/link", () => ({
	__esModule: true,
	default: ({
		children,
		...rest
	}: {
		children: React.ReactNode;
		href: string;
		className?: string;
	}) => <a {...rest}>{children}</a>,
}));

jest.mock("@/lib/authors/url-utils", () => ({
	authorNameToSlug: (name: string) => encodeURIComponent(name),
}));

import { fireEvent, render, screen, within } from "@testing-library/react";
import { ArticleFullView } from "../../../src/app/929/[number]/components/ArticleFullView";
import type { Article } from "../../../src/lib/articles";

const baseArticle: Article = {
	id: 1,
	perekId: 1,
	authorId: 10,
	name: "מאמר לדוגמא",
	abstract: "<p>תקציר</p>",
	content: "<div>תוכן המאמר</div>",
	priority: 1,
	authorName: "הרב לדוגמא",
	authorImageUrl: "https://example.com/img/1.jpg",
};

describe("ArticleFullView", () => {
	it("renders article title and author name", () => {
		render(<ArticleFullView article={baseArticle} onBack={jest.fn()} />);

		expect(screen.getByText("מאמר לדוגמא")).toBeTruthy();
		expect(screen.getByText("הרב לדוגמא")).toBeTruthy();
	});

	it("demotes embedded content headings so the page keeps a single h1 (#2393)", () => {
		const { container } = render(
			<ArticleFullView
				article={{ ...baseArticle, content: "<h1>כותרת</h1><p>תוכן</p>" }}
				onBack={jest.fn()}
			/>,
		);
		expect(container.querySelector("h1")).toBeNull();
		expect(
			screen.getByRole("heading", { level: 2, name: "כותרת" }),
		).toBeTruthy();
	});

	it("renders article content via dangerouslySetInnerHTML", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} />,
		);

		expect(container.innerHTML).toContain("תוכן המאמר");
	});

	it("preserves a saved Tanahpedia link in the in-chapter article", () => {
		const href = "https://xn--febl3a.co.il/pedia/%D7%93%D7%AA%D7%9F";
		render(
			<ArticleFullView
				article={{
					...baseArticle,
					content:
						'<p>המאמר מזכיר את <a href="https://xn--febl3a.co.il/pedia/%D7%93%D7%AA%D7%9F">דתן</a>.</p>',
				}}
				onBack={jest.fn()}
			/>,
		);

		expect(screen.getByRole("link", { name: "דתן" })).toHaveAttribute(
			"href",
			href,
		);
	});

	it("does not render content section when article.content is null", () => {
		const noContent: Article = { ...baseArticle, content: null };
		const { container } = render(
			<ArticleFullView article={noContent} onBack={jest.fn()} />,
		);

		// No articleBody div should be present
		expect(container.querySelector("[class*='articleBody']")).toBeNull();
	});

	it("calls onBack when the return command is clicked", () => {
		const onBack = jest.fn();
		render(<ArticleFullView article={baseArticle} onBack={onBack} />);

		fireEvent.click(screen.getByRole("button", { name: "חזרה למאמרים" }));

		expect(onBack).toHaveBeenCalledTimes(1);
	});

	it("renders author link pointing to /929/authors/{slug}", () => {
		render(<ArticleFullView article={baseArticle} onBack={jest.fn()} />);

		const authorLink = screen
			.getAllByRole("link")
			.find((el) => el.getAttribute("href")?.includes("/929/authors/"));
		expect(authorLink).toBeTruthy();
		expect(authorLink?.getAttribute("href")).toContain("/929/authors/");
	});

	it("groups all article commands in one labelled top row (#2786)", () => {
		const { container } = render(
			<ArticleFullView
				article={baseArticle}
				onBack={jest.fn()}
				fullPage
				onToggleFullscreen={jest.fn()}
			/>,
		);

		const group = screen.getByRole("group", { name: "פעולות מאמר" });
		// The row leads the article — it sits ahead of the metadata header.
		const header = container.querySelector("header");
		expect(header).not.toBeNull();
		expect(
			// biome-ignore lint/style/noNonNullAssertion: header asserted above
			group.compareDocumentPosition(header!) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();

		// All three commands share the same base control class.
		const back = within(group).getByRole("button", {
			name: "חזרה למאמרים",
		});
		const share = within(group).getByRole("button", { name: "שתף" });
		const fullscreen = within(group).getByRole("button", {
			name: "מסך מלא",
		});
		for (const command of [back, share, fullscreen]) {
			expect(command.className).toContain("action");
		}

		// The old bottom-only back row is gone.
		expect(screen.queryByText("חזרה למאמרים →")).toBeNull();
		expect(container.querySelector("[class*='backToPerek']")).toBeNull();
	});

	it("renders share as a command button, not the legacy emoji link", () => {
		render(<ArticleFullView article={baseArticle} onBack={jest.fn()} />);

		const share = screen.getByRole("button", { name: "שתף" });
		expect(share.tagName).toBe("BUTTON");
		expect(share.textContent).not.toContain("🔗");
	});

	it("renders a styled fullscreen command, not bare text (#2786)", () => {
		render(
			<ArticleFullView
				article={baseArticle}
				onBack={jest.fn()}
				onToggleFullscreen={jest.fn()}
			/>,
		);

		const toggle = screen.getByRole("button", { name: "מסך מלא" });
		// The command carries the shared control class — the old code pointed
		// at a CSS-module key that did not exist and rendered unstyled text.
		expect(toggle.className).toContain("action");
		expect(toggle.querySelector("svg")).not.toBeNull();
	});

	it("labels the fullscreen command מסך מלא / יציאה ממסך מלא without toggle semantics", () => {
		const onToggleFullscreen = jest.fn();
		const { rerender } = render(
			<ArticleFullView
				article={baseArticle}
				onBack={jest.fn()}
				fullscreen={false}
				onToggleFullscreen={onToggleFullscreen}
			/>,
		);

		const enter = screen.getByRole("button", { name: "מסך מלא" });
		expect(enter.getAttribute("aria-pressed")).toBeNull();
		fireEvent.click(enter);
		expect(onToggleFullscreen).toHaveBeenCalledTimes(1);

		rerender(
			<ArticleFullView
				article={baseArticle}
				onBack={jest.fn()}
				fullscreen
				onToggleFullscreen={onToggleFullscreen}
			/>,
		);
		expect(screen.getByRole("button", { name: "יציאה ממסך מלא" })).toBeTruthy();
	});

	it("omits the fullscreen command when no toggle is provided", () => {
		render(<ArticleFullView article={baseArticle} onBack={jest.fn()} />);

		expect(screen.queryByRole("button", { name: "מסך מלא" })).toBeNull();
		expect(screen.getByRole("button", { name: "חזרה למאמרים" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "שתף" })).toBeTruthy();
	});

	it("applies fullPage class when fullPage prop is true", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} fullPage />,
		);

		// The root div should have the combined class
		const root = container.firstElementChild;
		expect(root?.className).toBeTruthy();
	});

	it("drops the standalone card frame in book mode — no doubled container (#2994)", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} fullPage />,
		);
		const root = container.firstElementChild;
		expect(root?.className).toContain("articleFullViewInBook");
		// .expandedArticle carries the route's margin band, border, radius
		// and shadow — it must not wrap the embedded/fullscreen surface.
		expect(root?.className).not.toContain("expandedArticle");
	});

	it("keeps the standalone card frame on the article route", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} />,
		);
		expect(container.firstElementChild?.className).toContain("expandedArticle");
	});

	it("compacts header metadata in book mode to enlarge the body (#2406)", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} fullPage />,
		);

		const header = container.querySelector("header");
		expect(header?.className).toContain("articleHeaderInBook");

		const authorLink = screen.getByRole("link", { name: "הרב לדוגמא" });
		expect(authorLink.className).toContain("authorLinkInBook");
		expect(
			authorLink.querySelector("[class*='authorImageInBook']"),
		).not.toBeNull();

		expect(
			screen.getByRole("heading", { name: "מאמר לדוגמא" }).className,
		).toContain("articleTitleInBook");

		// The body keeps its inner-scroll wrapper in book mode.
		expect(
			container.querySelector("[class*='articleBodyWrapper']"),
		).not.toBeNull();
	});

	it("renders the article's own dedication lines under the header (#2731)", () => {
		render(
			<ArticleFullView
				article={baseArticle}
				dedicationLines={['לע"נ ראובן']}
				onBack={jest.fn()}
				fullPage
			/>,
		);
		expect(screen.getByText('לע"נ ראובן')).toBeTruthy();
	});

	it("renders nothing extra when no dedication lines apply", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} />,
		);
		expect(container.querySelector("[class*='headerLine']")).toBeNull();
	});

	it("keeps the standalone article layout unmodified", () => {
		const { container } = render(
			<ArticleFullView article={baseArticle} onBack={jest.fn()} />,
		);

		const header = container.querySelector("header");
		expect(header?.className).not.toContain("InBook");
		const authorLink = screen.getByRole("link", { name: "הרב לדוגמא" });
		expect(authorLink.className).not.toContain("InBook");
		expect(container.querySelector("[class*='InBook']")).toBeNull();
	});
});
