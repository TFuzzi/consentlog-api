const test = require("node:test");
const assert = require("node:assert/strict");
const { renderProofOfConsentPdf } = require("../src/pdf");

test("erzeugt ein valides PDF-Buffer mit %PDF-Header", async () => {
  const buf = await renderProofOfConsentPdf({
    consent_id: "abc123",
    event_type: "update",
    received_at: new Date("2026-07-28T10:15:00Z"),
    active_law: "gdpr",
    language_code: "de",
    country_code: "DE",
    ip_pseudonymized: "203.0.113.0",
    user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TestAgent/1.0",
    category_necessary: true,
    category_functional: false,
    category_analytics: true,
    category_performance: null,
    category_advertisement: false,
    page_url: "https://feixiq.de/kontakt",
  });

  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 500, "PDF sollte eine plausible Groesse haben");
  assert.equal(buf.subarray(0, 5).toString("ascii"), "%PDF-");
});

test("kommt auch mit fehlenden optionalen Feldern klar", async () => {
  const buf = await renderProofOfConsentPdf({
    consent_id: "xyz789",
    event_type: "init",
    received_at: null,
  });
  assert.equal(buf.subarray(0, 5).toString("ascii"), "%PDF-");
});
