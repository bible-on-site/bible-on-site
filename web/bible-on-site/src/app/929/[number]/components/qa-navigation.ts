export const QA_WIDGET_TOGGLE_EVENT = "qa-widget-toggle";
export const QA_NAVIGATE_SEFER_EVENT = "qa-navigate-sefer";

export interface QaSeferNavigationDetail {
	type: "article" | "perush";
	perekId: number;
	articleId?: number;
	perushSlug?: string;
	pasuk?: number;
	noteIdx?: number;
}
