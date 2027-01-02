import type { Metadata } from "next";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";

export const metadata: Metadata = pageMetadata({
	title: SITE_NAME,
	description:
		'לימוד תנ"ך יומי על הפרק - פרק ליום בסידרת 929, עם מפרשים, מאמרי רבנים והקראה, פרשת השבוע ותיקון קוראים להכנה לקריאה בתורה.',
	canonical: "/",
});

export { default } from "./[section]/page";
