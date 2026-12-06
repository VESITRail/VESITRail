"use client";

import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import Status from "@/components/ui/status";
import { Skeleton } from "@/components/ui/skeleton";
import type { Contributor } from "@/lib/github/transform";
import { Lead, Heading1 } from "@/components/ui/typography";
import { fetchGitHubContributors } from "@/lib/github-client";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";

const contributorGridClassName = "mx-auto grid max-w-5xl grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3";

const Contributors = () => {
	const [error, setError] = useState<boolean>(false);
	const [loading, setLoading] = useState<boolean>(true);
	const [contributors, setContributors] = useState<Contributor[]>([]);

	useEffect(() => {
		let isMounted = true;

		const fetchContributors = async () => {
			try {
				const data = await fetchGitHubContributors();
				if (isMounted) {
					setContributors(data);
				}
			} catch (error) {
				console.error("Error fetching GitHub contributors:", error);
				if (isMounted) {
					setError(true);
				}
			} finally {
				if (isMounted) {
					setLoading(false);
				}
			}
		};

		fetchContributors();

		return () => {
			isMounted = false;
		};
	}, []);

	return (
		<section id="contributors" className="flex flex-col bg-background overflow-x-hidden px-4 md:px-8 py-12">
			<div className="container mx-auto space-y-12">
				<div className="text-center">
					<Heading1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight bg-linear-to-br from-foreground to-muted-foreground dark:from-white dark:to-muted-foreground bg-clip-text text-transparent">
						Contributors
					</Heading1>

					<Lead className="text-muted-foreground text-lg leading-normal mt-4">
						Built by passionate developers from the community
					</Lead>
				</div>

				{loading ? (
					<div className={contributorGridClassName}>
						{Array.from({ length: 6 }).map((_, i) => (
							<Card key={i} className="p-5 bg-card border border-border">
								<div className="flex items-center gap-4">
									<Skeleton className="size-15 rounded-full" />
									<div className="flex-1 space-y-2">
										<Skeleton className="h-5 w-32" />
										<Skeleton className="h-4 w-24" />
									</div>
								</div>
							</Card>
						))}
					</div>
				) : error || contributors.length === 0 ? (
					<Status
						icon={AlertCircle}
						iconBg="bg-yellow-600"
						iconColor="text-white"
						containerClassName="p-0"
						title={error ? "Unable to Load Contributors" : "No Contributors to Display"}
						description={
							error
								? "We couldn't fetch contributor data at this time. Please try again later."
								: "Bot accounts are excluded from this list."
						}
					/>
				) : (
					<div className={contributorGridClassName}>
						{contributors.map((contributor) => (
							<Card
								key={contributor.username}
								className="group p-5 hover:shadow-md transition-all duration-200 bg-card border border-border hover:border-primary"
							>
								<div className="flex items-center gap-4">
									<Link href={contributor.profileUrl} target="_blank" rel="noopener noreferrer">
										<Avatar className="size-15 border-2 border-border group-hover:border-primary transition-colors">
											<AvatarImage src={contributor.avatar} alt={contributor.username} />
											<AvatarFallback>{contributor.username.slice(0, 2).toUpperCase()}</AvatarFallback>
										</Avatar>
									</Link>

									<div className="flex-1 min-w-0 space-y-1.5">
										<Link
											target="_blank"
											rel="noopener noreferrer"
											href={contributor.profileUrl}
											className="flex items-center gap-1.5 font-semibold truncate"
										>
											<span className="truncate">{contributor.username}</span>
										</Link>

										<p className="text-sm text-muted-foreground">
											{contributor.commits.toLocaleString()}{" "}
											{contributor.commits === 1 ? "contribution" : "contributions"}
										</p>
									</div>
								</div>
							</Card>
						))}
					</div>
				)}
			</div>
		</section>
	);
};

export default Contributors;
