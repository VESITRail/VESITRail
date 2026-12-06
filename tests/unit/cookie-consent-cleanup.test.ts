import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(import("posthog-js"), () => ({}));

describe("legacy cookie consent cleanup", () => {
	let storage: Map<string, string>;
	let cookies: Map<string, string>;

	beforeEach(() => {
		vi.resetModules();
		vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", undefined);

		storage = new Map([["theme", "dark"]]);
		cookies = new Map([["session_token", "active"]]);

		vi.stubGlobal("window", {});
		vi.stubGlobal("localStorage", { removeItem: (key: string) => storage.delete(key) });
		vi.stubGlobal("document", {
			set cookie(value: string) {
				const [entry, ...attributes] = value.split(";").map((part) => part.trim().toLowerCase());
				if (attributes.includes("path=/") && attributes.includes("max-age=0")) {
					cookies.delete(entry.split("=")[0]);
				}
			}
		});
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it.each(['{"version":"1.0"}', "", "invalid JSON"])(
		"removes a legacy stored value of %j and preserves other browser data",
		async (value) => {
			storage.set("cookie_consent", value);
			cookies.set("cookie_consent", "true");

			await import("@/../instrumentation-client");

			expect(Object.fromEntries(storage)).toEqual({ theme: "dark" });
			expect(Object.fromEntries(cookies)).toEqual({ session_token: "active" });
		}
	);

	it("leaves other browser data intact when there are no legacy entries", async () => {
		await import("@/../instrumentation-client");

		expect(Object.fromEntries(storage)).toEqual({ theme: "dark" });
		expect(Object.fromEntries(cookies)).toEqual({ session_token: "active" });
	});

	it("expires the cookie when local storage is blocked", async () => {
		cookies.set("cookie_consent", "true");
		vi.stubGlobal("localStorage", {
			removeItem() {
				throw new DOMException("Storage blocked", "SecurityError");
			}
		});

		await import("@/../instrumentation-client");

		expect(Object.fromEntries(cookies)).toEqual({ session_token: "active" });
	});

	it("removes the local entry when cookie access is blocked", async () => {
		storage.set("cookie_consent", "legacy");
		vi.stubGlobal("document", {
			set cookie(_value: string) {
				throw new DOMException("Cookies blocked", "SecurityError");
			}
		});

		await import("@/../instrumentation-client");

		expect(Object.fromEntries(storage)).toEqual({ theme: "dark" });
	});
});
