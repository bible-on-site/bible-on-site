import { cleanup, render, screen } from "@testing-library/react";
import type { PerekObj } from "@/data/perek-dto";
import { PerekSeferComposite } from "@/app/929/[number]/components/PerekSeferComposite";

jest.mock("@/app/929/[number]/components/SeferComposite", () => ({
	__esModule: true,
	default: ({ qaEnabled }: { qaEnabled?: boolean }) => (
		<div data-testid="sefer-composite" data-qa-enabled={String(qaEnabled)} />
	),
}));

jest.mock("@/app/929/[number]/components/QaWidget", () => ({
	QaWidget: () => <div data-testid="qa-widget" />,
}));

describe("PerekSeferComposite", () => {
	const originalQaServiceUrl = process.env.QA_SERVICE_URL;
	const props = {
		perekObj: { perekId: 1 } as PerekObj,
		articles: [],
		furtherArticles: [],
		perushim: [],
		perekIds: [1, 2],
		entityRefs: [],
		images: [],
		perekPasukUnits: [],
		perekMetric: null,
	};

	afterEach(() => {
		cleanup();
		if (originalQaServiceUrl == null) delete process.env.QA_SERVICE_URL;
		else process.env.QA_SERVICE_URL = originalQaServiceUrl;
	});

	it("mounts the QA widget when the service URL is configured", () => {
		process.env.QA_SERVICE_URL = "http://127.0.0.1:3004";
		render(<PerekSeferComposite {...props} />);
		expect(screen.getByTestId("qa-widget")).toBeTruthy();
		expect(screen.getByTestId("sefer-composite").dataset.qaEnabled).toBe("true");
	});

	it.each([undefined, "", "   "])(
		"omits the QA widget without a configured service URL (%o)",
		(value) => {
			if (value == null) delete process.env.QA_SERVICE_URL;
			else process.env.QA_SERVICE_URL = value;
			render(<PerekSeferComposite {...props} />);
			expect(screen.getByTestId("sefer-composite").dataset.qaEnabled).toBe(
				"false",
			);
			expect(screen.queryByTestId("qa-widget")).toBeNull();
		},
	);
});
