import { toast } from "sonner";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(import("@/hooks/use-media-query"), () => ({ useMediaQuery: vi.fn() }));

describe("UpdateModal", () => {
	let root: Root;
	let browser: Window;
	let container: HTMLDivElement;

	beforeAll(() => {
		browser = new Window();
	});

	beforeEach(() => {
		vi.mocked(useMediaQuery).mockReturnValue(true);
		vi.stubGlobal("window", browser);
		vi.stubGlobal("document", browser.document);
		vi.stubGlobal("Element", browser.Element);
		vi.stubGlobal("EventTarget", browser.EventTarget);
		vi.stubGlobal("HTMLElement", browser.HTMLElement);
		vi.stubGlobal("Node", browser.Node);
		vi.stubGlobal("NodeFilter", browser.NodeFilter);
		vi.stubGlobal("CustomEvent", browser.CustomEvent);
		vi.stubGlobal("MutationObserver", browser.MutationObserver);
		vi.stubGlobal("getComputedStyle", browser.getComputedStyle.bind(browser));
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		container.remove();
	});

	afterAll(async () => {
		await browser.happyDOM.close();
	});

	const defaultInfo = {
		version: "1.40.0",
		tagName: "v1.40.0",
		changelog: "Update notes",
		publishedAt: "2026-11-24"
	};

	const renderModal = async (options: { info?: typeof defaultInfo; onUpdate?: () => Promise<void> } = {}) => {
		const { default: UpdateModal } = await import("@/components/utils/update-modal");
		const onIgnore = vi.fn();

		await act(async () =>
			root.render(
				createElement(UpdateModal, {
					open: true,
					updateInfo: options.info ?? defaultInfo,
					onUpdate: options.onUpdate ?? (async () => {}),
					onIgnore
				})
			)
		);
		return onIgnore;
	};

	const clickAction = async (label: string) => {
		const button = Array.from(document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")).find(
			(item) => item.textContent === label
		);
		expect(button).toBeDefined();
		await act(async () => button?.click());
	};

	it.each([true, false])("offers Ignore and Update as the only dismissal choices (desktop: %s)", async (desktop) => {
		vi.mocked(useMediaQuery).mockReturnValue(desktop);
		vi.spyOn(toast, "info").mockReturnValue("ignored");
		const onIgnore = await renderModal();

		expect(document.body.textContent).toContain("Update Available");
		expect(Array.from(document.querySelectorAll("[role=dialog] button"), (button) => button.textContent)).toEqual([
			"Ignore",
			"Update"
		]);

		await act(async () => {
			browser.document.dispatchEvent(
				new browser.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
			);
		});
		expect(onIgnore).not.toHaveBeenCalled();

		await clickAction("Ignore");
		expect(onIgnore).toHaveBeenCalledOnce();
	});

	it.each([true, false])("can expand and collapse the release notes (desktop: %s)", async (desktop) => {
		vi.mocked(useMediaQuery).mockReturnValue(desktop);
		await renderModal({ info: { ...defaultInfo, version: "v1.40.0", changelog: "First\nSecond\nThird\nFourth" } });

		expect(document.body.textContent).not.toContain("Fourth");
		await clickAction("Show More");
		expect(document.body.textContent).toContain("Fourth");
		await clickAction("Show Less");
		expect(document.body.textContent).not.toContain("Fourth");
	});

	it("restores the update actions after an error", async () => {
		vi.spyOn(toast, "error").mockReturnValue("error");
		await renderModal({ info: { ...defaultInfo, publishedAt: "" }, onUpdate: vi.fn().mockRejectedValue(new Error()) });

		expect(document.body.textContent).toContain("Unknown date");
		await clickAction("Update");
		expect(toast.error).toHaveBeenCalledWith("Update Failed", expect.anything());
		expect(document.querySelector<HTMLButtonElement>("[role=dialog] button")?.disabled).toBe(false);
	});

	it("applies the update when Update is chosen", async () => {
		vi.spyOn(toast, "success").mockReturnValue("applied");
		vi.mocked(useMediaQuery).mockReturnValue(false);
		const onUpdate = vi.fn().mockResolvedValue(undefined);
		await renderModal({ onUpdate });

		await clickAction("Update");
		expect(onUpdate).toHaveBeenCalledOnce();
		expect(document.body.textContent).toContain("Updating...");
	});
});
