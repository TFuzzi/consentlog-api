require("dotenv").config();
const express = require("express");

const { getPool, insertConsentEvent, findByConsentId, findLatestByConsentId } = require("./db");
const { lookupCountry, pseudonymizeIp } = require("./geo");
const { validateConsentPayload } = require("./validate");
const { renderProofOfConsentPdf } = require("./pdf");
const { verifyToken } = require("./auth");

function createApp({ pool } = {}) {
  const app = express();
  app.use(express.json());

  // AUTH_ENABLED=false nur fuer lokale Tests/Entwicklung ohne Keycloak.
  const authEnabled = process.env.AUTH_ENABLED !== "false";
  const authMiddleware = authEnabled ? verifyToken : (req, res, next) => next();

  const dbPool = pool || null; // wird bei Bedarf lazy per getPool() geholt

  app.get("/healthz", (req, res) => res.json({ ok: true }));

  // Wird vom sGTM-Custom-Template aufgerufen (siehe gtm/sgtm-custom-template.js)
  app.post("/api/consent", authMiddleware, async (req, res, next) => {
    try {
      const { valid, errors } = validateConsentPayload(req.body);
      if (!valid) return res.status(400).json({ errors });

      const b = req.body;
      const rawIp =
        b.client_ip || req.headers["x-forwarded-for"] || req.socket.remoteAddress;
      const country = lookupCountry(rawIp);
      const ipMasked = pseudonymizeIp(rawIp);

      const id = await insertConsentEvent(dbPool || getPool(), {
        consent_id: b.consent_id,
        event_type: b.event_type,
        active_law: b.active_law,
        language_code: b.language_code,
        country_code: country,
        ip_pseudonymized: ipMasked,
        user_agent: b.user_agent,
        category_necessary: b.categories?.necessary,
        category_functional: b.categories?.functional,
        category_analytics: b.categories?.analytics,
        category_performance: b.categories?.performance,
        category_advertisement: b.categories?.advertisement,
        page_url: b.page_url,
        raw_payload: JSON.stringify(b),
      });

      res.status(201).json({ id });
    } catch (err) {
      next(err);
    }
  });

  // Fuer Auskunftsanfragen: alle Eintraege zu einer Consent-ID
  app.get("/api/consent/:consentId", authMiddleware, async (req, res, next) => {
    try {
      const rows = await findByConsentId(dbPool || getPool(), req.params.consentId);
      res.json(rows);
    } catch (err) {
      next(err);
    }
  });

  // Proof-of-Consent-PDF fuer den letzten Eintrag einer Consent-ID
  app.get("/api/consent/:consentId/proof", authMiddleware, async (req, res, next) => {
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
