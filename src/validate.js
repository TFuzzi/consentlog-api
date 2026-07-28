const ALLOWED_EVENT_TYPES = ["init", "update"];
const CATEGORY_KEYS = [
  "necessary",
  "functional",
  "analytics",
  "performance",
  "advertisement",
];

/**
 * Prueft das vom sGTM-Tag gesendete Consent-Event-Payload.
 * Erwartete Form:
 * {
 *   consent_id: string,
 *   event_type: "init" | "update",
 *   active_law?: string,
 *   language_code?: string,
 *   page_url?: string,
 *   user_agent?: string,
 *   categories?: { necessary?: bool, functional?: bool, analytics?: bool, performance?: bool, advertisement?: bool }
 * }
 */
function validateConsentPayload(body) {
  const errors = [];

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, errors: ["Body fehlt oder ist kein Objekt"] };
  }
  if (!body.consent_id || typeof body.consent_id !== "string") {
    errors.push("consent_id fehlt oder ist kein String");
  }
  if (!ALLOWED_EVENT_TYPES.includes(body.event_type)) {
    errors.push('event_type muss "init" oder "update" sein');
  }
  if (body.user_agent !== undefined && typeof body.user_agent !== "string") {
    errors.push("user_agent muss ein String sein");
  }
  if (body.categories !== undefined) {
    if (typeof body.categories !== "object" || Array.isArray(body.categories)) {
      errors.push("categories muss ein Objekt sein");
    } else {
      for (const key of Object.keys(body.categories)) {
        if (!CATEGORY_KEYS.includes(key)) {
          errors.push(`Unbekannte Kategorie: ${key}`);
        } else if (typeof body.categories[key] !== "boolean") {
          errors.push(`categories.${key} muss ein Boolean sein`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

module.exports = { validateConsentPayload, CATEGORY_KEYS, ALLOWED_EVENT_TYPES };
