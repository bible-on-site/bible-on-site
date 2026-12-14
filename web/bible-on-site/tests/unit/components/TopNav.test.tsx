/**
 * @jest-environment jsdom
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Image from "next/image";
import sharp from "sharp";

let mockPathname = "/";
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
	usePathname: () => mockPathname,
	useRouter: () => ({ push: mockPush }),
}));

// next/jest injects development's unoptimized setting; exercise the real
// Next Image renderer with production optimization enabled instead.
jest.mock("next/dist/client/use-image-config", () => {
	const { imageConfigDefault, prepareImageConfig } = jest.requireActual<
		typeof import("next/dist/shared/lib/image-config")
	>("next/dist/shared/lib/image-config");
	return {
		useImageConfig: () =>
			prepareImageConfig(undefined, {
				...imageConfigDefault,
				unoptimized: false,
			}),
	};
});

import { TopNav } from "@/app/components/TopNav";

const searchLink = () => screen.queryByRole("link", { name: "חיפוש" });

const flushAnimationFrame = () =>
	act(
		() =>
			new Promise<void>((resolve) => {
				window.requestAnimationFrame(() => resolve());
			}),
	);

describe("TopNav", () => {
	beforeEach(() => {
		mockPathname = "/";
		mockPush.mockClear();
		Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
	});

	it("links the logo home and exposes an icon-only labelled search button", () => {
		render(<TopNav />);

		const nav = screen.getByRole("navigation", { name: "ניווט עליון" });
		expect(nav).toHaveClass("top-nav");

		const logo = screen.getByRole("img", { name: 'תנ"ך על הפרק' });
		expect(logo.closest("a")).toHaveAttribute("href", "/");
		expect(logo.closest("a")).toHaveClass("top-nav-logo");

		// Icon-only: the accessible name comes from aria-label, and the
		// button renders no visible text (#2154).
		const search = screen.getByRole("link", { name: "חיפוש" });
		expect(search).toHaveAttribute("href", "/search");
		expect(search).toHaveAttribute("aria-label", "חיפוש");
		expect(search).toHaveClass("top-nav-search");
		expect(search).not.toHaveTextContent(/\S/);
	});

	it("resets scrolling immediately when the logo is activated at home", () => {
		const scrollTo = jest
			.spyOn(window, "scrollTo")
			.mockImplementation(() => {});
		render(<TopNav />);
		fireEvent.click(screen.getByRole("img", { name: 'תנ"ך על הפרק' }));
		expect(scrollTo).toHaveBeenLastCalledWith({
			top: 0,
			behavior: "instant",
		});
		scrollTo.mockRestore();
	});

	it.each([
		["query", "/?q=1"],
		["fragment", "/#privacyPolicy"],
	])("clears a same-home %s when resetting to the top", (_label, homeUrl) => {
		const scrollTo = jest
			.spyOn(window, "scrollTo")
			.mockImplementation(() => {});
		window.history.pushState(null, "", homeUrl);
		try {
			render(<TopNav />);
			fireEvent.click(screen.getByRole("img", { name: 'תנ"ך על הפרק' }));
			expect(scrollTo).toHaveBeenLastCalledWith({
				top: 0,
				behavior: "instant",
			});
			expect(mockPush).toHaveBeenCalledWith("/", { scroll: false });
		} finally {
			window.history.pushState(null, "", "/");
			scrollTo.mockRestore();
		}
	});

	it("freezes source scrolling and resets home only after the route commits", () => {
		mockPathname = "/donation";
		Object.defineProperty(window, "scrollY", {
			value: 400,
			configurable: true,
		});
		const scrollTo = jest
			.spyOn(window, "scrollTo")
			.mockImplementation(() => {});
		const { rerender } = render(<TopNav />);
		fireEvent.click(screen.getByRole("img", { name: 'תנ"ך על הפרק' }));
		expect(scrollTo).toHaveBeenNthCalledWith(1, {
			top: 400,
			behavior: "instant",
		});
		expect(scrollTo).not.toHaveBeenCalledWith({
			top: 0,
			behavior: "instant",
		});
		expect(mockPush).toHaveBeenCalledWith("/", { scroll: false });
		mockPathname = "/";
		rerender(<TopNav />);
		expect(scrollTo).toHaveBeenLastCalledWith({
			top: 0,
			behavior: "instant",
		});
		scrollTo.mockRestore();
		Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
	});

	it("leaves modified logo clicks to the browser without touching scroll", () => {
		const scrollTo = jest
			.spyOn(window, "scrollTo")
			.mockImplementation(() => {});
		render(<TopNav />);
		fireEvent.click(screen.getByRole("img", { name: 'תנ"ך על הפרק' }), {
			ctrlKey: true,
		});
		expect(scrollTo).not.toHaveBeenCalled();
		scrollTo.mockRestore();
	});

	it("serves the responsive vector wordmark directly while other images remain optimized", async () => {
		const vector = await sharp(
			resolve(
				__dirname,
				"../../../../shared/branding/logos/header-logo-reversed.svg",
			),
		).metadata();
		render(
			<>
				<TopNav />
				<Image
					src="/images/logos/logo192.webp"
					alt="Optimizer control"
					width={72}
					height={72}
				/>
			</>,
		);
		const logo = screen.getByRole("img", { name: 'תנ"ך על הפרק' });
		expect(logo).toHaveAttribute(
			"src",
			"/images/logos/header-logo-reversed.svg",
		);
		expect(logo).not.toHaveAttribute("srcset");
		expect(logo).toHaveAttribute("loading", "eager");
		expect(logo).toHaveAttribute("width", String(vector.width));
		expect(logo).toHaveAttribute("height", String(vector.height));
		expect(logo.closest("a")).toHaveAttribute("href", "/");
		expect(vector.format).toBe("svg");
		const svg = readFileSync(
			resolve(
				__dirname,
				"../../../../shared/branding/logos/header-logo-reversed.svg",
			),
			"utf8",
		);
		expect(svg).not.toContain("#F4F9FF");
		expect(svg).toContain('fill="#FFFFFF"');
		expect(svg).toContain('fill="#C6DFFF"');
		expect(svg).toContain('fill="#65A5FF"');
		const control = screen.getByRole("img", { name: "Optimizer control" });
		expect(control.getAttribute("src")).toContain("/_next/image?");
		expect(control).toHaveAttribute("srcset");
	});

	it("marks an overlay header as readable once page content scrolls underneath", async () => {
		const overlay = document.createElement("main");
		overlay.dataset.pageHeader = "overlay";
		const hero = document.createElement("section");
		overlay.append(hero);
		document.body.prepend(overlay);
		let heroBottom = 500;
		hero.getBoundingClientRect = () =>
			({
				bottom: heroBottom,
				top: 0,
				left: 0,
				right: 0,
				width: 0,
				height: heroBottom,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			}) as DOMRect;
		render(<TopNav />);
		const nav = screen.getByRole("navigation", { name: "ניווט עליון" });
		expect(nav.dataset.overContent).toBe("false");
		heroBottom = 0;
		fireEvent.scroll(window);
		await flushAnimationFrame();
		expect(nav.dataset.overContent).toBe("true");
		overlay.remove();
	});

	it("shares one overlay layout measurement across a scroll burst", async () => {
		const overlay = document.createElement("main");
		overlay.dataset.pageHeader = "overlay";
		const hero = document.createElement("section");
		overlay.append(hero);
		document.body.prepend(overlay);
		let measurements = 0;
		hero.getBoundingClientRect = () => {
			measurements++;
			return {
				bottom: 500,
				top: 0,
				left: 0,
				right: 0,
				width: 0,
				height: 500,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			} as DOMRect;
		};
		render(<TopNav />);
		expect(measurements).toBe(1);

		fireEvent.scroll(window);
		fireEvent.scroll(window);
		fireEvent.scroll(window);
		await flushAnimationFrame();

		expect(measurements).toBe(2);
		overlay.remove();
	});

	it("uses the scroll fallback when no overlay hero is present", async () => {
		render(<TopNav />);
		const nav = screen.getByRole("navigation", { name: "ניווט עליון" });
		expect(nav.dataset.overContent).toBe("false");
		Object.defineProperty(window, "scrollY", {
			value: 100,
			configurable: true,
		});
		fireEvent.scroll(window);
		await flushAnimationFrame();
		expect(nav.dataset.overContent).toBe("true");
		Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
	});

	it("renders exactly the logo and search entries, in that order", () => {
		render(<TopNav />);

		const links = screen.getAllByRole("link");
		expect(links).toHaveLength(2);
		expect(links[0]).toHaveAttribute("href", "/");
		expect(links[1]).toHaveAttribute("href", "/search");
	});

	it("shows the search button outside reader sections", () => {
		// The מסורה/פרשה landing roots hold no settings button — the
		// collision only exists inside their unit routes.
		for (const pathname of [
			"/",
			"/search",
			"/tos",
			"/מסורה",
			"/masora",
			"/פרשה",
			"/parasha",
		]) {
			mockPathname = pathname;
			const { unmount } = render(<TopNav />);
			expect(searchLink()).toBeInTheDocument();
			unmount();
		}
	});

	it.each([
		// על הפרק — the whole /929 tree (#2274)
		"/929",
		"/929/11",
		"/929/11/2",
		"/929/authors",
		"/929/rabbis",
		// Masora/Parasha unit readers share the settings corner —
		// public Hebrew paths and internal ASCII route dirs alike.
		"/מסורה/1",
		"/masora/1",
		"/%D7%9E%D7%A1%D7%95%D7%A8%D7%94/1",
		"/פרשה/לך-לך",
		"/parasha/לך-לך",
		"/%D7%A4%D7%A8%D7%A9%D7%94/%D7%9C%D7%9A-%D7%9C%D7%9A",
	])("omits the search button entirely on reader pages (%s)", (pathname) => {
		mockPathname = pathname;
		render(<TopNav />);

		// #2274: no link, no invisible .top-nav-search hit area and no
		// keyboard-focusable remnant — nothing is rendered at all.
		expect(searchLink()).not.toBeInTheDocument();
		expect(document.querySelector(".top-nav-search")).toBeNull();
		expect(screen.getAllByRole("link")).toHaveLength(1);
	});
});
