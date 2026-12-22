import * as eligibility from "@/lib/concession-eligibility";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const semesterId = "current";
const makeApplication = (
	id: string,
	status: "Issued" | "Rejected" | "Pending" | "Approved",
	semester: string | null = semesterId,
	issuedAt: Date | null = null,
	reviewedAt: Date | null = null
) => ({
	id,
	status,
	issuedAt,
	reviewedAt,
	shortId: 1,
	semesterId: semester,
	applicationType: "New" as const,
	concessionPeriod: { duration: 1 },
	createdAt: issuedAt ?? reviewedAt ?? new Date()
});

describe("getConcessionEligibility", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2027-08-08T12:00:00Z"));
	});

	afterEach(() => vi.useRealTimers());

	it("allows a new application with no history", () => {
		expect(eligibility.getConcessionEligibility([], semesterId)).toEqual({
			blocker: null,
			correction: null,
			previousPass: null
		});
	});

	it.each([null, "past"])("ignores expired passes and rejections from semester %s for classification", (semester) => {
		const rejected = makeApplication("rejected", "Rejected", semester);
		const issued = makeApplication("issued", "Issued", semester, new Date("2027-06-10"));

		expect(eligibility.getConcessionEligibility([rejected, issued], semesterId)).toEqual({
			blocker: null,
			correction: null,
			previousPass: null
		});
	});

	it("selects the current rejection and the latest issued pass in its semester", () => {
		const rejected = makeApplication("rejected", "Rejected");
		const past = makeApplication("past", "Issued", "past", new Date("2027-06-15"));
		const older = makeApplication("older", "Issued", semesterId, new Date("2027-05-01"));
		const issued = makeApplication("issued", "Issued", semesterId, new Date("2027-06-10"));

		expect(eligibility.getConcessionEligibility([rejected, past, issued, older], semesterId)).toEqual({
			blocker: null,
			correction: rejected,
			previousPass: issued
		});
	});

	it("selects the latest issuance regardless of application creation order", () => {
		const newestSubmission = makeApplication("older-pass", "Issued", semesterId, new Date("2027-05-01"));
		const transferred = makeApplication("latest-pass", "Issued", semesterId, new Date("2027-06-10"));

		expect(eligibility.getConcessionEligibility([newestSubmission, transferred], semesterId).previousPass).toEqual(
			transferred
		);
	});

	it("breaks equal issuance dates by short ID", () => {
		const date = new Date("2027-06-10");
		const first = makeApplication("first", "Issued", semesterId, date);
		const second = { ...makeApplication("second", "Issued", semesterId, date), shortId: 2 };

		expect(eligibility.getConcessionEligibility([first, second], semesterId).previousPass).toEqual(second);
	});

	it("uses the legacy review date when ranking issued passes without an issue date", () => {
		const first = makeApplication("first", "Issued", semesterId, new Date("2027-05-01"));
		const second = makeApplication("second", "Issued", semesterId, null, new Date("2027-06-10"));

		expect(eligibility.getConcessionEligibility([first, second], semesterId).previousPass).toEqual(second);
	});

	it("selects an issued pass without reopening an older same-semester rejection", () => {
		const rejected = { ...makeApplication("rejected", "Rejected"), createdAt: new Date("2027-05-01") };
		const issued = makeApplication("issued", "Issued", semesterId, new Date("2027-06-10"));

		expect(eligibility.getConcessionEligibility([issued, rejected], semesterId)).toEqual({
			blocker: null,
			correction: null,
			previousPass: issued
		});
	});

	it("offers a transferred renewal rejected after a newer submission for correction", () => {
		const predecessor = {
			...makeApplication("previous", "Issued", semesterId, new Date("2027-06-10")),
			shortId: 2,
			createdAt: new Date("2027-06-01")
		};

		const rejectedTransfer = {
			...makeApplication("transferred", "Rejected", semesterId, null, new Date("2027-08-01")),
			createdAt: new Date("2026-12-01"),
			applicationType: "Renewal" as const
		};

		expect(eligibility.getConcessionEligibility([predecessor, rejectedTransfer], semesterId)).toEqual({
			blocker: null,
			previousPass: predecessor,
			correction: rejectedTransfer
		});
	});

	it("does not reopen a newer submission rejected before a transferred pass was issued", () => {
		const rejected = {
			...makeApplication("rejected", "Rejected", semesterId, null, new Date("2027-05-10")),
			shortId: 2,
			createdAt: new Date("2027-05-01")
		};

		const transferred = {
			...makeApplication("transferred", "Issued", semesterId, new Date("2027-06-10")),
			createdAt: new Date("2026-12-01")
		};

		expect(eligibility.getConcessionEligibility([rejected, transferred], semesterId)).toEqual({
			blocker: null,
			correction: null,
			previousPass: transferred
		});
	});

	it("allows a rejected first application to be corrected as new", () => {
		const rejected = makeApplication("rejected", "Rejected");

		expect(eligibility.getConcessionEligibility([rejected], semesterId)).toEqual({
			blocker: null,
			correction: rejected,
			previousPass: null
		});
	});

	it.each(["Pending", "Approved"] as const)("blocks a %s application from a prior semester", (status) => {
		const rejected = makeApplication("rejected", "Rejected");
		const queued = makeApplication("queued", status, "past");

		expect(eligibility.getConcessionEligibility([rejected, queued], semesterId).blocker).toMatchObject({ status });
	});

	it("blocks an older pass that is still active, using the review date when necessary", () => {
		const latest = makeApplication("latest", "Issued", semesterId, new Date("2027-06-01"));
		const active = makeApplication("active", "Issued", "past", null, new Date("2027-08-01T12:00:00Z"));

		expect(eligibility.getConcessionEligibility([latest, active], semesterId).blocker).toMatchObject({
			status: "ActivePass",
			daysRemaining: 24
		});
	});

	it("evaluates pass validity at the requested reference instant", () => {
		const issued = makeApplication("issued", "Issued", semesterId, new Date("2027-06-10T00:00:00+05:30"));
		const state = eligibility.getConcessionEligibility([issued], semesterId, new Date("2027-07-09T23:59:59.999+05:30"));

		expect(state.blocker).toMatchObject({ status: "ActivePass", daysRemaining: 0 });
	});

	it("requires verification when an issued pass has no dates", () => {
		const issued = makeApplication("issued", "Issued");

		expect(eligibility.getConcessionEligibility([issued], semesterId).blocker).toEqual({
			status: "UnverifiedPass"
		});
	});

	it("keeps correction and renewal unavailable when the semester is closed", () => {
		const rejected = makeApplication("rejected", "Rejected", null);
		const issued = makeApplication("issued", "Issued", null, new Date("2027-06-10"));

		expect(eligibility.getConcessionEligibility([rejected, issued], null)).toEqual({
			blocker: null,
			correction: null,
			previousPass: null
		});
	});
});

describe("getIssueDateCorrectionError", () => {
	const semester = { startDate: new Date("2026-07-01"), endDate: new Date("2026-12-15") };
	const now = new Date("2026-12-21T12:00:00+05:30");

	const application = {
		...makeApplication("current", "Issued", "odd", new Date("2026-09-01T10:00:00+05:30")),
		studentId: "student",
		previousApplicationId: null as string | null,
		createdAt: new Date("2026-06-24T12:00:00+05:30")
	};

	it.each([
		["2026-06-24T00:00:00+05:30", null],
		["2026-12-15T23:59:59.999+05:30", null],
		["2026-06-23T23:59:59.999+05:30", "submission"],
		["2026-12-16T00:00:00+05:30", "semester"],
		["2026-12-22T00:00:00+05:30", "future"]
	])("validates correction date %s", (date, message) => {
		const error = eligibility.getIssueDateCorrectionError(application, [], semester, new Date(date), now);
		if (message === null) expect(error).toBeNull();
		else expect(error).toContain(message);
	});

	it("rejects overlapping pass validity even in a different semester", () => {
		const other = {
			...application,
			id: "other",
			semesterId: "another",
			issuedAt: new Date("2026-10-10T12:00:00+05:30")
		};

		expect(
			eligibility.getIssueDateCorrectionError(application, [other], semester, new Date("2026-09-15"), now)
		).toContain("overlap");
	});

	it("accepts the first day after another pass expires", () => {
		const other = {
			...application,
			id: "other",
			issuedAt: new Date("2026-07-10T12:00:00+05:30")
		};

		expect(
			eligibility.getIssueDateCorrectionError(application, [other], semester, new Date("2026-08-10"), now)
		).toBeNull();
	});

	it("rejects an undated issued pass requiring verification", () => {
		const other = { ...application, id: "other", issuedAt: null };
		expect(
			eligibility.getIssueDateCorrectionError(application, [other], semester, new Date("2026-08-10"), now)
		).toContain("verification");
	});

	it.each(["Pending", "Approved", "Rejected"] as const)("protects a subsequent %s renewal", (status) => {
		const dependent = {
			...application,
			status,
			issuedAt: null,
			id: "dependent",
			createdAt: new Date("2026-10-10"),
			previousApplicationId: application.id
		};

		expect(
			eligibility.getIssueDateCorrectionError(application, [dependent], semester, new Date("2026-10-01"), now)
		).toContain("renewal");
	});

	it("allows verification of an undated pass when there is no conflicting history", () => {
		expect(
			eligibility.getIssueDateCorrectionError(
				{ ...application, issuedAt: null, reviewedAt: null },
				[],
				semester,
				new Date("2026-08-01"),
				now
			)
		).toBeNull();
	});

	it("rejects an undated predecessor correction if the proposed expiry would conflict with a renewal", () => {
		const dependent = {
			...application,
			issuedAt: null,
			id: "dependent",
			status: "Pending" as const,
			createdAt: new Date("2026-08-10"),
			previousApplicationId: application.id
		};

		expect(
			eligibility.getIssueDateCorrectionError(
				{ ...application, issuedAt: null, reviewedAt: null },
				[dependent],
				semester,
				new Date("2026-08-01"),
				now
			)
		).toContain("renewal");
	});

	it.each(["Pending", "Approved", "Rejected"] as const)(
		"permits a non-extending correction when a transferred %s renewal predates its predecessor",
		(status) => {
			const dependent = {
				...application,
				status,
				issuedAt: null,
				id: "transferred",
				createdAt: new Date("2026-05-01"),
				previousApplicationId: application.id
			};

			expect(
				eligibility.getIssueDateCorrectionError(application, [dependent], semester, new Date("2026-08-25"), now)
			).toBeNull();
			expect(
				eligibility.getIssueDateCorrectionError(application, [dependent], semester, new Date("2026-09-05"), now)
			).toContain("renewal");
		}
	);

	it("rejects moving a predecessor after a subsequent issued renewal", () => {
		const dependent = {
			...application,
			id: "dependent",
			issuedAt: new Date("2026-10-10"),
			previousApplicationId: application.id
		};

		expect(
			eligibility.getIssueDateCorrectionError(application, [dependent], semester, new Date("2026-12-01"), now)
		).toContain("renewal");
	});

	it("rejects moving a renewal before its predecessor", () => {
		const predecessor = { ...application, id: "previous", issuedAt: new Date("2026-08-01") };
		expect(
			eligibility.getIssueDateCorrectionError(
				{ ...application, previousApplicationId: predecessor.id },
				[predecessor],
				semester,
				new Date("2026-06-24"),
				now
			)
		).toContain("renewal");
	});

	it("rejects a predecessor belonging to another student", () => {
		const predecessor = { ...application, id: "previous", studentId: "different", issuedAt: new Date("2026-07-01") };
		expect(
			eligibility.getIssueDateCorrectionError(
				{ ...application, previousApplicationId: predecessor.id },
				[predecessor],
				semester,
				new Date("2026-09-01"),
				now
			)
		).toContain("renewal");
	});
});
