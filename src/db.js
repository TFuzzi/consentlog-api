const mysql = require("mysql2/promise");

let pool;

/**
 * Liefert einen (lazy erzeugten) MariaDB-Connection-Pool.
 * Verbindungsdaten kommen aus den Umgebungsvariablen, passend zum
 * bestehenden Docker-Compose-Setup (siehe README.md).
 */
function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.DB_HOST || "consentlog-db",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME || "consentlog",
      waitForConnections: true,
      connectionLimit: 5,
      dateStrings: false,
    });
  }
  return pool;
}

async function insertConsentEvent(pool, row) {
  const [result] = await pool.execute(
    `INSERT INTO consent_log
      (consent_id, event_type, active_law, language_code, country_code, ip_pseudonymized, user_agent,
       category_necessary, category_functional, category_analytics, category_performance, category_advertisement,
       page_url, raw_payload)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      row.consent_id,
      row.event_type,
      row.active_law ?? null,
      row.language_code ?? null,
      row.country_code ?? null,
      row.ip_pseudonymized ?? null,
      row.user_agent ?? null,
      row.category_necessary ?? null,
      row.category_functional ?? null,
      row.category_analytics ?? null,
      row.category_performance ?? null,
      row.category_advertisement ?? null,
      row.page_url ?? null,
      row.raw_payload ?? null,
    ]
  );
  return result.insertId;
}

async function findByConsentId(pool, consentId) {
  const [rows] = await pool.execute(
    "SELECT * FROM consent_log WHERE consent_id = ? ORDER BY received_at ASC",
    [consentId]
  );
  return rows;
}

async function findLatestByConsentId(pool, consentId) {
  const [rows] = await pool.execute(
    "SELECT * FROM consent_log WHERE consent_id = ? ORDER BY received_at DESC LIMIT 1",
    [consentId]
  );
  return rows[0] || null;
}

module.exports = { getPool, insertConsentEvent, findByConsentId, findLatestByConsentId };
