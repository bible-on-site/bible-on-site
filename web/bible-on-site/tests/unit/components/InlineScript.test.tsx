import { render } from "@testing-library/react";
import { InlineScript } from "@/app/components/InlineScript";

describe("InlineScript client rendering", () => {
	it("renders inert markup on the client without a script warning", () => {
		const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			const { container } = render(<InlineScript html="window.example=1" />);
			const script = container.querySelector("script");

			expect(script).toHaveAttribute("type", "text/plain");
			expect(script).toHaveTextContent("window.example=1");
			const errors = errorSpy.mock.calls.flat().join("\n");
			expect(errors).not.toContain(
				"Encountered a script tag while rendering React component",
			);
		} finally {
			errorSpy.mockRestore();
		}
	});
});
