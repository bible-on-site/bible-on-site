import Link from "next/link";
import { PARASHA_DIVISION } from "@/data/parasha/parasha-units";
import styles from "../parasha/page.module.css";

/** What a תיקון קוראים is and how to prepare with it, below the list. */
export function AboutTiqqun() {
	return (
		<>
			<section className={styles.helekSection}>
				<h2 className={styles.helekHeading}>מה זה תיקון קוראים?</h2>
				<p className={styles.intro}>
					תיקון קוראים (Tikkun Korim) הוא כלי העזר של בעל הקורא. בצד אחד מופיע
					הטקסט כפי שהוא כתוב בספר התורה, בלי ניקוד, בלי טעמי המקרא ובלי סימון
					פסוקים, ובצד השני אותו טקסט עם הניקוד והטעמים. כאן אפשר לקרוא בו
					אונליין וללא תשלום, בחלוקה הנפוצה של 245 עמודים ו-42 שורות בכל עמוד.
				</p>
			</section>
			<section className={styles.helekSection}>
				<h2 className={styles.helekHeading}>איך מתכוננים לקריאה בתורה?</h2>
				<p className={styles.intro}>
					בוחרים פרשה, לומדים כל עלייה עם הניקוד והטעמים, ואז חוזרים עליה מתוך
					הכתב של ספר התורה. השורות זהות בשני הצדדים, ולכן קל למצוא את המקום
					ולבדוק מילה שנשכחה. כך אפשר להתכונן לקריאת פרשת השבוע בשבת, לעלייה
					לתורה או לבר מצווה. הפרשה עם ההפטרה, הפירושים והמאמרים נמצאת ב
					<Link href={PARASHA_DIVISION.rootPath}>
						{PARASHA_DIVISION.menuLabel}
					</Link>
					.
				</p>
			</section>
		</>
	);
}
