import { createRouter, Link } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

function DefaultNotFound() {
	return (
		<main className="p-6">
			<div className="contribution-error" role="alert">
				<h1>הדף לא נמצא</h1>
				<p>הכתובת שנטענה אינה קיימת או שהתוכן שאליו היא מפנה אינו זמין.</p>
				<Link to="/">חזרה לניהול התנכפדיה</Link>
			</div>
		</main>
	);
}

export function getRouter() {
	const router = createRouter({
		routeTree,
		scrollRestoration: true,
		defaultPreload: "intent",
		defaultNotFoundComponent: DefaultNotFound,
	});

	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
