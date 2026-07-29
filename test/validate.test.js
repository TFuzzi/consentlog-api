const test = require("node:test");
const assert = require("node:assert/strict");
const { validateConsentPayload } = require("../src/validate");

test("akzeptiert ein vollstaendiges gueltiges Payload", () => {
  const { valid, errors } = validateConsentPayload({
    consent_id: "abc123",
    event_type: "update",
    active_law: "gdpr",
    language_code: "de",
    page_url: "https://feixiq.de/",
    categories: { necessary: true, analytics: false },
  });
  assert.equal(valid, true);
  assert.deepEqual(errors, []);
});

test("lehnt fehlende consent_id ab", () => {
  const { valid, errors } = validateConsentPayload({ event_type: "init" });
  assert.equal(valid, false);
  assert.ok(errors.some((e) => e.includes("consent_id")));
});

test("lehnt ungueltigen event_type ab", () => {
  const { valid, errors } = validateConsentPayload({
    consent_id: "abc123",
    event_type: "delete",
  });
  assert.equal(valid, false);
  assert.ok(errors.some((e) => e.includes("event_type")));
});

test("lehnt unbekannte Kategorie-Schluessel ab", () => {
  const { valid, errors } = validateConsentPayload({
    consent_id: "abc123",
    event_type: "init",
    categories: { unbekannt: true },
  });
  assert.equal(valid, false);
  assert.ok(errors.some((e) => e.includes("Unbekannte Kategorie")));
});

test("lehnt nicht-boolesche Kategorie-Werte ab", () => {
  const { valid, errors } = validateConsentPayload({
    consent_id: "abc123",
    event_type: "init",
    categories: { analytics: "ja" },
  });
  assert.equal(valid, false);
  assert.ok(errors.some((e) => e.includes("categories.analytics")));
});

test("lehnt nicht-stringisches user_agent ab", () => {
  const { valid, errors } = validateConsentPayload({
    consent_id: "abc123",
    event_type: "init",
    user_agent: 42,
  });
  assert.equal(valid, false);
  assert.ok(errors.some((e) => e.includes("user_agent")));
});

test("akzeptiert Payload mit user_agent-String", () => {
  const { valid } = validateConsentPayload({
    consent_id: "abc123",
    event_type: "init",
    user_agent: "Mozilla/5.0",
  });
  assert.equal(valid, true);
});

test("lehnt leeres/fehlendes Body ab", () => {
  assert.equal(validateConsentPayload(null).valid, false);
  assert.equal(validateConsentPayload(undefined).valid, false);
  assert.equal(validateConsentPayload("string").valid, false);
});

test("akzeptiert Payload ganz ohne event_type (wird serverseitig bestimmt)", () => {
  const { valid, errors } = validateConsentPayload({
    consent_id: "abc123",
    categories: { necessary: true },
  });
  assert.equal(valid, true);
  assert.deepEqual(errors, []);
});
