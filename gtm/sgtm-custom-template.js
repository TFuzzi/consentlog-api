/**
 * sGTM: Sandboxed-JS-Code fuer ein Custom-Template (Tag-Typ), das die vom
 * Web-Container weitergereichten Consent-Events (event name
 * "consent_log_event", siehe web-datalayer-snippet.js) an die eigene
 * NAS-API weiterleitet - anstatt an CookieYes' Cloud.
 *
 * Einrichtung im sGTM-Container:
 * 1. Tags -> Neu -> "Custom Template erstellen" (bzw. bestehendes Custom-
 *    Template-Tag anlegen).
 * 2. Im Tab "Berechtigungen" freigeben: send_http_request (Ziel-Domain der
 *    NAS-API bzw. des Keycloak-Hosts), get_remote_address, read_request
 *    (fuer den User-Agent-Header), logging (fuer Debugging), read_event_data.
 * 3. Im Tab "Felder" folgende Template-Parameter anlegen (Typ: Text, bzw.
 *    Checkbox), damit sie unten als data.<name> ansprechbar sind:
 *      - consentApiUrl        (z. B. https://consentlog.internal/api/consent)
 *      - keycloakTokenUrl      (z. B. https://keycloak.internal/realms/<realm>/protocol/openid-connect/token)
 *      - keycloakClientId      (z. B. consentlog-ingest)
 *      - keycloakClientSecret  (als "geheimes" Feld markieren)
 *      - keycloakAudience      (optional, falls der Scope explizit gesetzt werden muss)
 * 4. Trigger: Custom Event, Eventname gleich "consent_log_event"
 *    (das GA4-Event aus dem Web-Container erzeugt im Server-Container ein
 *    entsprechendes Event mit denselben Event-Parametern).
 *
 * Hinweis zur Netzwerk-Topologie: Wenn der sGTM-Container im selben
 * (internen) Netzwerk wie die NAS laeuft, kann consentApiUrl auf die interne
 * Adresse zeigen und muss nicht ueber das offene Internet erreichbar sein.
 */

const sendHttpRequest = require("sendHttpRequest");
const getAllEventData = require("getAllEventData");
const getRemoteAddress = require("getRemoteAddress");
const getRequestHeader = require("getRequestHeader");
const JSON = require("JSON");
const log = require("logToConsole");
const makeInteger = require("makeInteger");
const Promise = require("Promise");

const eventData = getAllEventData();

function toBool(v) {
  if (v === undefined || v === null) return undefined;
  return v === true || v === "true" || v === 1 || v === "1";
}

function fetchKeycloakToken() {
  return new Promise((resolve, reject) => {
    const body =
      "grant_type=client_credentials" +
      "&client_id=" + encodeUriComponent(data.keycloakClientId) +
      "&client_secret=" + encodeUriComponent(data.keycloakClientSecret) +
      (data.keycloakAudience ? "&audience=" + encodeUriComponent(data.keycloakAudience) : "");

    sendHttpRequest(
      data.keycloakTokenUrl,
      (statusCode, headers, tokenBody) => {
        if (statusCode >= 200 && statusCode < 300) {
          const parsed = JSON.parse(tokenBody);
          resolve(parsed.access_token);
        } else {
          reject("Keycloak-Token-Request fehlgeschlagen: " + statusCode + " " + tokenBody);
        }
      },
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        method: "POST",
      },
      body
    );
  });
}

function encodeUriComponent(str) {
  return require("encodeUriComponent")(str);
}

function sendConsentEvent(accessToken) {
  const payload = {
    consent_id: eventData.consent_id,
    event_type: eventData.consent_log_type, // "init" | "update"
    active_law: eventData.active_law,
    language_code: eventData.language_code,
    page_url: eventData.page_location,
    client_ip: getRemoteAddress(),
    // getRequestHeader liest aus dem urspruenglichen, vom Browser der
    // Besucherin/des Besuchers gesendeten Request an den sGTM-Container -
    // nicht aus dem eigenen ausgehenden sendHttpRequest-Aufruf weiter unten.
    user_agent: getRequestHeader("user-agent"),
    categories: {
      necessary: toBool(eventData.consent_necessary),
      functional: toBool(eventData.consent_functional),
      analytics: toBool(eventData.consent_analytics),
      performance: toBool(eventData.consent_performance),
      advertisement: toBool(eventData.consent_advertisement),
    },
  };

  return new Promise((resolve, reject) => {
    sendHttpRequest(
      data.consentApiUrl,
      (statusCode) => {
        if (statusCode >= 200 && statusCode < 300) {
          resolve(statusCode);
        } else {
          reject("consentlog-api antwortete mit Status " + statusCode);
        }
      },
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + accessToken,
        },
        method: "POST",
      },
      JSON.stringify(payload)
    );
  });
}

fetchKeycloakToken()
  .then(sendConsentEvent)
  .then(() => {
    data.gtmOnSuccess();
  })
  .catch((err) => {
    log("consentlog tag error: " + err);
    // Bewusst trotzdem als Erfolg quittieren, damit ein kurzzeitig nicht
    // erreichbarer Logging-Endpunkt nicht die uebrige Tag-Verarbeitung im
    // Server-Container blockiert. Fehler landen im sGTM-Preview-/Debug-Log.
    data.gtmOnSuccess();
  });
