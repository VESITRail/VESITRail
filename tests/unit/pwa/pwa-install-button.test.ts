import { Window } from "happy-dom";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PWAInstallButton from "@/components/utils/pwa-install-button";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("PWAInstallButton", () => {
	it("renders the same initial markup when the browser is outside standalone mode", () => {
		const button = createElement(PWAInstallButton);
		const serverMarkup = renderToStaticMarkup(button);
		vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });

		expect(renderToStaticMarkup(button)).toBe(serverMarkup);
		expect(serverMarkup).toBe("");
	});

	describe("browser installation prompt", () => {
		let root: Root;
		let browser: Window;
		let container: HTMLElement;

		beforeEach(() => {
			browser = new Window();
			vi.stubGlobal("window", browser);
			vi.stubGlobal("document", browser.document);
			vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
			container = document.createElement("div");
			document.body.append(container);
		});

		afterEach(async () => {
			await act(async () => root.unmount());
			await browser.happyDOM.close();
		});

		it("hydrates without showing a button before a prompt is available", async () => {
			const onRecoverableError = vi.fn();
			await act(async () => {
				root = hydrateRoot(container, createElement(PWAInstallButton), { onRecoverableError });
			});

			expect(container.innerHTML).toBe("");
			expect(onRecoverableError).not.toHaveBeenCalled();
		});

		it.each(["accepted", "dismissed"] as const)("hides the button after the prompt is %s", async (outcome) => {
			root = createRoot(container);
			await act(async () => root.render(createElement(PWAInstallButton)));

			const prompt = vi.fn().mockResolvedValue(undefined);
			const installEvent = Object.assign(new browser.Event("beforeinstallprompt", { cancelable: true }), {
				prompt,
				userChoice: Promise.resolve({ outcome })
			});
			await act(async () => {
				browser.dispatchEvent(installEvent);
			});

			expect(installEvent.defaultPrevented).toBe(true);
			expect(container.querySelector("button")?.textContent).toBe("Install App");

			await act(async () => container.querySelector("button")?.click());

			expect(prompt).toHaveBeenCalledOnce();
			expect(container.innerHTML).toBe("");
		});

		it("hides the button when the app is installed through the browser", async () => {
			root = createRoot(container);
			await act(async () => root.render(createElement(PWAInstallButton)));
			await act(async () => {
				browser.dispatchEvent(new browser.Event("beforeinstallprompt"));
			});

			expect(container.querySelector("button")?.textContent).toBe("Install App");

			await act(async () => {
				browser.dispatchEvent(new browser.Event("appinstalled"));
			});

			expect(container.innerHTML).toBe("");
		});
	});
});
