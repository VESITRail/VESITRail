import { afterEach, describe, expect, it } from "vitest";
import * as semesterWindow from "@/lib/academic-semester-window";

describe("getAcademicSemesterOverlapBounds", () => {
	it.each([
		["2027-08-01", "2027-12-15", "2027-07-25", "2027-12-22"],
		["2028-01-02", "2028-12-28", "2027-12-26", "2029-01-04"],
		["2028-02-01", "2028-02-22", "2028-01-25", "2028-02-29"],
		["2028-03-07", "2028-06-15", "2028-02-29", "2028-06-22"],
		["0001-01-01", "0001-01-01", "0001-01-01", "0001-01-08"],
		["9999-12-31", "9999-12-31", "9999-12-24", "9999-12-31"]
	])("derives the inclusive overlap bounds for %s through %s", (startDate, endDate, earliestEnd, latestStart) => {
		expect(semesterWindow.getAcademicSemesterOverlapBounds(new Date(startDate), new Date(endDate))).toEqual({
			earliestEndDate: new Date(earliestEnd),
			latestStartDate: new Date(latestStart)
		});
	});
});

describe("getAcademicSemesterApplicationOpening", () => {
	it.each([
		["2027-08-01", "2027-07-25"],
		["2028-03-07", "2028-02-29"],
		["2028-01-02", "2027-12-26"]
	])("derives the opening date for %s", (startDate, opening) => {
		expect(semesterWindow.getAcademicSemesterApplicationOpening(new Date(startDate))).toEqual(new Date(opening));
	});
});

describe("getCollegeCalendarDate", () => {
	const originalTz = process.env.TZ;
	afterEach(() => {
		if (originalTz === undefined) delete process.env.TZ;
		else process.env.TZ = originalTz;
	});

	it("preserves the college date during a skipped local DST hour", () => {
		process.env.TZ = "America/Nuuk";
		const end = new Date("2027-03-27T18:29:59.999Z");

		expect(semesterWindow.getCollegeCalendarDate(end)).toEqual(new Date("2027-03-27"));
		expect(semesterWindow.formatCollegeDateLong(end)).toBe("March 27, 2027");
		expect(
			semesterWindow.isWithinAcademicSemesterWindow(
				{
					startDate: new Date("2027-01-01"),
					endDate: new Date("2027-03-27")
				},
				end
			)
		).toBe(true);
	});

	it.each([
		["2027-07-24T18:29:59.999Z", "2027-07-24"],
		["2027-07-24T18:30:00.000Z", "2027-07-25"],
		["2027-12-31T18:30:00.000Z", "2028-01-01"]
	])("maps %s to the college calendar date", (timestamp, date) => {
		expect(semesterWindow.getCollegeCalendarDate(new Date(timestamp))).toEqual(new Date(date));
	});
});

describe("selectAcademicSemester", () => {
	const odd = { id: "odd", startDate: new Date("2026-08-01"), endDate: new Date("2026-12-20") };
	const even = { id: "even", startDate: new Date("2027-01-01"), endDate: new Date("2027-05-31") };

	it.each([
		["2026-12-20T18:29:59.999Z", "odd", null],
		["2026-12-20T18:30:00.000Z", null, "even"],
		["2026-12-24T18:29:59.999Z", null, "even"],
		["2026-12-24T18:30:00.000Z", "even", null],
		["2027-05-31T18:29:59.999Z", "even", null],
		["2027-05-31T18:30:00.000Z", null, null]
	])("selects the applicable and upcoming semesters at %s", (timestamp, current, upcoming) => {
		const result = semesterWindow.selectAcademicSemester([even, odd], new Date(timestamp));

		expect(result.semester?.id ?? null).toBe(current);
		expect(result.upcomingSemester?.id ?? null).toBe(upcoming);
		expect(result.ambiguous).toBe(false);
	});

	it("refuses ambiguous application windows", () => {
		const overlap = { ...odd, endDate: new Date("2026-12-25") };

		expect(semesterWindow.selectAcademicSemester([overlap, even], new Date("2026-12-25T04:00:00Z"))).toEqual({
			semester: null,
			upcomingSemester: null,
			ambiguous: true
		});
	});

	it("returns no semester with an empty calendar", () => {
		expect(semesterWindow.selectAcademicSemester([], new Date("2026-12-25"))).toEqual({
			semester: null,
			upcomingSemester: null,
			ambiguous: false
		});
	});
});

describe("isWithinAcademicSemesterWindow", () => {
	const semester = { startDate: new Date("2027-01-01"), endDate: new Date("2027-05-31") };

	it.each([
		["2026-12-24T18:29:59.999Z", false],
		["2026-12-24T18:30:00.000Z", true],
		["2027-05-31T18:29:59.999Z", true],
		["2027-05-31T18:30:00.000Z", false]
	])("checks the permitted window at %s", (date, expected) => {
		expect(semesterWindow.isWithinAcademicSemesterWindow(semester, new Date(date))).toBe(expected);
	});
});

describe("collegeIssueDateFromCalendarSelection", () => {
	const originalTz = process.env.TZ;
	afterEach(() => {
		if (originalTz === undefined) delete process.env.TZ;
		else process.env.TZ = originalTz;
	});

	it.each(["UTC", "Asia/Kolkata", "Asia/Tokyo", "America/Los_Angeles"])(
		"converts the selected calendar day to IST midnight in %s",
		(tz) => {
			process.env.TZ = tz;
			expect(semesterWindow.collegeIssueDateFromCalendarSelection(new Date(2026, 11, 25))).toEqual(
				new Date("2026-12-25T00:00:00+05:30")
			);
		}
	);
});

describe("collegeCalendarSelection", () => {
	const originalTz = process.env.TZ;
	afterEach(() => {
		if (originalTz === undefined) delete process.env.TZ;
		else process.env.TZ = originalTz;
	});

	it.each(["UTC", "Asia/Kolkata", "Asia/Tokyo", "America/Los_Angeles"])(
		"defaults the calendar to the current college day in %s",
		(tz) => {
			process.env.TZ = tz;
			const selected = semesterWindow.collegeCalendarSelection(new Date("2026-12-24T18:30:00Z"));
			expect(semesterWindow.collegeIssueDateFromCalendarSelection(selected)).toEqual(
				new Date("2026-12-25T00:00:00+05:30")
			);
		}
	);
});
