/**
 * sGTM: Sandboxed-JS-Code fuer ein Custom-Template (Tag-Typ), das die
 * Consent-Daten aus den bestehenden Matomo-Tag-Manager-Events an die eigene
 * NAS-API weiterleitet - anstatt an CookieYes' Cloud.
 *
 * Datenquelle (bei feixiq.de bereits produktiv so umgesetzt, kein separates
 * "init"-Event noetig): Zwei bestehende Events kommen im Server-Container an:
 *   - "seite_aufgerufen" (jeder Seitenaufruf) - eventData.consentData enthaelt
 *     immer den aktuell gueltigen Consent-Snapshot, z. B.:
 *       { consentid: "...", consent: "yes", necessary: "yes", functional: "no",
 *         analytics: "no", performance: "no", advertisement: "yes" }
 *     (Werte als String "yes"/"no", nicht als Boolean!)
 *   - "consent_update" (nur bei tatsaechlicher Aenderung durch die Besucherin/
 *     den Besucher) - enthaelt zusaetzlich eventData.consentChanged (welche
 *     Kategorien sich geaendert haben); eventData.consentData zeigt auch hier
 *     den (neuen) Gesamtzustand.
 * In beiden Events stehen ausserdem direkt eventData.user_agent,
 * eventData.ip_override (echte Besucher-IP) und eventData.page_location zur
 * Verfuegung - kein get_remote_address/read_request in den Berechtigungen
 * noetig.
 *
 * Ob daraus wirklich ein neuer Log-Eintrag wird (erster Kontakt = "init",
 * echte Aenderung = "update", unveraendert bei wiederholten Seitenaufrufen =
 * kein neuer Eintrag), entscheidet die consentlog-api serverseitig per
 * Vergleich mit dem letzten gespeicherten Zustand zur selben consent_id
 * (siehe src/server.js) - dieses Tag schickt bei jedem Aufruf einfach den
 * aktuellen Snapshot, ohne selbst zu wissen, ob sich etwas geaendert hat.
 *
 * Einrichtung im sGTM-Container:
 * 1. Tags -> Neu -> "Custom Template erstellen" (bzw. bestehendes Custom-
 *    Template-Tag anlegen).
 * 2. Im Tab "Berechtigungen" freigeben: send_http_request (Ziel-Domain der
 *    NAS-API bzw. des Keycloak-Hosts), logging (fuer Debugging),
 *    read_event_data.
 * 3. Im Tab "Felder" folgende Template-Parameter anlegen (Typ: Text, bzw.
 *    "geheim" fuer das Secret), damit sie unten als data.<name> ansprechbar
 *    sind:
 *      - consentApiUrl        (z. B. https://consentlog.internal/api/consent)
 *      - keycloakTokenUrl      (z. B. http://192.168.2.68:8081/realms/zisterne/protocol/openid-connect/token)
 *      - keycloakClientId      (z. B. consentlog-ingest)
 *      - keycloakClientSecret  (als "geheimes" Feld markieren)
 *      - keycloakAudience      (optional, falls der Scope explizit gesetzt werden muss)
 * 4. Trigger: ZWEI Custom-Event-Trigger auf dieses eine Tag legen (mehrere
 *    Trigger an einem Tag wirken wie ODER-verknuepft):
 *      - Custom Event, Eventname gleich "seite_aufgerufen"
 *      - Custom Event, Eventname gleich "consent_update"
 *
 * Hinweis zur Netzwerk-Topologie: Wenn der sGTM-Container im selben
 * (internen) Netzwerk wie die NAS laeuft, kann consentApiUrl auf die interne
 * Adresse zeigen und muss nicht ueber das offene Internet erreichbar sein.
 */

const sendHttpRequest = require("sendHttpRequest");
const getAllEventData = require("getAllEventData");
const JSON = require("JSON");
const log = require("logToConsole");
const Promise = require("Promise");

const eventData = getAllEventData();
const consentData = eventData.consentData || {};

// consentData-Werte kommen als String "yes"/"no" (CookieYes-Format), nicht
// als Boolean - toBool() deckt trotzdem auch true/false/1/0 ab, falls sich
// das Format spaeter mal aendert.
function toBool(v) {
  if (v === undefined || v === null) return undefined;
  if (v === true || v === "true" || v === 1 || v === "1" || v === "yes") return true;
  if (v === false || v === "false" || v === 0 || v === "0" || v === "no") return false;
  return undefined;
}

function encodeUriComponent(str) {
  return require("encodeUriComponent")(str);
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

function sendConsentEvent(accessToken) {
  // "consentid" bewusst kleingeschrieben - so liefert es das bestehende
  // Consent-Tracking im consentData-Objekt.
  const payload = {
    consent_id: consentData.consentid,
    page_url: eventData.page_location,
    user_agent: eventData.user_agent,
    client_ip: eventData.ip_override,
    categories: {
      necessary: toBool(consentData.necessary),
      functional: toBool(consentData.functional),
      analytics: toBool(consentData.analytics),
      performance: toBool(consentData.performance),
      advertisement: toBool(consentData.advertisement),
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

if (!consentData.consentid) {
  // Kein Consent-Datensatz in diesem Event (sollte bei den beiden oben
  // beschriebenen Triggern eigentlich nicht vorkommen) - nichts zu tun.
  log("consentlog tag: kein consentData.consentid im Event, ueberspringe.");
  data.gtmOnSuccess();
} else {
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
}
