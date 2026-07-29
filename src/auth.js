const jwt = require("jsonwebtoken");
const jwksClient = require("jwks-rsa");

// Analog zum bestehenden auth.js aus zisterne-nas-docker: IdP-unabhaengiger
// JWT/JWKS-Standardcode, hier gegen den vorhandenen Keycloak geprueft.
// Neuen Client in Keycloak anlegen (z. B. "consentlog-api"), Client-Credentials-
// Flow, Audience-Mapper nicht vergessen (siehe Projekt-Stolperfalle #7).

let client;
function getJwksClient() {
  if (!client) {
    client = jwksClient({ jwksUri: process.env.KEYCLOAK_JWKS_URI });
  }
  return client;
}

function getKey(header, callback) {
  getJwksClient().getSigningKey(header.kid, (err, key) => {
    if (err) return callback(err);
    callback(null, key.getPublicKey());
  });
}

/**
 * Express-Middleware: prueft ein Bearer-Token gegen Keycloak (RS256, JWKS).
 * Gibt bei Fehlern die echte jsonwebtoken-Fehlermeldung zurueck statt einer
 * generischen Meldung (siehe Stolperfalle #9 - beschleunigt die Fehlersuche).
 */
function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Kein Bearer-Token im Authorization-Header" });
  }

  jwt.verify(
    token,
    getKey,
    {
      algorithms: ["RS256"],
      issuer: process.env.KEYCLOAK_ISSUER,
      audience: process.env.KEYCLOAK_AUDIENCE,
    },
    (err, decoded) => {
      if (err) {
        return res.status(401).json({ error: err.message });
      }
      req.auth = decoded;
      next();
    }
  );
}

/**
 * Express-Middleware-Fabrik: verlangt zusaetzlich zu einem gueltigen Token
 * (verifyToken muss vorher gelaufen sein, setzt req.auth) eine bestimmte
 * Realm-Rolle. Gedacht fuer die interaktive Such-Seite (/admin) - ein
 * Keycloak-Login allein wuerde sonst JEDEM Nutzer der Zisterne-Realm Zugriff
 * auf Consent-/GDPR-Daten geben, sobald sein Token nur die richtige Audience
 * hat. AUTH_ENABLED=false (Tests/lokale Entwicklung) schaltet auch diese
 * Pruefung ab, siehe createApp() in server.js.
 * @param {string} role z. B. "consentlog-viewer"
 */
function requireRole(role) {
  return (req, res, next) => {
    const roles = req.auth?.realm_access?.roles || [];
    if (!roles.includes(role)) {
      return res.status(403).json({ error: `Fehlende Rolle "${role}"` });
    }
    next();
  };
}

module.exports = { verifyToken, requireRole };
