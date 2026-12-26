/**
 * @jest-environment jsdom
 */
import { render } from "@testing-library/react";

jest.mock("@/app/929/[number]/components/sefer-composite.module.css", () => ({
	seferOverlay: "seferOverlay",
	visible: "visible",
	hidden: "hidden",
	narrowFallback: "narrowFallback",
}));

jest.mock("@/hooks/useIsWideEnough", () => ({
	TABLET_MIN_WIDTH: 768,
	useIsWideEnough: () => false,
}));

const mockGet = jest.fn().mockReturnValue(null);
const mockReplace = jest.fn();
jest.mock("next/navigation", () => ({
	useSearchParams: () => ({
		get: mockGet,
		toString: () => "",
	}),
	useRouter: () => ({ replace: mockReplace }),
	usePathname: () => "/929/5",
}));

jest.mock("@/app/929/[number]/components/ReadModeToggler", () => ({
	__esModule: true,
	default: () => <div data-testid="read-mode-toggler" />,
}));

jest.mock("@/app/929/[number]/actions", () => ({
	getSeferPresentationData: jest.fn(() => new Promise(() => {})),
}));

jest.mock("@/app/929/[number]/components/LoadedSefer", () => ({
	__esModule: true,
	default: () => <div data-testid="sefer" />,
}));

import SeferComposite from "@/app/929/[number]/components/SeferComposite";

describe("SeferComposite", () => {
	beforeEach(() => {
		mockGet.mockReturnValue(null);
		window.innerWidth = 1024;
		delete document.documentElement.dataset.bookView;
	});

	const minimalPerek = {
		perekId: 5,
		perekHeb: "ה",
		header: "בראשית ה",
		helek: "תורה",
		sefer: "בראשית",
		source: "mechon-mamre" as const,
		pesukim: [],
	};

	it("returns null when viewport is not wide enough", () => {
		const { container } = render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		// isWideEnough is false → component returns null
		expect(container.firstChild).toBeNull();
	});

	it("keeps chapter text visible on phones even when a link requests book view", () => {
		window.innerWidth = 500;
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(document.documentElement).not.toHaveAttribute("data-book-view");
	});

	it("does not mount the desktop reader on phones for an initial book link", () => {
		window.innerWidth = 500;
		mockGet.mockImplementation((key: string) => (key === "book" ? "" : null));
		const { queryByTestId } = render(
			<SeferComposite perekObj={minimalPerek} articles={[]} perushim={[]} />,
		);
		expect(queryByTestId("sefer")).toBeNull();
	});
});
