export const shouldResetDashboardPage = (pathname: string, href: string, resetOnReselect = false): boolean =>
	resetOnReselect && (pathname === href || pathname === `${href}/`);

export const getStudentsPageHref = (searchQuery: string): string => {
	const query = searchQuery.trim();
	return query ? `/dashboard/admin/students?${new URLSearchParams({ search: query })}` : "/dashboard/admin/students";
};

export const getStudentsSearchQuery = (params: Pick<URLSearchParams, "get">): string =>
	(params.get("search") ?? params.get("studentId") ?? "").trim();
