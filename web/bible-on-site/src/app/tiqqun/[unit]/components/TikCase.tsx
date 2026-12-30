import styles from "../tiqqun.module.css";

/**
 * The silver of the תיק above and below its open front: a round body with a
 * single base, under a roof that rises to one large cone. The pictures are
 * rendered by scripts/tik/render.py, engraved with the words given here.
 */
export function TikCase() {
	return (
		<>
			<div className={styles.top}>
				{/* What the congregation says when the scroll is shown to it. */}
				<p className={styles.visuallyHidden}>
					וזאת התורה אשר שם משה לפני בני ישראל
				</p>
			</div>
			<div className={styles.foot}>
				<p className={styles.visuallyHidden}>
					תורה צוה לנו משה מורשה קהלת יעקב
				</p>
			</div>
		</>
	);
}
