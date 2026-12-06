"use client";

import { Download } from "lucide-react";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";

interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	readonly platforms: string[];
	readonly userChoice: Promise<{
		platform: string;
		outcome: "accepted" | "dismissed";
	}>;
}

declare global {
	interface WindowEventMap {
		beforeinstallprompt: BeforeInstallPromptEvent;
	}
}

interface PWAInstallButtonProps {
	variant?: "link" | "ghost" | "outline" | "default" | "secondary" | "destructive";
	className?: string;
	children?: React.ReactNode;
}

const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
	children,
	variant = "default",
	className = "gap-1.5"
}) => {
	const [is_installing, set_is_installing] = useState<boolean>(false);
	const [deferred_prompt, set_deferred_prompt] = useState<BeforeInstallPromptEvent | null>(null);

	const handle_install = async (): Promise<void> => {
		if (!deferred_prompt || is_installing) return;

		set_is_installing(true);
		try {
			await deferred_prompt.prompt();
			await deferred_prompt.userChoice;
		} catch (error) {
			console.error("Error during app installation:", error);
		} finally {
			set_deferred_prompt(null);
			set_is_installing(false);
		}
	};

	useEffect(() => {
		const handle_before_install_prompt = (event: BeforeInstallPromptEvent): void => {
			event.preventDefault();
			set_deferred_prompt(event);
		};

		const handle_app_installed = (): void => {
			set_deferred_prompt(null);
			set_is_installing(false);
		};

		window.addEventListener("beforeinstallprompt", handle_before_install_prompt);
		window.addEventListener("appinstalled", handle_app_installed);

		return (): void => {
			window.removeEventListener("beforeinstallprompt", handle_before_install_prompt);
			window.removeEventListener("appinstalled", handle_app_installed);
		};
	}, []);

	if (!deferred_prompt) {
		return null;
	}

	return (
		<Button variant={variant} className={className} onClick={handle_install} disabled={is_installing}>
			<Download className="size-4" />
			{is_installing ? "Installing..." : children || "Install App"}
		</Button>
	);
};

export default PWAInstallButton;
