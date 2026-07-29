process.env.AUTH_ENABLED = "false"; // Tests laufen ohne echten Keycloak

const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { createApp } = require("../src/server");

/**
 * Ersetzt die echte MariaDB durch ein einfaches In-Memory-Objekt, das die
 * gleiche execute()-Schnittstelle wie mysql2/promise bedient. Damit lassen
 * sich Routing, Validierung, GeoIP/Pseudonymisierung und PDF-Erzeugung ohne
 * echte Datenbank end-to-end pruefen.
 */
function createFakePool() {
  const rows = [];
  let nextId = 1;
  return {
    async execute(sql, params) {
      const s = sql.trim();
      if (s.startsWith("INSERT")) {
        const [
          consent_id, event_type, active_law, language_code, country_code, ip_pseudonymized, user_agent,
          category_necessary, category_functional, category_analytics, category_performance,
          category_advertisement, page_url, raw_payload,
        ] = params;
        const row = {
          id: nextId++,
          consent_id, event_type, active_law, language_code, country_code, ip_pseudonymized, user_agent,
          category_necessary, category_functional, category_analytics, category_performance,
          category_advertisement, page_url, raw_payload,
          received_at: new Date(),
        };
        rows.push(row);
        return [{ insertId: row.id }];
      }
      if (s.includes("ORDER BY received_at ASC")) {
        const [consentId] = params;
        return [rows.filter((r) => r.consent_id === consentId)];
      }
      if (s.includes("ORDER BY received_at DESC")) {
        const [consentId] = params;
        const filtered = rows
          .filter((r) => r.consent_id === consentId)
          .sort((a, b) => b.id - a.id);
        return [filtered.slice(0, 1)];
      }
      throw new Error("Unbekannte Query im Fake-Pool: " + sql);
    },
  };
}

test("POST /api/consent legt einen Eintrag an und leitet Land/IP korrekt ab", async () => {
  const app = createApp({ pool: createFakePool() });

  const res = await request(app)
    .post("/api/consent")
    .set("x-forwarded-for", "8.8.8.8")
    .send({
      consent_id: "consent-1",
      event_type: "init",
      active_law: "gdpr",
      language_code: "de",
      page_url: "https://feixiq.de/",
      user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TestAgent/1.0",
      categories: { necessary: true, analytics: false },
    });

  assert.equal(res.status, 201);
  assert.equal(typeof res.body.id, "number");
  assert.equal(res.body.event_type, "init"); // kein Vorgaenger -> automatisch "init"

  const list = await request(app).get("/api/consent/consent-1");
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].country_code, "US"); // 8.8.8.8
  assert.equal(list.body[0].ip_pseudonymized, "8.8.8.0");
  assert.equal(list.body[0].user_agent, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TestAgent/1.0");
  assert.equal(list.body[0].category_necessary, true);
});

test("POST /api/consent dedupliziert einen unveraenderten Consent-Zustand (kein neuer Eintrag)", async () => {
  const app = createApp({ pool: createFakePool() });
  const payload = {
    consent_id: "consent-dedupe",
    page_url: "https://feixiq.de/",
    categories: { necessary: true, analytics: false },
  };

  const first = await request(app).post("/api/consent").send(payload);
  assert.equal(first.status, 201);
  assert.equal(first.body.event_type, "init");

  // Gleicher Zustand nochmal (simuliert einen weiteren Seitenaufruf ohne
  // Consent-Aenderung) - darf keinen neuen Eintrag anlegen.
  const second = await request(app).post("/api/consent").send(payload);
  assert.equal(second.status, 200);
  assert.equal(second.body.id, first.body.id);
  assert.equal(second.body.unchanged, true);

  const list = await request(app).get("/api/consent/consent-dedupe");
  assert.equal(list.body.length, 1);
});

test("POST /api/consent legt bei geaenderten Kategorien ein Update an", async () => {
  const app = createApp({ pool: createFakePool() });

  await request(app)
    .post("/api/consent")
    .send({ consent_id: "consent-change", categories: { necessary: true, analytics: false } });
  const res = await request(app)
    .post("/api/consent")
    .send({ consent_id: "consent-change", categories: { necessary: true, analytics: true } });

  assert.equal(res.status, 201);
  assert.equal(res.body.event_type, "update");

  const list = await request(app).get("/api/consent/consent-change");
  assert.equal(list.body.length, 2);
  assert.equal(list.body[0].event_type, "init");
  assert.equal(list.body[1].event_type, "update");
});

test("POST /api/consent lehnt nicht-string user_agent ab", async () => {
  const app = createApp({ pool: createFakePool() });
  const res = await request(app)
    .post("/api/consent")
    .send({ consent_id: "consent-ua", event_type: "init", user_agent: 12345 });
  assert.equal(res.status, 400);
});

test("POST /api/consent lehnt ungueltiges Payload mit 400 ab", async () => {
  const app = createApp({ pool: createFakePool() });
  const res = await request(app).post("/api/consent").send({ event_type: "init" });
  assert.equal(res.status, 400);
  assert.ok(Array.isArray(res.body.errors));
});

test("GET /api/consent/:id liefert mehrere Eintraege chronologisch", async () => {
  const app = createApp({ pool: createFakePool() });

  await request(app)
    .post("/api/consent")
    .send({ consent_id: "c-2", categories: { necessary: true, analytics: false } });
  await request(app)
    .post("/api/consent")
    .send({ consent_id: "c-2", categories: { necessary: true, analytics: true } });

  const res = await request(app).get("/api/consent/c-2");
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 2);
  assert.equal(res.body[0].event_type, "init");
  assert.equal(res.body[1].event_type, "update");
});

test("GET /api/consent/:id/proof liefert ein PDF fuer den letzten Eintrag", async () => {
  const app = createApp({ pool: createFakePool() });
  await request(app)
    .post("/api/consent")
    .send({ consent_id: "c-3", categories: { necessary: true, analytics: false } });
  await request(app)
    .post("/api/consent")
    .send({ consent_id: "c-3", categories: { necessary: true, analytics: true } });

  const res = await request(app).get("/api/consent/c-3/proof");
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "application/pdf");
  assert.equal(res.body.subarray(0, 5).toString("ascii"), "%PDF-");
});

test("GET /api/consent/:id/proof liefert 404 ohne vorhandene Eintraege", async () => {
  const app = createApp({ pool: createFakePool() });
  const res = await request(app).get("/api/consent/unbekannt/proof");
  assert.equal(res.status, 404);
});

test("GET /admin/config.js liefert die Keycloak-Konfiguration aus den ENV-Variablen", async () => {
  process.env.KEYCLOAK_BASE_URL = "https://auth.feixiq.de";
  process.env.KEYCLOAK_REALM = "zisterne";
  process.env.KEYCLOAK_UI_CLIENT_ID = "consentlog-search-ui";
  const app = createApp({ pool: createFakePool() });

  const res = await request(app).get("/admin/config.js");
  assert.equal(res.status, 200);
  assert.match(res.text, /window\.CONSENTLOG_UI_CONFIG/);
  assert.match(res.text, /https:\/\/auth\.feixiq\.de/);
  assert.match(res.text, /consentlog-search-ui/);
});

test("GET /admin liefert die Such-Seite (index.html) aus", async () => {
  const app = createApp({ pool: createFakePool() });
  const res = await request(app).get("/admin/");
  assert.equal(res.status, 200);
  assert.match(res.text, /Auskunftsanfrage/);
});
