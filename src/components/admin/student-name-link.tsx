import Link from "next/link";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { getStudentsPageHref } from "@/lib/dashboard-navigation";

type StudentNameLinkProps = {
	title?: string;
	newTab?: boolean;
	studentId: string;
	className?: string;
	children?: ReactNode;
};

export default function StudentNameLink({ studentId, children, className, title, newTab }: StudentNameLinkProps) {
	return (
		<Link
			title={title}
			href={getStudentsPageHref(studentId)}
			target={newTab ? "_blank" : undefined}
			rel={newTab ? "noopener noreferrer" : undefined}
			className={cn("cursor-pointer no-underline", className)}
		>
			{children}
		</Link>
	);
}
