import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import StudentNameLink from "@/components/admin/student-name-link";

describe("StudentNameLink", () => {
	it("links the displayed name to the exact student in the same tab", () => {
		const markup = renderToStaticMarkup(
			createElement(StudentNameLink, { studentId: "student-123", title: "Test Student" }, "Test Stud...")
		);

		expect(markup).toContain('href="/dashboard/admin/students?search=student-123"');
		expect(markup).toContain('title="Test Student"');
		expect(markup).toContain(">Test Stud...</a>");
		expect(markup).not.toContain('target="_blank"');
	});

	it("preserves the supplied name styling and uses a pointer cursor", () => {
		const markup = renderToStaticMarkup(
			createElement(
				StudentNameLink,
				{ studentId: "student-123", className: "font-medium text-foreground" },
				"Test Student"
			)
		);

		const classes = markup.match(/class="([^"]+)"/)?.[1].split(" ");
		expect(classes).toContain("cursor-pointer");
		expect(classes).toContain("font-medium");
		expect(classes).toContain("text-foreground");
		expect(classes).not.toContain("text-primary");
		expect(classes).not.toContain("underline");
	});

	it("opens the filtered Students page in a new tab when requested", () => {
		const markup = renderToStaticMarkup(
			createElement(StudentNameLink, { studentId: "student-456", newTab: true }, "Test Student")
		);

		expect(markup).toContain('href="/dashboard/admin/students?search=student-456"');
		expect(markup).toContain('target="_blank"');
		expect(markup).toContain('rel="noopener noreferrer"');
	});
});
