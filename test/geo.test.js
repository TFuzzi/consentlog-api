const test = require("node:test");
const assert = require("node:assert/strict");
const { lookupCountry, pseudonymizeIp } = require("../src/geo");

test("pseudonymizeIp maskiert das letzte IPv4-Oktett", () => {
  assert.equal(pseudonymizeIp("203.0.113.42"), "203.0.113.0");
  assert.equal(pseudonymizeIp("8.8.8.8"), "8.8.8.0");
});

test("pseudonymizeIp nimmt bei x-forwarded-for-Liste die erste Adresse", () => {
  assert.equal(pseudonymizeIp("203.0.113.42, 10.0.0.1"), "203.0.113.0");
});

test("pseudonymizeIp liefert null bei ungueltiger Eingabe", () => {
  assert.equal(pseudonymizeIp(""), null);
  assert.equal(pseudonymizeIp(undefined), null);
  assert.equal(pseudonymizeIp("nicht-ip"), null);
});

test("pseudonymizeIp kuerzt IPv6 auf ein /64-Praefix", () => {
  const result = pseudonymizeIp("2001:0db8:85a3:0000:0000:8a2e:0370:7334");
  assert.equal(result, "2001:0db8:85a3:0000::");
});

test("lookupCountry findet ein bekanntes Land zu einer oeffentlichen IP", () => {
  // 8.8.8.8 (Google DNS, US) ist eine stabile, oeffentlich dokumentierte Adresse
  // und dient hier nur als Beleg, dass die lokale GeoIP-Datenbank tatsaechlich traegt.
  const country = lookupCountry("8.8.8.8");
  assert.equal(country, "US");
});

test("lookupCountry liefert null fuer private/lokale Adressen", () => {
  assert.equal(lookupCountry("10.0.0.5"), null);
  assert.equal(lookupCountry(""), null);
});
