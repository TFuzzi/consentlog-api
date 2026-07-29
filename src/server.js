require("dotenv").config();
const path = require("path");
const express = require("express");

const { getPool, insertConsentEvent, findByConsentId, findLatestByConsentId } = require("./db");
const { lookupCountry, pseudonymizeIp } = require("./geo");
const { validateConsentPayload } = require("./validate");
const { renderProofOfConsentPdf } = require("./pdf");
const { verifyToken, requireRole } = require("./auth");

const CATEGORY_KEYS = ["necessary", "functional", "analytics", "performance", "advertisement"];

// Vergleicht den zuletzt gespeicherten Zustand (DB-Zeile) mit den
// eingehenden Kategorien. Boolean(...) normalisiert dabei 0/1/null/undefined
// einheitlich, egal ob der Wert aus der echten DB (TINYINT) oder aus dem
// Fake-Pool in den Tests kommt.
function categoriesEqual(previousRow, incomingCategories) {
  return CATEGORY_KEYS.every(
    (key) => Boolean(previousRow[`category_${key}`]) === Boolean(incomingCategories[key])
  );
}

function createApp({ pool } = {}) {
  const app = express();
  app.use(express.json());

  // AUTH_ENABLED=false nur fuer lokale Tests/Entwicklung ohne Keycloak.
  const authEnabled = process.env.AUTH_ENABLED !== "false";
  const authMiddleware = authEnabled ? verifyToken : (req, res, next) => next();

  // Zusaetzliche Rollen-Pruefung fuer die GET-Routen (Auskunftsanfrage +
  // interaktive Such-Seite unter /admin, siehe public/admin/app.js): ein
  // gueltiges Keycloak-Token allein reicht dafuer nicht - es muss die Rolle
  // KEYCLOAK_VIEWER_ROLE tragen. Sonst koennte jeder Nutzer der Zisterne-
  // Realm (z. B. ein Account fuer eine ganz andere App) Consent-/GDPR-Daten
  // abrufen, sobald sein Token nur die Audience "consentlog-api" hat.
  const viewerRole = process.env.KEYCLOAK_VIEWER_ROLE || "consentlog-viewer";
  const viewerRoleMiddleware = authEnabled ? requireRole(viewerRole) : (req, res, next) => next();

  const dbPool = pool || null; // wird bei Bedarf lazy per getPool() geholt

  app.get("/healthz", (req, res) => res.json({ ok: true }));

  // Wird vom sGTM-Custom-Template aufgerufen (siehe gtm/sgtm-custom-template.js).
  // Bekommt bei feixiq.de denselben Consent-Snapshot bei JEDEM Seitenaufruf
  // ("seite_aufgerufen") und zusaetzlich bei echten Aenderungen
  // ("consent_update") zugeschickt - event_type wird deshalb nicht vom
  // Client uebernommen, sondern hier serverseitig bestimmt:
  //   - kein vorheriger Eintrag zu dieser consent_id      -> "init"
  //   - Kategorien unterscheiden sich vom letzten Eintrag -> "update"
  //   - Kategorien unveraendert (typischer Seitenaufruf)  -> kein neuer
  //     Eintrag, nur die bestehende ID zurueckgeben (Dedupe)
  app.post("/api/consent", authMiddleware, async (req, res, next) => {
    try {
      const { valid, errors } = validateConsentPayload(req.body);
      if (!valid) return res.status(400).json({ errors });

      const b = req.body;
      const rawIp =
        b.client_ip || req.headers["x-forwarded-for"] || req.socket.remoteAddress;
      const country = lookupCountry(rawIp);
      const ipMasked = pseudonymizeIp(rawIp);
      const pool = dbPool || getPool();

      const categories = {
        necessary: b.categories?.necessary,
        functional: b.categories?.functional,
        analytics: b.categories?.analytics,
        performance: b.categories?.performance,
        advertisement: b.categories?.advertisement,
      };

      const previous = await findLatestByConsentId(pool, b.consent_id);
      if (previous && categoriesEqual(previous, categories)) {
        return res.status(200).json({ id: previous.id, event_type: previous.event_type, unchanged: true });
      }
      const eventType = previous ? "update" : "init";

      const id = await insertConsentEvent(pool, {
        consent_id: b.consent_id,
        event_type: eventType,
        active_law: b.active_law,
        language_code: b.language_code,
        country_code: country,
        ip_pseudonymized: ipMasked,
        user_agent: b.user_agent,
        category_necessary: categories.necessary,
        category_functional: categories.functional,
        category_analytics: categories.analytics,
        category_performance: categories.performance,
        category_advertisement: categories.advertisement,
        page_url: b.page_url,
        // client_ip im raw_payload NICHT im Klartext ablegen (Auskunfts-/
        // Proof-PDF-relevant, aber auch die Rohkopie muss pseudonymisiert
        // sein) - stattdessen dieselbe maskierte IP wie in ip_pseudonymized.
        raw_payload: JSON.stringify({ ...b, client_ip: ipMasked }),
      });

      res.status(201).json({ id, event_type: eventType });
    } catch (err) {
      next(err);
    }
  });

  // Fuer Auskunftsanfragen: alle Eintraege zu einer Consent-ID
  app.get("/api/consent/:consentId", authMiddleware, viewerRoleMiddleware, async (req, res, next) => {
    try {
      const rows = await findByConsentId(dbPool || getPool(), req.params.consentId);
      res.json(rows);
    } catch (err) {
      next(err);
    }
  });

  // Proof-of-Consent-PDF fuer den letzten Eintrag einer Consent-ID
  app.get("/api/consent/:consentId/proof", authMiddleware, viewerRoleMiddleware, async (req, res, next) => {
    try {
      const entry = await findLatestByConsentId(dbPool || getPool(), req.params.consentId);
      if (!entry) {
        return res.status(404).json({ error: "Keine Eintraege fuer diese consent_id" });
      }
      const pdf = await renderProofOfConsentPdf(entry);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="proof-of-consent-${req.params.consentId}.pdf"`
      );
      res.send(pdf);
    } catch (err) {
      next(err);
    }
  });

  // Interaktive Such-Seite fuer Auskunftsanfragen (Consent-ID -> Uebersicht +
  // Proof-PDF-Download), siehe public/admin/. Die Seite selbst ist ohne
  // eigene Server-Pruefung ausgeliefert (nur statisches HTML/JS) - der
  // eigentliche Schutz laeuft ueber den Keycloak-Login im Browser plus die
  // oben verdrahtete viewerRoleMiddleware auf den echten Daten-Endpunkten.
  // /admin/config.js liefert die (oeffentlichen) Keycloak-Verbindungsdaten
  // aus den ENV-Variablen, damit sie nicht hart in index.html stehen muessen.
  app.get("/admin/config.js", (req, res) => {
    res.type("application/javascript");
    res.send(
      "window.CONSENTLOG_UI_CONFIG = " +
        JSON.stringify({
          keycloakBaseUrl: process.env.KEYCLOAK_BASE_URL || "",
          // Separat von keycloakBaseUrl: der interaktive Login (/auth,
          // /logout) muss auf derselben Origin bleiben, die Keycloak selbst
          // ueber KC_HOSTNAME fuer diese Seiten verwendet - siehe Kommentar
          // in public/admin/app.js. Faellt auf keycloakBaseUrl zurueck, falls
          // nicht gesetzt.
          keycloakBrowserLoginUrl: process.env.KEYCLOAK_BROWSER_LOGIN_URL || process.env.KEYCLOAK_BASE_URL || "",
          keycloakRealm: process.env.KEYCLOAK_REALM || "zisterne",
          keycloakUiClientId: process.env.KEYCLOAK_UI_CLIENT_ID || "consentlog-search-ui",
        }) +
        ";"
    );
  });
  app.use("/admin", express.static(path.join(__dirname, "..", "public", "admin")));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: "Interner Fehler" });
  });

  return app;
}

if (require.main === module) {
  const app = createApp();
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`consentlog-api listening on ${port}`));
}

module.exports = { createApp };
