const LEGACY_CONSENT_KEY = "cookie_consent";

export function clearLegacyCookieConsent() {
	try {
		localStorage.removeItem(LEGACY_CONSENT_KEY);
	} catch {
		// Browser settings can block local storage independently of cookies.
	}

	try {
		document.cookie = `${LEGACY_CONSENT_KEY}=; Path=/; Max-Age=0; SameSite=Lax`;
	} catch {
		// Browser settings can also block cookie writes.
	}
}
