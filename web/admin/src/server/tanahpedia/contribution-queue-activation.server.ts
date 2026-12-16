// Kept separate so deployment authentication can reject requests before loading the store.
export class ContributionQueueActivationPending extends Error {
	constructor() {
		super(
			"תור ה-PRs ממתין לסיום עדכון מערכת הניהול. אפשר לרענן לאחר סיום העדכון.",
		);
	}
}
