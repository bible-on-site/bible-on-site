import { render } from "@testing-library/react";
import { InlineScript } from "@/app/components/InlineScript";

describe("InlineScript client rendering", () => {
	it("renders inert markup on the client", () => {
		const { container } = render(<InlineScript html="window.example=1" />);
		const script = container.querySelector("script");

		expect(script).toHaveAttribute("type", "text/plain");
		expect(script).toHaveTextContent("window.example=1");
	});
});
