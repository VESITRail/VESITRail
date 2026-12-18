import { describe, expect, it } from "vitest";
import { getStudentsPageHref, getStudentsSearchQuery, shouldResetDashboardPage } from "@/lib/dashboard-navigation";

describe("shouldResetDashboardPage", () => {
	it.each(["/dashboard/student", "/dashboard/student/"])("resets an enabled page at %s", (pathname) => {
		expect(shouldResetDashboardPage(pathname, "/dashboard/student", true)).toBe(true);
	});

	it.each(["/dashboard/admin", "/dashboard/admin/booklets/example", ""])(
		"preserves normal navigation from %s to the Booklets page",
		(pathname) => {
			expect(shouldResetDashboardPage(pathname, "/dashboard/admin/booklets", true)).toBe(false);
		}
	);

	it.each([false, undefined])("preserves normal navigation for an opted-out link (%s)", (resetOnReselect) => {
		const pathname = "/dashboard/student/change-address";
		expect(shouldResetDashboardPage(pathname, pathname, resetOnReselect)).toBe(false);
	});
});

describe("getStudentsPageHref", () => {
	it.each([
		["student-123", "/dashboard/admin/students?search=student-123"],
		["a+b &?", "/dashboard/admin/students?search=a%2Bb+%26%3F"],
		["", "/dashboard/admin/students"],
		["   ", "/dashboard/admin/students"],
		[" Test Student ", "/dashboard/admin/students?search=Test+Student"]
	])("builds the search URL for %j", (query, href) => {
		expect(getStudentsPageHref(query)).toBe(href);
	});
});

describe("getStudentsSearchQuery", () => {
	it.each([
		["", ""],
		["search=Test+Student", "Test Student"],
		["search=++student-123++", "student-123"],
		["studentId=student-123", "student-123"],
		["search=student-456&studentId=student-123", "student-456"],
		["search=&studentId=student-123", ""]
	])("reads the normal search from %j", (query, expected) => {
		expect(getStudentsSearchQuery(new URLSearchParams(query))).toBe(expected);
	});
});
