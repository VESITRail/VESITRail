import {
	SidebarMenu,
	SidebarGroup,
	SidebarMenuItem,
	SidebarGroupLabel,
	SidebarMenuButton
} from "@/components/ui/sidebar";
import { type LucideIcon } from "lucide-react";
import SidebarNavigationLink from "@/components/app-sidebar/sidebar-navigation-link";

const NavMain = ({
	navMain,
	onResetPage
}: {
	navMain: {
		label: string;
		items: { url: string; name: string; icon: LucideIcon; resetOnReselect?: boolean }[];
	}[];
	onResetPage: () => void;
}) => {
	return navMain.map((element, index) => {
		const { label, items } = element;

		return (
			<SidebarGroup key={index} className="group-data-[collapsible=icon]:hidden">
				<SidebarGroupLabel>{label}</SidebarGroupLabel>
				<SidebarMenu>
					{items.map((item) => (
						<SidebarMenuItem key={item.name}>
							<SidebarMenuButton asChild>
								<SidebarNavigationLink href={item.url} onResetPage={onResetPage} resetOnReselect={item.resetOnReselect}>
									<item.icon />
									<span>{item.name}</span>
								</SidebarNavigationLink>
							</SidebarMenuButton>
						</SidebarMenuItem>
					))}
				</SidebarMenu>
			</SidebarGroup>
		);
	});
};

export default NavMain;
