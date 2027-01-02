/** @jest-environment node */
import { renderToString } from "react-dom/server";
import { InlineScript } from "@/app/components/InlineScript";

describe("InlineScript server rendering", () => {
	it("emits executable parser-inserted JavaScript", () => {
		const html = renderToString(<InlineScript html="window.example=1" />);

		expect(html).toContain('type="text/javascript"');
		expect(html).toContain("window.example=1");
	});
});
