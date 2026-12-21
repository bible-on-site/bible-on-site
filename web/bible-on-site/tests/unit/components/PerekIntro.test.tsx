import { render, screen } from "@testing-library/react";
import { PerekIntro } from "../../../src/app/929/[number]/components/PerekIntro";
import { sampleImage } from "./perek-image-fixture";

it("offers responsive AVIF with a crawlable WebP image and visible context", () => {
	const { container } = render(
		<PerekIntro images={[sampleImage]} priorityImageId={sampleImage.id} />,
	);

	expect(screen.queryByRole("heading")).toBeNull();
	const source = container.querySelector('picture source[type="image/avif"]');
	expect(source).toHaveAttribute(
		"srcset",
		expect.stringContaining("sample-640.avif 640w"),
	);
	expect(source).toHaveAttribute(
		"srcset",
		expect.stringContaining("sample-1600.avif 1600w"),
	);
	const image = screen.getByRole("img", { name: sampleImage.alt });
	expect(image).toHaveAttribute("src", expect.stringContaining("sample.webp"));
	expect(screen.getByText(sampleImage.caption)).toBeInTheDocument();
});

it("adds no extra introduction to other perakim", () => {
	const { container } = render(
		<PerekIntro images={[]} priorityImageId={null} />,
	);
	expect(container).toBeEmptyDOMElement();
});

it("renders multiple images with optional formats and credit", () => {
	const second = {
		...sampleImage,
		id: 18,
		alt: "איור שני",
		avifSrcSet: "",
		credit: "מאייר",
	};
	const { container } = render(
		<PerekIntro
			images={[sampleImage, second]}
			priorityImageId={sampleImage.id}
		/>,
	);
	expect(screen.getAllByRole("img")).toHaveLength(2);
	expect(container.querySelectorAll("picture source")).toHaveLength(1);
	expect(screen.getByRole("img", { name: sampleImage.alt })).toHaveAttribute(
		"loading",
		"eager",
	);
	expect(screen.getByRole("img", { name: sampleImage.alt })).toHaveAttribute(
		"fetchpriority",
		"high",
	);
	expect(screen.getByRole("img", { name: "איור שני" })).toHaveAttribute(
		"loading",
		"lazy",
	);
	expect(screen.getByText(/מאייר/)).toBeInTheDocument();
});

it("keeps the first introduction image eager when priority is omitted", () => {
	const second = { ...sampleImage, id: 18, alt: "איור שני" };
	render(<PerekIntro images={[sampleImage, second]} />);

	expect(screen.getByRole("img", { name: sampleImage.alt })).toHaveAttribute(
		"loading",
		"eager",
	);
	expect(screen.getByRole("img", { name: second.alt })).toHaveAttribute(
		"loading",
		"lazy",
	);
});

it("renders caption emphasis while keeping HTML and other markup escaped", () => {
	const captionMarkdown =
		"**מילה -** הסבר **מילה שנייה -** <script>alert(1)</script>";
	const { container } = render(
		<PerekIntro
			images={[{ ...sampleImage, captionMarkdown }]}
			priorityImageId={sampleImage.id}
		/>,
	);
	expect(
		[...container.querySelectorAll("figcaption strong")].map(
			(e) => e.textContent,
		),
	).toEqual(["מילה -", "מילה שנייה -"]);
	expect(container.querySelector("figcaption script")).toBeNull();
	expect(container.querySelector("figcaption")?.textContent).toBe(
		"מילה - הסבר מילה שנייה - <script>alert(1)</script>",
	);
});
