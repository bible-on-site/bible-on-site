import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type {
	BulletinRecipientDeliveryFilter,
	BulletinRecipientEngagementFilter,
	BulletinRecipientRow,
	EmailAudience,
} from "~/lib/bulletin-email";
import { getDailyBulletinEmailRecipients } from "~/server/bulletin-email";

const CONSENT_LABELS: Record<string, string> = {
	pending: "ממתין לאימות",
	confirmed: "מאושר",
	unsubscribed: "הוסר מהדיוור",
	bounced: "חזר מהשרת",
	complained: "סומן כתלונה",
};
const ROLLOUT_LABELS: Record<string, string> = {
	pending: "ממתין לקליטה",
	admitted: "נקלט",
	excluded: "הוחרג",
};
const DELIVERY_LABELS: Record<string, string> = {
	queued: "ממתין בתור",
	sending: "בשליחה",
	accepted: "התקבל ב-SES",
	delivered: "נמסר",
	failed: "נכשל",
	uncertain: "נדרשת בדיקה",
	suppressed: "נחסם",
	bounced: "חזר",
	complained: "תלונה",
};

function timestamp(value: string | null): string {
	if (!value) return "-";
	return new Date(value).toLocaleString("he-IL", {
		timeZone: "Asia/Jerusalem",
		dateStyle: "short",
		timeStyle: "short",
	});
}

function deliveryText(row: BulletinRecipientRow): string {
	if (!row.delivery) return "לא נשלח בעלון זה";
	const base = DELIVERY_LABELS[row.delivery.status] ?? row.delivery.status;
	return row.delivery.tracked === false ? `${base} · עלון ללא מדידה` : base;
}

function engagementText(
	row: BulletinRecipientRow,
	kind: "openedAt" | "clickedAt",
): string {
	if (!row.delivery) return "-";
	if (row.delivery.tracked === false) return "לא נמדד";
	if (row.delivery.status !== "delivered") return "-";
	return timestamp(row.delivery[kind]);
}

function rolloutText(row: BulletinRecipientRow): string {
	if (!row.rolloutStatus) {
		return row.audience === "real" ? "מנוי חדש / מחוץ לקבוצה" : "נמען ניסיון";
	}
	const status = ROLLOUT_LABELS[row.rolloutStatus] ?? row.rolloutStatus;
	const position = row.rolloutPosition ? ` #${row.rolloutPosition}` : "";
	const admission = row.rolloutAdmissionDate
		? ` · ${row.rolloutAdmissionDate}`
		: "";
	return `${status}${position}${admission}`;
}

export function BulletinEmailRecipients({ date }: { date: string }) {
	const [audience, setAudience] = useState<EmailAudience>("real");
	const [queryText, setQueryText] = useState("");
	const [search, setSearch] = useState("");
	const [delivery, setDelivery] =
		useState<BulletinRecipientDeliveryFilter>("all");
	const [engagement, setEngagement] =
		useState<BulletinRecipientEngagementFilter>("all");
	const [page, setPage] = useState(0);
	useEffect(() => {
		const handle = window.setTimeout(() => {
			setSearch(queryText.trim());
			setPage(0);
		}, 250);
		return () => window.clearTimeout(handle);
	}, [queryText]);
	const recipients = useQuery({
		queryKey: [
			"bulletin-email-recipients",
			date,
			audience,
			search,
			delivery,
			engagement,
			page,
		],
		queryFn: () =>
			getDailyBulletinEmailRecipients({
				data: {
					date,
					audience,
					q: search,
					delivery,
					engagement,
					page,
					pageSize: 25,
				},
			}),
		retry: false,
		placeholderData: (previous) => previous,
	});
	const data = recipients.data;
	const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
	return (
		<section
			aria-labelledby="recipient-table-title"
			className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4"
		>
			<div>
				<h3 id="recipient-table-title" className="font-semibold">
					רשימת הנמענים והמעקב בעלון הנבחר
				</h3>
				<p className="text-sm text-gray-600">
					המנויים והמנויים לניסיון מוצגים בנפרד. בעלון שנשלח מוצגת כתובת
					המוען שנשמרה במשלוח, כך ששינויים מאוחרים ברשימה אינם משכתבים את
					ההיסטוריה.
				</p>
			</div>
			<div className="flex flex-wrap items-end gap-3">
				<label className="flex flex-col gap-1 text-sm font-semibold">
					קהל
					<select
						className="rounded-lg border border-gray-300 px-3 py-2"
						value={audience}
						onChange={(event) => {
							setAudience(event.target.value as EmailAudience);
							setPage(0);
						}}
					>
						<option value="real">מנויים</option>
						<option value="test">נמעני ניסיון</option>
					</select>
				</label>
				<label className="flex min-w-52 flex-col gap-1 text-sm font-semibold">
					חיפוש כתובת
					<input
						type="search"
						className="rounded-lg border border-gray-300 px-3 py-2"
						value={queryText}
						onChange={(event) => setQueryText(event.target.value)}
						placeholder="name@example.com"
						dir="ltr"
					/>
				</label>
				<label className="flex flex-col gap-1 text-sm font-semibold">
					מסירה
					<select
						className="rounded-lg border border-gray-300 px-3 py-2"
						value={delivery}
						onChange={(event) => {
							setDelivery(
								event.target.value as BulletinRecipientDeliveryFilter,
							);
							setPage(0);
						}}
					>
						<option value="all">הכול</option>
						<option value="not-sent">לא נשלח</option>
						<option value="pending">ממתין / בתהליך</option>
						<option value="delivered">נמסר</option>
						<option value="failed">נכשל / חזר / תלונה</option>
						<option value="uncertain">נדרשת בדיקה</option>
						<option value="suppressed">נחסם</option>
					</select>
				</label>
				<label className="flex flex-col gap-1 text-sm font-semibold">
					מעקב
					<select
						className="rounded-lg border border-gray-300 px-3 py-2"
						value={engagement}
						onChange={(event) => {
							setEngagement(
								event.target.value as BulletinRecipientEngagementFilter,
							);
							setPage(0);
						}}
					>
						<option value="all">הכול</option>
						<option value="opened">פתיחה מדודה</option>
						<option value="clicked">קליק מדוד</option>
						<option value="no-activity">נמסר ללא פעילות מדודה</option>
						<option value="untracked">עלון ללא מדידה</option>
					</select>
				</label>
			</div>
			{recipients.isLoading && <p role="status">טוען רשימת נמענים...</p>}
			{recipients.error && (
				<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
					{recipients.error.message}
				</p>
			)}
			{data && (
				<>
					<div className="overflow-x-auto">
						<table className="w-full min-w-[760px] border-collapse bg-white text-sm">
							<thead>
								<tr className="text-gray-600">
									<th className="px-3 py-2 text-right font-semibold">כתובת</th>
									<th className="px-3 py-2 text-right font-semibold">מנוי</th>
									<th className="px-3 py-2 text-right font-semibold">קליטה</th>
									<th className="px-3 py-2 text-right font-semibold">מסירה</th>
									<th className="px-3 py-2 text-right font-semibold">
										פתיחה מדודה
									</th>
									<th className="px-3 py-2 text-right font-semibold">
										קליק מדוד
									</th>
								</tr>
							</thead>
							<tbody>
								{data.rows.map((row) => (
									<tr
										key={`${row.audience}:${row.subscriberId}`}
										className="border-t border-gray-200"
									>
										<td className="px-3 py-2" dir="ltr">
											<bdi>{row.delivery?.email ?? row.email}</bdi>
											{row.delivery && row.delivery.email !== row.email && (
												<div className="text-xs text-gray-500">
													נוכחית: {row.email}
												</div>
											)}
										</td>
										<td className="px-3 py-2">
											{CONSENT_LABELS[row.consentStatus] ?? row.consentStatus}
										</td>
										<td className="px-3 py-2">{rolloutText(row)}</td>
										<td className="px-3 py-2">
											{deliveryText(row)}
											{row.delivery?.deliveredAt && (
												<div className="text-xs text-gray-500">
													{timestamp(row.delivery.deliveredAt)}
												</div>
											)}
											{row.delivery?.lastError && (
												<div className="text-xs text-red-700">
													{row.delivery.lastError}
												</div>
											)}
										</td>
										<td className="px-3 py-2">
											{engagementText(row, "openedAt")}
										</td>
										<td className="px-3 py-2">
											{engagementText(row, "clickedAt")}
										</td>
									</tr>
								))}
								{data.rows.length === 0 && (
									<tr className="border-t border-gray-200">
										<td className="px-3 py-4 text-center text-gray-600" colSpan={6}>
											לא נמצאו נמענים מתאימים.
										</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
					<div className="flex flex-wrap items-center gap-3 text-sm">
						<span aria-live="polite">
							{data.total} נמענים · עמוד {data.total === 0 ? 0 : page + 1} מתוך{" "}
							{data.total === 0 ? 0 : pageCount}
						</span>
						<button
							type="button"
							className="rounded-lg border border-gray-400 px-3 py-1 disabled:opacity-50"
							disabled={page <= 0 || recipients.isFetching}
							onClick={() => setPage((current) => Math.max(0, current - 1))}
						>
							הקודם
						</button>
						<button
							type="button"
							className="rounded-lg border border-gray-400 px-3 py-1 disabled:opacity-50"
							disabled={
								page + 1 >= pageCount || recipients.isFetching || data.total === 0
							}
							onClick={() => setPage((current) => current + 1)}
						>
							הבא
						</button>
						{recipients.isFetching && <span role="status">מרענן...</span>}
					</div>
				</>
			)}
		</section>
	);
}
