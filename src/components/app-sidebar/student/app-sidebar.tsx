import {
	Sidebar,
	SidebarMenu,
	SidebarHeader,
	SidebarFooter,
	SidebarContent,
	SidebarMenuItem,
	SidebarMenuButton
} from "@/components/ui/sidebar";
import Image from "next/image";
import NavMain from "@/components/nav-main";
import NavSecondary from "@/components/nav-secondary";
import { SiGithub } from "@icons-pack/react-simple-icons";
import NavUser from "@/components/app-sidebar/student/nav-user";
import SidebarNavigationLink from "@/components/app-sidebar/sidebar-navigation-link";
import { Eye, Send, User, MapPin, LifeBuoy, PlusCircle, BookText } from "lucide-react";

const data = {
	navSecondary: [
		{
			icon: User,
			title: "Profile",
			url: "/dashboard/student/profile"
		},
		{
			icon: SiGithub,
			title: "GitHub",
			url: "https://github.com/VESITRail/VESITRail"
		},
		{
			icon: LifeBuoy,
			url: "/#contact",
			title: "Support"
		},
		{
			icon: Send,
			title: "Feedback",
			url: "https://forms.gle/GCVuSnV4QRDt5Mu5A"
		},
		{
			icon: BookText,
			title: "Student Guide",
			url: "https://github.com/VESITRail/VESITRail/blob/main/docs/STUDENT_USER_GUIDE.md"
		}
	],
	navMain: [
		{
			label: "Concession",
			items: [
				{
					icon: Eye,
					resetOnReselect: true,
					name: "View Concessions",
					url: "/dashboard/student"
				},
				{
					icon: PlusCircle,
					name: "Apply Concession",
					url: "/dashboard/student/apply-concession"
				}
			]
		},
		{
			label: "Services",
			items: [
				{
					icon: MapPin,
					name: "Change Address",
					url: "/dashboard/student/change-address"
				}
			]
		}
	]
};

const StudentAppSidebar = ({
	onResetPage,
	...props
}: React.ComponentProps<typeof Sidebar> & { onResetPage: () => void }) => {
	return (
		<Sidebar {...props} variant="inset">
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton size="lg" asChild>
							<SidebarNavigationLink href="/dashboard/student" resetOnReselect onResetPage={onResetPage}>
								<div className="bg-sidebar-primary text-sidebar-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg">
									<Image width={0} height={0} src="/icon.svg" alt="VESITRail" className="size-8.25 rounded-lg" />
								</div>

								<div className="grid flex-1 text-left text-sm leading-tight">
									<span className="truncate font-medium">VESITRail</span>
									<span className="truncate text-xs">Student Dashboard</span>
								</div>
							</SidebarNavigationLink>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>

			<SidebarContent>
				<NavMain navMain={data.navMain} onResetPage={onResetPage} />
				<NavSecondary items={data.navSecondary} className="mt-auto" />
			</SidebarContent>

			<SidebarFooter>
				<NavUser />
			</SidebarFooter>
		</Sidebar>
	);
};

export default StudentAppSidebar;
