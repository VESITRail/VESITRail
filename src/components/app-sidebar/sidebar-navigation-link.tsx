import Link from "next/link";
import type { ComponentProps } from "react";
import { usePathname } from "next/navigation";
import { useSidebar } from "@/components/ui/sidebar";
import { shouldResetDashboardPage } from "@/lib/dashboard-navigation";

type SidebarNavigationLinkProps = Omit<ComponentProps<typeof Link>, "href" | "onClick" | "onNavigate"> & {
	href: string;
	onResetPage: () => void;
	resetOnReselect?: boolean;
};

export default function SidebarNavigationLink({
	href,
	onResetPage,
	resetOnReselect,
	...props
}: SidebarNavigationLinkProps) {
	const pathname = usePathname();
	const { isMobile, setOpenMobile } = useSidebar();

	return (
		<Link
			{...props}
			href={href}
			onClick={() => {
				if (isMobile) {
					setOpenMobile(false);
				}
			}}
			onNavigate={(event) => {
				if (shouldResetDashboardPage(pathname, href, resetOnReselect)) {
					if (!globalThis.location?.search) {
						event.preventDefault();
					}
					onResetPage();
				}
			}}
		/>
	);
}
