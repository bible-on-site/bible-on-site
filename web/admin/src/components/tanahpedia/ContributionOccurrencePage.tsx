export function ContributionOccurrencePage({
	count,
	page,
	pageSize,
	selectPage,
}: {
	count: number;
	page: number;
	pageSize: number;
	selectPage: (page: number) => void;
}) {
	const pages = Math.ceil(count / pageSize);
	if (pages <= 1) return null;
	return (
		<nav aria-label="עמודי מופעים" className="contribution-form-actions">
			<button
				type="button"
				className="contribution-button"
				disabled={page === 0}
				onClick={() => selectPage(page - 1)}
			>
				הקודם
			</button>
			<span aria-live="polite">
				{page + 1} מתוך {pages}
			</span>
			<button
				type="button"
				className="contribution-button"
				disabled={page === pages - 1}
				onClick={() => selectPage(page + 1)}
			>
				הבא
			</button>
		</nav>
	);
}
