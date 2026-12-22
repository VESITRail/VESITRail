import { calculateConcessionValidity } from "@/lib/utils";
import { getCollegeCalendarDate, isWithinAcademicSemesterWindow } from "@/lib/academic-semester-window";
import type { ConcessionApplicationStatus, ConcessionApplicationType } from "@/generated/prisma/client";

type Application = {
	shortId: number;
	createdAt: Date;
	issuedAt: Date | null;
	reviewedAt: Date | null;
	semesterId: string | null;
	status: ConcessionApplicationStatus;
	concessionPeriod: { duration: number };
	applicationType: ConcessionApplicationType;
};

export type ConcessionBlocker =
	| { status: "Pending" }
	| { status: "UnverifiedPass" }
	| { status: "Approved"; applicationType: ConcessionApplicationType }
	| ({ status: "ActivePass" } & Pick<ReturnType<typeof calculateConcessionValidity>, "expiryDate" | "daysRemaining">);

function getConcessionBlocker(applications: readonly Application[], now: Date): ConcessionBlocker | null {
	const awaitingReview = applications.find(({ status }) => status === "Pending" || status === "Approved");

	if (awaitingReview?.status === "Pending") return { status: "Pending" };
	if (awaitingReview?.status === "Approved") {
		return { status: "Approved", applicationType: awaitingReview.applicationType };
	}

	let hasUndatedPass = false;
	for (const application of applications) {
		if (application.status !== "Issued") continue;

		const issueDate = application.issuedAt ?? application.reviewedAt;
		if (!issueDate) {
			hasUndatedPass = true;
			continue;
		}

		const { isValid, expiryDate, daysRemaining } = calculateConcessionValidity(
			issueDate,
			application.concessionPeriod.duration,
			now
		);
		if (isValid) return { status: "ActivePass", expiryDate, daysRemaining };
	}

	return hasUndatedPass ? { status: "UnverifiedPass" } : null;
}

function getApplicationActivityTime(application: Application) {
	const activityDate =
		application.status === "Issued" ? (application.issuedAt ?? application.reviewedAt) : application.reviewedAt;
	return Math.max(application.createdAt.getTime(), activityDate?.getTime() ?? -Infinity);
}

export function getConcessionEligibility<T extends Application>(
	applications: readonly T[],
	semesterId: string | null,
	now = new Date()
) {
	const semesterApplications = semesterId
		? applications.filter((application) => application.semesterId === semesterId)
		: [];
	const latestApplication = semesterApplications.reduce<T | null>((latest, candidate) => {
		if (!latest) return candidate;

		const latestTime = getApplicationActivityTime(latest);
		const candidateTime = getApplicationActivityTime(candidate);
		return candidateTime > latestTime || (candidateTime === latestTime && candidate.shortId > latest.shortId)
			? candidate
			: latest;
	}, null);

	const previousPass = semesterApplications
		.filter(({ status }) => status === "Issued")
		.reduce<T | null>((latest, candidate) => {
			if (!latest) return candidate;

			const latestDate = (latest.issuedAt ?? latest.reviewedAt)?.getTime() ?? -Infinity;
			const candidateDate = (candidate.issuedAt ?? candidate.reviewedAt)?.getTime() ?? -Infinity;
			return candidateDate > latestDate || (candidateDate === latestDate && candidate.shortId > latest.shortId)
				? candidate
				: latest;
		}, null);

	return {
		previousPass,
		blocker: getConcessionBlocker(applications, now),
		correction: latestApplication?.status === "Rejected" ? latestApplication : null
	};
}

type IssueDateApplication = Application & {
	id: string;
	studentId: string;
	previousApplicationId: string | null;
};

function getPassExpiryDay(issueDate: Date, duration: number, now: Date) {
	return getCollegeCalendarDate(calculateConcessionValidity(issueDate, duration, now).expiryDate);
}

export function getIssueDateCorrectionError(
	application: IssueDateApplication,
	history: readonly IssueDateApplication[],
	semester: { startDate: Date; endDate: Date },
	proposedDate: Date,
	now: Date
): string | null {
	if (proposedDate > now) return "The issue date cannot be in the future";

	const proposedDay = getCollegeCalendarDate(proposedDate);
	if (proposedDay < getCollegeCalendarDate(application.createdAt)) {
		return "The issue date cannot precede the original application submission date";
	}
	if (!isWithinAcademicSemesterWindow(semester, proposedDate)) {
		return "The issue date must fall within the assigned semester application window";
	}

	const proposedExpiry = getPassExpiryDay(proposedDate, application.concessionPeriod.duration, now);
	const originalIssueDate = application.issuedAt ?? application.reviewedAt;
	const originalExpiry = originalIssueDate
		? getPassExpiryDay(originalIssueDate, application.concessionPeriod.duration, now)
		: null;

	const predecessor = history.find(({ id }) => id === application.previousApplicationId);
	if (application.previousApplicationId) {
		const predecessorDate = predecessor?.issuedAt ?? predecessor?.reviewedAt;
		if (
			!predecessor ||
			predecessor.studentId !== application.studentId ||
			predecessor.semesterId !== application.semesterId ||
			predecessor.status !== "Issued" ||
			!predecessorDate ||
			getPassExpiryDay(predecessorDate, predecessor.concessionPeriod.duration, now) >= proposedDay
		) {
			return "The issue date would invalidate the previous renewal relationship";
		}
	}

	for (const other of history) {
		if (other.previousApplicationId === application.id) {
			const dependentDate = other.status === "Issued" ? (other.issuedAt ?? other.reviewedAt) : other.createdAt;

			if (
				other.studentId !== application.studentId ||
				other.semesterId !== application.semesterId ||
				!dependentDate ||
				(proposedExpiry >= getCollegeCalendarDate(dependentDate) &&
					(other.status === "Issued" || !originalExpiry || proposedExpiry > originalExpiry))
			) {
				return "The issue date would invalidate a subsequent renewal relationship";
			}
		}

		if (other.studentId !== application.studentId || other.status !== "Issued") continue;
		const otherIssueDate = other.issuedAt ?? other.reviewedAt;
		if (!otherIssueDate) return "Another issued application needs verification before correcting the issue date";

		const otherDay = getCollegeCalendarDate(otherIssueDate);
		const otherExpiry = getPassExpiryDay(otherIssueDate, other.concessionPeriod.duration, now);
		if (proposedDay <= otherExpiry && otherDay <= proposedExpiry) {
			return "The corrected issue date would overlap another concession pass";
		}
	}

	return null;
}
