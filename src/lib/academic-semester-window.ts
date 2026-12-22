import { format } from "date-fns";
import { fromZonedTime } from "date-fns-tz";

export const COLLEGE_TIME_ZONE = "Asia/Kolkata";

const latestSemesterDate = Date.parse("9999-12-31");
const earliestSemesterDate = Date.parse("0001-01-01");
const earlyApplicationWindowMs = 7 * 24 * 60 * 60 * 1_000;

const collegeDateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
	day: "2-digit",
	hour: "2-digit",
	year: "numeric",
	hourCycle: "h23",
	month: "2-digit",
	second: "2-digit",
	minute: "2-digit",
	calendar: "gregory",
	numberingSystem: "latn",
	fractionalSecondDigits: 3,
	timeZone: COLLEGE_TIME_ZONE
});

export function getCollegeWallClockDate(now: Date) {
	const parts = Object.fromEntries(collegeDateTimeFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
	return new Date(
		`${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}Z`
	);
}

export function getCollegeCalendarDate(now: Date) {
	const date = getCollegeWallClockDate(now);
	date.setUTCHours(0, 0, 0, 0);
	return date;
}

export function collegeCalendarSelection(now: Date) {
	const day = getCollegeCalendarDate(now);
	return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
}

export function formatCollegeDateLong(date: Date) {
	return date.toLocaleDateString("en-US", {
		timeZone: COLLEGE_TIME_ZONE,
		month: "long",
		day: "numeric",
		year: "numeric"
	});
}

export function collegeIssueDateFromCalendarSelection(selected: Date) {
	return fromZonedTime(`${format(selected, "yyyy-MM-dd")}T00:00:00.000`, COLLEGE_TIME_ZONE);
}

export function getAcademicSemesterApplicationOpening(startDate: Date) {
	return new Date(Math.max(startDate.getTime() - earlyApplicationWindowMs, earliestSemesterDate));
}

export function getAcademicSemesterOverlapBounds(startDate: Date, endDate: Date) {
	return {
		earliestEndDate: getAcademicSemesterApplicationOpening(startDate),
		latestStartDate: new Date(Math.min(endDate.getTime() + earlyApplicationWindowMs, latestSemesterDate))
	};
}

export function isWithinAcademicSemesterWindow(semester: { startDate: Date; endDate: Date }, now: Date) {
	const today = getCollegeCalendarDate(now);
	return getAcademicSemesterApplicationOpening(semester.startDate) <= today && semester.endDate >= today;
}

export function selectAcademicSemester<T extends { startDate: Date; endDate: Date }>(
	semesters: readonly T[],
	now: Date
) {
	const today = getCollegeCalendarDate(now);
	const eligible = semesters.filter((semester) => isWithinAcademicSemesterWindow(semester, now));

	if (eligible.length > 1) {
		return { semester: null, upcomingSemester: null, ambiguous: true };
	}

	const semester = eligible[0] ?? null;
	const upcomingSemester = semester
		? null
		: (semesters
				.filter((candidate) => getAcademicSemesterApplicationOpening(candidate.startDate) > today)
				.sort((a, b) => a.startDate.getTime() - b.startDate.getTime())[0] ?? null);

	return { semester, upcomingSemester, ambiguous: false };
}
