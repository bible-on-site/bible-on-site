import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
	getWebsiteRevalidationQueue,
	runWebsiteRevalidationQueue,
	WEBSITE_REVALIDATION_QUEUE_KEY,
} from "~/server/website-revalidation-queue";

const KIND_LABELS: Record<string, string> = {
	article: "מאמרים",
	author: "כותבים",
	dedication: "הקדשות",
	moed: "מועדים",
	"pedia-entry": "ערכי תנכפדיה",
	"pedia-entries": "קבוצות ערכי תנכפדיה",
	"pedia-entity": "ישויות תנכפדיה",
	manual: "עדכונים נוספים",
};

function isInactiveQueue(
	view: Awaited<ReturnType<typeof getWebsiteRevalidationQueue>> | undefined,
): boolean {
	return (
		view?.queue?.enabled === false &&
		view.queue.pending === 0 &&
		(view.queue.warming ?? 0) === 0 &&
		!view.queue.running &&
		!view.queue.lastFailure &&
		!view.deliveryFailed
	);
}

export function WebsiteRevalidationQueue() {
	const client = useQueryClient();
	const [open, setOpen] = useState(false);
	const container = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLButtonElement>(null);
	const panelId = useId();
	const titleId = useId();
	const status = useQuery({
		queryKey: WEBSITE_REVALIDATION_QUEUE_KEY,
		queryFn: () => getWebsiteRevalidationQueue(),
		staleTime: 0,
		retry: false,
		refetchInterval: (query) => {
			const view = query.state.data;
			if (view?.unavailable === "unconfigured") return false;
			// An older website in immediate mode has no background work to track.
			if (view?.queue?.warming === undefined && isInactiveQueue(view))
				return false;
			if (view?.queue?.running) return 3000;
			return open ? 10_000 : 30_000;
		},
	});
	const run = useMutation({
		mutationFn: () => runWebsiteRevalidationQueue(),
		retry: false,
		onSuccess: (view) =>
			client.setQueryData(WEBSITE_REVALIDATION_QUEUE_KEY, view),
		onSettled: () =>
			client.invalidateQueries({ queryKey: WEBSITE_REVALIDATION_QUEUE_KEY }),
	});
	const queue = status.data?.queue;
	const pending = queue?.pending ?? 0;
	const warming = queue?.warming ?? 0;
	const running = run.isPending || queue?.running;
	const unavailable = status.data?.unavailable || status.isError;
	const deliveryFailed = status.data?.deliveryFailed;
	const failed =
		unavailable || deliveryFailed || queue?.lastFailure || run.isError;
	const hidden = !running && !failed && isInactiveQueue(status.data);
	const canRun =
		!running &&
		!unavailable &&
		!!queue &&
		(pending > 0 || warming > 0 || queue.lastFailure || deliveryFailed);
	const remainingPages =
		warming === 1 ? "נותר עמוד אחד לרענון" : `נותרו ${warming} עמודים לרענון`;
	const buttonDetails = pending
		? `${pending} שינויים ממתינים`
		: warming > 0
			? remainingPages
			: null;
	let statusMessage = "";
	if (running) statusMessage = "רענון העמודים מתבצע כעת";
	else if (pending > 0)
		statusMessage = `שינויים שממתינים לעדכון האתר (${pending})`;
	else if (queue && warming === 0) statusMessage = "התור ריק";
	else if (status.isLoading) statusMessage = "טוען את מצב התור…";
	const close = useCallback(() => {
		setOpen(false);
		opener.current?.focus();
	}, []);
	useEffect(() => {
		if (hidden) {
			if (open) setOpen(false);
			return;
		}
		const element = container.current;
		if (!open || !element) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			close();
		};
		element.addEventListener("keydown", onKeyDown);
		return () => element.removeEventListener("keydown", onKeyDown);
	}, [close, hidden, open]);

	if (hidden) return null;
	return (
		<div ref={container} className="fixed end-4 bottom-4 z-40">
			<button
				type="button"
				ref={opener}
				aria-expanded={open}
				aria-controls={panelId}
				aria-label={
					buttonDetails
						? `תור עדכוני האתר, ${buttonDetails}`
						: "תור עדכוני האתר"
				}
				className="flex h-10 items-center gap-2 rounded-full border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-800 shadow-md hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-blue-600"
				onClick={() => {
					setOpen(!open);
					if (!open) void status.refetch();
				}}
			>
				{failed ? (
					<TriangleAlert
						size={16}
						aria-hidden="true"
						className="text-amber-700"
					/>
				) : (
					<Layers size={16} aria-hidden="true" />
				)}
				<span className="max-[360px]:sr-only">עדכוני האתר</span>
				{(pending > 0 || warming > 0) && (
					<span className="min-w-5 rounded-full bg-blue-100 px-1.5 text-center text-xs leading-5 text-blue-800">
						{pending || warming}
					</span>
				)}
			</button>
			<section
				id={panelId}
				aria-labelledby={titleId}
				hidden={!open}
				className="absolute end-0 bottom-full mb-2 max-h-[calc(100dvh-4rem)] w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-auto rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-800 shadow-lg"
			>
				<div className="flex items-center justify-between gap-3">
					<h2 id={titleId} className="text-base font-semibold">
						תור עדכוני האתר
					</h2>
					<button
						type="button"
						aria-label="סגירת תור עדכוני האתר"
						className="rounded-md p-1 text-gray-500 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-600"
						onClick={close}
					>
						<X size={18} aria-hidden="true" />
					</button>
				</div>
				<div role="status" className="space-y-1 text-gray-600">
					{statusMessage && <p>{statusMessage}</p>}
					{warming > 0 && <p>{remainingPages}</p>}
				</div>
				{queue?.enabled === false && (
					<p className="text-gray-600">שינויים חדשים נשלחים לרענון מיידי.</p>
				)}
				{queue && pending > 0 && (
					<dl className="space-y-1 rounded-md bg-gray-50 px-3 py-2">
						{Object.entries(queue.kinds).map(([kind, count]) => (
							<div key={kind} className="flex justify-between gap-3">
								<dt>{KIND_LABELS[kind] ?? kind}</dt>
								<dd className="tabular-nums">{count}</dd>
							</div>
						))}
					</dl>
				)}
				{failed && (
					<div
						role="alert"
						className="space-y-1 rounded-md bg-amber-50 p-2 text-amber-900"
					>
						{unavailable && (
							<p>
								{unavailable === "unconfigured"
									? "החיבור לתור עדכוני האתר אינו מוגדר בשרת."
									: "לא ניתן לטעון את מצב התור כעת."}
							</p>
						)}
						{deliveryFailed && <p>חלק מהשינויים עדיין ממתינים למסירה לאתר.</p>}
						{queue?.lastFailure && (
							<p>הרענון האחרון נכשל. השינויים עדיין בתור.</p>
						)}
						{run.isError && <p>לא התקבל אישור להפעלת הרענון.</p>}
					</div>
				)}
				{unavailable ? (
					<button
						type="button"
						disabled={status.isFetching}
						onClick={() => void status.refetch()}
						className="rounded-lg border border-gray-300 px-3 py-2 font-medium hover:bg-gray-50 disabled:opacity-50"
					>
						בדיקה חוזרת של התור
					</button>
				) : (
					<button
						type="button"
						disabled={!canRun}
						onClick={() => run.mutate()}
						className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
					>
						<RefreshCw size={15} aria-hidden="true" />
						{running ? "מרענן את העמודים…" : "רענן את העמודים עכשיו"}
					</button>
				)}
			</section>
		</div>
	);
}
