import type Link from "next/link";
import { usePathname } from "next/navigation";
import { renderToStaticMarkup } from "react-dom/server";
import { SidebarProvider } from "@/components/ui/sidebar";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminAppSidebar from "@/components/app-sidebar/admin/app-sidebar";
import StudentAppSidebar from "@/components/app-sidebar/student/app-sidebar";
import { createElement, type ComponentProps, type ComponentType, type MouseEvent, type ReactElement } from "react";

const mobileSidebar = vi.hoisted(() => ({ isMobile: false, setOpenMobile: vi.fn() }));
const renderLink = vi.hoisted(() => vi.fn<(props: ComponentProps<typeof Link>) => ReactElement>());

vi.mock(import("next/link"), async () => {
	const { forwardRef } = await import("react");
	return { default: forwardRef<HTMLAnchorElement, ComponentProps<typeof Link>>((props) => renderLink(props)) };
});
vi.mock(import("next/navigation"), () => ({ usePathname: vi.fn() }));
vi.mock(import("@/components/app-sidebar/admin/nav-user"), () => ({ default: () => createElement("span") }));
vi.mock(import("@/components/app-sidebar/student/nav-user"), () => ({ default: () => createElement("span") }));
vi.mock(import("@/components/ui/sidebar"), async (importOriginal) => {
	const sidebar = await importOriginal();
	return { ...sidebar, useSidebar: () => ({ ...sidebar.useSidebar(), ...mobileSidebar }) };
});

beforeEach(() => {
	mobileSidebar.isMobile = false;
	mobileSidebar.setOpenMobile.mockClear();
	renderLink.mockClear();
	renderLink.mockImplementation(({ children }) => createElement("span", null, children));
});

function renderHeader(Sidebar: ComponentType<{ onResetPage: () => void }>, label: string, onResetPage: () => void) {
	renderToStaticMarkup(createElement(SidebarProvider, null, createElement(Sidebar, { onResetPage })));

	return renderLink.mock.calls
		.map(([props]) => props)
		.find(({ children }) => renderToStaticMarkup(children).includes(label));
}

describe.each([
	{ role: "admin", Sidebar: AdminAppSidebar, label: "Admin Dashboard", childPath: "booklets" },
	{ role: "student", Sidebar: StudentAppSidebar, label: "Student Dashboard", childPath: "profile" }
])("$role dashboard header", ({ role, Sidebar, label, childPath }) => {
	const rootPath = `/dashboard/${role}`;

	it.each([
		{ suffix: "", shouldReset: true },
		{ suffix: "/", shouldReset: true },
		{ suffix: `/${childPath}`, shouldReset: false }
	])("links to the root from '$suffix' with reset=$shouldReset", ({ suffix, shouldReset }) => {
		vi.mocked(usePathname).mockReturnValue(`${rootPath}${suffix}`);
		const onResetPage = vi.fn();
		const header = renderHeader(Sidebar, label, onResetPage);
		const preventDefault = vi.fn();

		expect(header?.href).toBe(rootPath);
		header?.onNavigate?.({ preventDefault });
		expect(preventDefault).toHaveBeenCalledTimes(Number(shouldReset));
		expect(onResetPage).toHaveBeenCalledTimes(Number(shouldReset));
	});

	it("closes the mobile sidebar when the header is clicked", () => {
		mobileSidebar.isMobile = true;
		vi.mocked(usePathname).mockReturnValue(rootPath);
		const header = renderHeader(Sidebar, label, vi.fn());
		header?.onClick?.({} as MouseEvent<HTMLAnchorElement>);

		expect(mobileSidebar.setOpenMobile).toHaveBeenCalledWith(false);
	});
});

describe("admin Students sidebar link", () => {
	it("navigates to the unfiltered Students page from a student link", () => {
		vi.mocked(usePathname).mockReturnValue("/dashboard/admin/students");
		vi.stubGlobal("location", { search: "?search=123" });

		const onResetPage = vi.fn();
		const link = renderHeader(AdminAppSidebar, "Students", onResetPage);
		const preventDefault = vi.fn();

		expect(link?.href).toBe("/dashboard/admin/students");
		link?.onNavigate?.({ preventDefault });

		expect(preventDefault).not.toHaveBeenCalled();
		expect(onResetPage).toHaveBeenCalledOnce();
	});
});
