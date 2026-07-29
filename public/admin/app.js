/**
 * Such-Seite fuer Auskunftsanfragen (siehe README "Interaktive Such-Seite").
 * Bewusst ohne externe Bibliothek (kein keycloak-js von einem CDN) - reines
 * OAuth2 Authorization-Code-Flow mit PKCE per fetch(), damit die Seite ohne
 * externe Abhaengigkeiten funktioniert und nicht an eine bestimmte
 * keycloak-js-Version gebunden ist.
 *
 * Sicherheit: Diese Seite selbst ist oeffentlich ausgeliefert (nur HTML/JS,
 * keine Daten). Der eigentliche Schutz laeuft ueber den Keycloak-Login (nur
 * echte Zisterne-Realm-Nutzer bekommen ein Token) UND die serverseitige
 * viewerRoleMiddleware in server.js (nur Nutzer mit der Rolle
 * KEYCLOAK_VIEWER_ROLE koennen die Consent-Endpunkte tatsaechlich abrufen).
 * Ein Login allein reicht also nicht aus, um Daten zu sehen.
 *
 * WICHTIG - zwei verschiedene Keycloak-Basis-URLs, bewusst getrennt:
 * KC_HOSTNAME von Keycloak selbst ist fest auf die interne LAN-Adresse
 * (http://192.168.2.68:8081) eingestellt (siehe Stolperfallen-Tabelle) und
 * bleibt das auch - eine Aenderung wuerde den Token-Issuer fuer alle anderen
 * Apps im Zisterne-Stack veraendern. Dadurch baut Keycloak JEDE Seite/jeden
 * Redirect innerhalb des interaktiven Login-Formulars (mehrere Schritte mit
 * Session-Cookie) IMMER mit dieser internen Adresse, unabhaengig davon, ueber
 * welchen Weg der erste Request ankam. Wuerde man den Login stattdessen ueber
 * https://auth.feixiq.de starten, landet das Session-Cookie auf der falschen
 * Origin (auth.feixiq.de vs. 192.168.2.68:8081) und Keycloak zeigt "Restart
 * login cookie not found". Deshalb:
 *   - keycloakBrowserLoginUrl (http://192.168.2.68:8081): NUR fuer die
 *     Browser-Navigation zu /auth und /logout - normale Seitenwechsel ohne
 *     fetch(), daher kein Problem mit Mixed Content, funktioniert aber nur
 *     aus dem heimischen LAN/VPN heraus (die IP ist von aussen nicht
 *     erreichbar).
 *   - keycloakBaseUrl (https://auth.feixiq.de): fuer den Token-Austausch
 *     (/token per fetch, Code-Austausch + Refresh) - kein Redirect, keine
 *     Cookie-Abhaengigkeit, funktioniert wie beim sGTM-Client bereits
 *     bewiesen ueber den Reverse-Proxy, und MUSS HTTPS sein (fetch von einer
 *     HTTPS-Seite gegen eine HTTP-URL wird als Mixed Content geblockt).
 */
(function () {
  "use strict";

  const config = window.CONSENTLOG_UI_CONFIG || {};
  const KEYCLOAK_BASE_URL = config.keycloakBaseUrl;
  const KEYCLOAK_BROWSER_LOGIN_URL = config.keycloakBrowserLoginUrl || config.keycloakBaseUrl;
  const KEYCLOAK_REALM = config.keycloakRealm;
  const CLIENT_ID = config.keycloakUiClientId;
  const REDIRECT_URI = window.location.origin + window.location.pathname;

  const SS_VERIFIER = "consentlog_pkce_verifier";
  const SS_STATE = "consentlog_oauth_state";
  const SS_TOKEN = "consentlog_access_token";
  const SS_REFRESH = "consentlog_refresh_token";
  const SS_EXPIRES = "consentlog_token_expires_at";

  // /auth und /logout sind normale Browser-Redirects (mehrschrittiges
  // Login-Formular mit Session-Cookie) - MUESSEN auf derselben Origin
  // bleiben, die Keycloak selbst (KC_HOSTNAME) fuer diese Seiten verwendet.
  function authEndpoint() {
    return KEYCLOAK_BROWSER_LOGIN_URL + "/realms/" + encodeURIComponent(KEYCLOAK_REALM) + "/protocol/openid-connect/auth";
  }
  function logoutEndpoint() {
    return KEYCLOAK_BROWSER_LOGIN_URL + "/realms/" + encodeURIComponent(KEYCLOAK_REALM) + "/protocol/openid-connect/logout";
  }
  // /token ist ein einfacher fetch()-POST ohne Cookie-Abhaengigkeit - laeuft
  // ueber den HTTPS-Reverse-Proxy, damit kein Mixed-Content-Block greift.
  function tokenEndpoint() {
    return KEYCLOAK_BASE_URL + "/realms/" + encodeURIComponent(KEYCLOAK_REALM) + "/protocol/openid-connect/token";
  }

  function randomString(length) {
    const arr = new Uint8Array(length);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => ("0" + b.toString(16)).slice(-2)).join("").slice(0, length);
  }

  function base64UrlEncode(buffer) {
    const bytes = new Uint8Array(buffer);
    let str = "";
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function sha256(input) {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return base64UrlEncode(digest);
  }

  function setStatus(text) {
    const el = document.getElementById("status");
    if (el) el.textContent = text || "";
  }

  function showLoginScreen() {
    document.getElementById("login-screen").hidden = false;
    document.getElementById("app-screen").hidden = true;
  }

  function showAppScreen(username) {
    document.getElementById("login-screen").hidden = true;
    document.getElementById("app-screen").hidden = false;
    document.getElementById("user-label").textContent = username ? username + " " : "";
  }

  async function startLogin() {
    if (!KEYCLOAK_BASE_URL) {
      setStatus("Konfigurationsfehler: KEYCLOAK_BASE_URL ist auf dem Server nicht gesetzt.");
      return;
    }
    const verifier = randomString(64);
    const state = randomString(32);
    sessionStorage.setItem(SS_VERIFIER, verifier);
    sessionStorage.setItem(SS_STATE, state);
    const challenge = await sha256(verifier);
    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: "openid",
      state: state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    window.location.href = authEndpoint() + "?" + params.toString();
  }

  function storeTokens(data) {
    sessionStorage.setItem(SS_TOKEN, data.access_token);
    if (data.refresh_token) sessionStorage.setItem(SS_REFRESH, data.refresh_token);
    const expiresAt = Date.now() + (data.expires_in || 60) * 1000;
    sessionStorage.setItem(SS_EXPIRES, String(expiresAt));
  }

  async function exchangeCodeForToken(code) {
    const verifier = sessionStorage.getItem(SS_VERIFIER);
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      code: code,
      code_verifier: verifier || "",
    });
    const res = await fetch(tokenEndpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body,
    });
    if (!res.ok) throw new Error("Token-Austausch fehlgeschlagen (" + res.status + ")");
    storeTokens(await res.json());
  }

  async function refreshAccessToken() {
    const refresh = sessionStorage.getItem(SS_REFRESH);
    if (!refresh) return false;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: CLIENT_ID,
      refresh_token: refresh,
    });
    const res = await fetch(tokenEndpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body,
    });
    if (!res.ok) return false;
    storeTokens(await res.json());
    return true;
  }

  function getStoredToken() {
    return sessionStorage.getItem(SS_TOKEN);
  }

  function isTokenExpired() {
    const exp = Number(sessionStorage.getItem(SS_EXPIRES) || 0);
    return !exp || Date.now() > exp - 5000; // 5s Sicherheitspuffer
  }

  async function ensureValidToken() {
    if (getStoredToken() && !isTokenExpired()) return getStoredToken();
    if (await refreshAccessToken()) return getStoredToken();
    return null;
  }

  function decodeJwtPayload(token) {
    try {
      const payload = token.split(".")[1];
      const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
      return JSON.parse(decodeURIComponent(escape(json)));
    } catch (e) {
      return {};
    }
  }

  function clearSession() {
    sessionStorage.removeItem(SS_TOKEN);
    sessionStorage.removeItem(SS_REFRESH);
    sessionStorage.removeItem(SS_EXPIRES);
    sessionStorage.removeItem(SS_VERIFIER);
    sessionStorage.removeItem(SS_STATE);
  }

  function logout() {
    clearSession();
    const params = new URLSearchParams({ post_logout_redirect_uri: REDIRECT_URI, client_id: CLIENT_ID });
    window.location.href = logoutEndpoint() + "?" + params.toString();
  }

  async function handleRedirectCallback() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code) return;
    const expectedState = sessionStorage.getItem(SS_STATE);
    if (state !== expectedState) {
      throw new Error("Ungueltiger state-Parameter beim Login-Redirect - bitte erneut anmelden.");
    }
    await exchangeCodeForToken(code);
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  let lastConsentId = null;

  async function apiFetch(urlPath) {
    let token = await ensureValidToken();
    if (!token) {
      showLoginScreen();
      throw new Error("Nicht angemeldet.");
    }
    let res = await fetch(urlPath, { headers: { Authorization: "Bearer " + token } });
    if (res.status === 401) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        res = await fetch(urlPath, { headers: { Authorization: "Bearer " + getStoredToken() } });
      }
      if (res.status === 401) {
        clearSession();
        showLoginScreen();
        throw new Error("Sitzung abgelaufen - bitte erneut anmelden.");
      }
    }
    return res;
  }

  function renderResults(rows) {
    const resultsEl = document.getElementById("results");
    resultsEl.innerHTML = "";
    const table = document.createElement("table");
    const head = document.createElement("tr");
    ["Zeitpunkt", "Ereignis", "Land", "IP (pseudonymisiert)", "Kategorien", "Seite"].forEach((label) => {
      const th = document.createElement("th");
      th.textContent = label;
      head.appendChild(th);
    });
    table.appendChild(head);

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      const categories =
        ["necessary", "functional", "analytics", "performance", "advertisement"]
          .filter((key) => row["category_" + key])
          .join(", ") || "-";
      [
        row.received_at ? new Date(row.received_at).toLocaleString("de-DE") : "-",
        row.event_type || "-",
        row.country_code || "-",
        row.ip_pseudonymized || "-",
        categories,
        row.page_url || "-",
      ].forEach((value) => {
        const td = document.createElement("td");
        td.textContent = value;
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });

    resultsEl.appendChild(table);
  }

  async function onSearch(evt) {
    evt.preventDefault();
    const consentId = document.getElementById("consent-id-input").value.trim();
    const downloadBtn = document.getElementById("download-pdf");
    document.getElementById("results").innerHTML = "";
    downloadBtn.hidden = true;
    lastConsentId = null;
    if (!consentId) return;

    setStatus("Suche laeuft ...");
    try {
      const res = await apiFetch("/api/consent/" + encodeURIComponent(consentId));
      if (res.status === 403) {
        setStatus('Kein Zugriff: Deinem Konto fehlt die erforderliche Berechtigung fuer Consent-Daten.');
        return;
      }
      if (!res.ok) {
        setStatus("Fehler bei der Suche (Status " + res.status + ").");
        return;
      }
      const rows = await res.json();
      if (!rows.length) {
        setStatus("Keine Eintraege zu dieser Consent-ID gefunden.");
        return;
      }
      lastConsentId = consentId;
      renderResults(rows);
      downloadBtn.hidden = false;
      setStatus(rows.length + " Eintrag/Eintraege gefunden.");
    } catch (e) {
      setStatus(e.message);
    }
  }

  async function onDownloadPdf() {
    if (!lastConsentId) return;
    setStatus("PDF wird erzeugt ...");
    try {
      const res = await apiFetch("/api/consent/" + encodeURIComponent(lastConsentId) + "/proof");
      if (!res.ok) {
        setStatus("PDF konnte nicht geladen werden (Status " + res.status + ").");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "proof-of-consent-" + lastConsentId + ".pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus("PDF heruntergeladen.");
    } catch (e) {
      setStatus(e.message);
    }
  }

  async function init() {
    document.getElementById("login-button").addEventListener("click", startLogin);
    document.getElementById("logout-button").addEventListener("click", logout);
    document.getElementById("search-form").addEventListener("submit", onSearch);
    document.getElementById("download-pdf").addEventListener("click", onDownloadPdf);

    try {
      await handleRedirectCallback();
    } catch (e) {
      setStatus(e.message);
      showLoginScreen();
      return;
    }

    const token = await ensureValidToken();
    if (!token) {
      showLoginScreen();
      return;
    }
    const claims = decodeJwtPayload(token);
    showAppScreen(claims.preferred_username || claims.email || "");
  }

  init();
})();
