import { afterEach, describe, expect, it } from "vitest";
import * as issueDates from "@/lib/validations/admin/concession-issue-date";

describe("parseConcessionIssueDate", () => {
	const originalTz = process.env.TZ;

	afterEach(() => {
		if (originalTz === undefined) delete process.env.TZ;
		else process.env.TZ = originalTz;
	});

	it.each(["UTC", "Asia/Tokyo", "America/Los_Angeles", "America/Nuuk"])(
		"interprets the selected day and timezone-free timestamp in IST in %s",
		(tz) => {
			process.env.TZ = tz;
			expect(issueDates.parseConcessionIssueDate(" 2026-12-25 ")).toEqual(new Date("2026-12-25T00:00:00+05:30"));
			expect(issueDates.parseConcessionIssueDate("2026-12-25T12:30:00")).toEqual(new Date("2026-12-25T12:30:00+05:30"));
		}
	);

	it.each(["2026-12-25T04:30:00Z", "2026-12-25T10:00:00+05:30", new Date("2026-12-25T04:30:00Z")])(
		"preserves the instant in %s",
		(value) => expect(issueDates.parseConcessionIssueDate(value)).toEqual(new Date("2026-12-25T04:30:00Z"))
	);

	it.each([
		null,
		undefined,
		12,
		{},
		"",
		" ",
		"invalid",
		"2026-09-31",
		"2026-02-29",
		"2026-02-30T12:00:00+05:30",
		"2026-12-20T24:00:00",
		"0000-01-01",
		new Date(NaN)
	])("rejects invalid issue date %s", (value) => expect(issueDates.parseConcessionIssueDate(value)).toBeNull());

	it("accepts a real leap day", () => {
		expect(issueDates.parseConcessionIssueDate("2028-02-29")).toEqual(new Date("2028-02-29T00:00:00+05:30"));
	});
});
