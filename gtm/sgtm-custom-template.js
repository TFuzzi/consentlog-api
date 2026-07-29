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
 *     den (neuen) Gesamtzustand. consentChanged wird von diesem Template
 *     bewusst NICHT ausgelesen/benoetigt (und ist beim Event
 *     "seite_aufgerufen" auch gar nicht vorhanden) - die Frage "hat sich
 *     etwas geaendert?" beantwortet stattdessen die serverseitige
 *     Dedupe-Logik in consentlog-api (siehe src/server.js) durch Vergleich
 *     mit dem zuletzt gespeicherten Zustand zur selben consent_id.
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
 * WICHTIG - send_http verlangt zwingend HTTPS UND Standard-Port 443: Die
 * sGTM-Berechtigung fuer ausgehende Requests (send_http, noetig fuer
 * sendHttpRequest) laesst laut Google-Doku *ausschliesslich* HTTPS-URLs zu
 * ("To ensure a secure connection, only secure (HTTPS) URLs are permitted").
 * In der Praxis hat sich zusaetzlich gezeigt, dass auch mit der Einstellung
 * "Beliebige HTTPS-URL" URLs mit einem NICHT-Standard-Port (getestet:
 * :11443/:12443) mit "Prohibited URL" abgelehnt werden - vermutlich ein
 * SSRF-Schutz der Plattform. Es funktioniert nur mit dem Standard-HTTPS-Port
 * 443 (also ohne Port-Angabe in der URL). consentApiUrl und keycloakTokenUrl
 * laufen deshalb ueber einen HTTPS-Reverse-Proxy auf Port 443, analog zu
 * Matomo/sGTM selbst (siehe Matomo_Docker_NAS_Doku.md /
 * GTM-Server-Side-QNAP-Anleitung.md), nur eben mit echtem Port 443 statt
 * eigenen Ports wie 9443/10443:
 *   - https://consentlog.feixiq.de/api/consent  -> Reverse-Proxy (Port 443) -> 192.168.2.68:8091
 *   - https://auth.feixiq.de/realms/zisterne/... -> Reverse-Proxy (Port 443) -> 192.168.2.68:8081 (Keycloak)
 * Dafuer war eine einmalige, bis dahin ungenutzte Portfreigabe WAN 443 -> NAS
 * 443 am Router noetig (andere Dienste liefen bisher nur ueber eigene Ports).
 * KC_HOSTNAME von Keycloak selbst bleibt dabei unveraendert
 * (http://192.168.2.68:8081) - der Reverse-Proxy ist nur ein zusaetzlicher,
 * rein technischer HTTPS-Zugang fuer diesen einen sGTM-Aufruf und aendert
 * nichts an bestehenden Tokens/iss-Werten fuer die anderen Apps.
 *
 * Hinweis zum Testen per curl/Invoke-RestMethod: Von der NAS selbst (SSH-
 * Session) gegen die eigene oeffentliche Domain zu testen, kann an NAT-
 * Hairpinning des Routers scheitern (Verbindung haengt, ohne Fehler oder
 * Antwort) - von einem anderen Geraet im selben Netz (z. B. dem eigenen PC)
 * aus testen.
 *
 * Einrichtung im sGTM-Container:
 * 1. Tags -> Neu -> "Custom Template erstellen" (bzw. bestehendes Custom-
 *    Template-Tag anlegen).
 * 2. Im Tab "Berechtigungen" freigeben:
 *      - send_http_request mit den zwei HTTPS-URL-Mustern oben (Host UND
 *        Pfad muessen angegeben werden, reine Domain reicht dem
 *        Berechtigungs-Editor nicht - z. B. "https://consentlog.feixiq.de/api/consent"
 *        und "https://auth.feixiq.de/realms/zisterne/protocol/openid-connect/token")
 *      - logging (fuer Debugging)
 *      - read_event_data
 * 3. Im Tab "Felder" folgende Template-Parameter anlegen (Typ: Text, bzw.
 *    "geheim" fuer das Secret), damit sie unten als data.<name> ansprechbar
 *    sind:
 *      - consentApiUrl        https://consentlog.feixiq.de/api/consent
 *      - keycloakTokenUrl      https://auth.feixiq.de/realms/zisterne/protocol/openid-connect/token
 *      - keycloakClientId      consentlog-ingest
 *      - keycloakClientSecret  (als "geheimes" Feld markieren)
 *      - keycloakAudience      consentlog-api (optional, falls der Scope explizit gesetzt werden muss)
 * 4. Trigger: ZWEI Custom-Event-Trigger auf dieses eine Tag legen (mehrere
 *    Trigger an einem Tag wirken wie ODER-verknuepft):
 *      - Custom Event, Eventname gleich "seite_aufgerufen"
 *      - Custom Event, Eventname gleich "consent_update"
 *
 * Hinweis zur sendHttpRequest-API: Anders als in einer frueheren Version
 * dieser Datei nimmt sendHttpRequest KEINEN Callback als Parameter, sondern
 * gibt direkt ein Promise zurueck: sendHttpRequest(url, options, body). Die
 * fruehere Callback-Variante war schlicht falsch verwendet (Node-Gewohnheit)
 * und fuehrte vermutlich zu der kryptischen "Prohibited URL"-Meldung, weil
 * der Callback an der falschen Positions-Stelle (statt "options") ankam.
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

// Kleiner Helfer, um eine abgelehnte Promise zu erzeugen, ohne "throw"
// (bzw. try/catch) zu benutzen - beides von Sandboxed JS nicht unterstuetzt.
function rejected(message) {
  return Promise.create((resolve, reject) => {
    reject(message);
  });
}

function fetchKeycloakToken() {
  const body =
    "grant_type=client_credentials" +
    "&client_id=" + encodeUriComponent(data.keycloakClientId) +
    "&client_secret=" + encodeUriComponent(data.keycloakClientSecret) +
    (data.keycloakAudience ? "&audience=" + encodeUriComponent(data.keycloakAudience) : "");

  log("consentlog tag: rufe keycloakTokenUrl auf: " + data.keycloakTokenUrl);

  return sendHttpRequest(
    data.keycloakTokenUrl,
    {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      method: "POST",
    },
    body
  ).then((result) => {
    if (result.statusCode >= 200 && result.statusCode < 300) {
      return JSON.parse(result.body).access_token;
    }
    return rejected("[keycloakTokenUrl] Request fehlgeschlagen: " + result.statusCode + " " + result.body);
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

  log("consentlog tag: rufe consentApiUrl auf: " + data.consentApiUrl);

  return sendHttpRequest(
    data.consentApiUrl,
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + accessToken,
      },
      method: "POST",
    },
    JSON.stringify(payload)
  ).then((result) => {
    if (result.statusCode >= 200 && result.statusCode < 300) {
      return result.statusCode;
    }
    return rejected("[consentApiUrl] Request fehlgeschlagen: Status " + result.statusCode);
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
