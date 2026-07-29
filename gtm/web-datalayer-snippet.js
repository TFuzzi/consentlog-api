/**
 * NICHT MEHR BENOETIGT bei feixiq.de - hier nur als Referenz/Fallback
 * belassen.
 *
 * Ursprünglich als Vorschlag gedacht, falls noch kein eigenes Consent-Event
 * im Web-Tag-Manager existiert. Bei feixiq.de ist das aber bereits anders
 * geloest: Die Consent-Daten haengen dort schon produktiv an den ohnehin
 * vorhandenen Events "seite_aufgerufen" (jeder Seitenaufruf) und
 * "consent_update" (bei Aenderungen), inkl. IP und User-Agent. Der
 * Server-GTM-Tag (gtm/sgtm-custom-template.js) liest die Consent-Daten daher
 * direkt aus eventData.consentData dieser beiden Events - ein zusaetzliches
 * "consent_log_event" per Custom-HTML-Tag ist nicht noetig.
 *
 * Der Code unten bleibt nur fuer den Fall stehen, dass eine andere Seite
 * (ohne bestehendes Consent-Tracking im Web-Tag-Manager) dasselbe Muster
 * braeuchte.
 *
 * --- Urspruengliche Beschreibung ---
 * Web-GTM: Custom-HTML-Tag, Trigger "Consent Initialization - All Pages"
 * (feuert vor allen anderen Tags, unabhaengig vom Consent-Status selbst).
 *
 * Hoert auf die beiden CookieYes-JS-Events und schiebt daraus ein
 * einheitliches Event "consent_log_event" in den dataLayer. Ein GA4-Event-Tag
 * (Trigger: Custom Event "consent_log_event") schickt das anschliessend an
 * den bereits vorhandenen sGTM-Container weiter (gleicher Transport-Weg wie
 * die uebrigen GA4-Hits).
 *
 * Wichtig: Diese Events feuern rein clientseitig im Browser der Besucherin/
 * des Besuchers - unabhaengig davon, ob CookieYes' eigenes Cloud-"Consent Log"
 * (Advanced Settings) aktiviert ist oder nicht. Das Cloud-Feature bitte
 * deaktiviert lassen, wenn die CookieYes-Cloud (Nicht-EU) vermieden werden
 * soll - dieses Skript sendet ausschliesslich in den eigenen sGTM-Container.
 */
(function () {
  window.dataLayer = window.dataLayer || [];

  function pushConsentEvent(type, detail) {
    window.dataLayer.push({
      event: "consent_log_event",
      consent_log_type: type, // "init" | "update"
      consent_id: detail.consentID,
      active_law: detail.activeLaw,
      language_code: detail.languageCode,
      consent_necessary: detail.categories ? detail.categories.necessary : undefined,
      consent_functional: detail.categories ? detail.categories.functional : undefined,
      consent_analytics: detail.categories ? detail.categories.analytics : undefined,
      consent_performance: detail.categories ? detail.categories.performance : undefined,
      consent_advertisement: detail.categories ? detail.categories.advertisement : undefined,
    });
  }

  // Initialzustand beim Laden des Banners (enthaelt bereits consentID + categories)
  document.addEventListener("cookieyes_banner_load", function (eventData) {
    pushConsentEvent("init", eventData.detail || {});
  });

  // Aenderungen durch Nutzerinteraktion. Das Event selbst liefert nur
  // accepted[]/rejected[] - fuer consentID/activeLaw/languageCode wird
  // zusaetzlich getCkyConsent() abgefragt, falls verfuegbar.
  document.addEventListener("cookieyes_consent_update", function (eventData) {
    var full = typeof window.getCkyConsent === "function" ? window.getCkyConsent() : null;
    var detail = full || {};
    if (!detail.categories && eventData.detail) {
      // Fallback, falls getCkyConsent() aus irgendeinem Grund nicht verfuegbar ist:
      // aus accepted[]/rejected[] ein categories-Objekt zusammenbauen.
      var accepted = eventData.detail.accepted || [];
      detail.categories = {
        necessary: accepted.includes("necessary"),
        functional: accepted.includes("functional"),
        analytics: accepted.includes("analytics"),
        performance: accepted.includes("performance"),
        advertisement: accepted.includes("advertisement"),
      };
    }
    pushConsentEvent("update", detail);
  });
})();
