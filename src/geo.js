const geoip = require("geoip-lite");

/**
 * Ermittelt den ISO-3166-1-alpha-2-Laendercode zu einer IP-Adresse,
 * rein lokal ueber die in geoip-lite gebuendelte Datenbank
 * (keine Laufzeit-Anfrage an einen Drittanbieter/Dienst noetig).
 * @param {string} ip
 * @returns {string|null}
 */
function lookupCountry(ip) {
  if (!ip) return null;
  const clean = firstIp(ip);
  const geo = geoip.lookup(clean);
  return geo ? geo.country : null;
}

/**
 * Maskiert eine IP-Adresse zur Pseudonymisierung:
 * IPv4: letztes Oktett auf 0 gesetzt (z. B. 203.0.113.42 -> 203.0.113.0)
 * IPv6: nur die ersten 4 Bloecke (/64-Praefix) werden behalten
 * @param {string} ip
 * @returns {string|null}
 */
function pseudonymizeIp(ip) {
  if (!ip) return null;
  const clean = firstIp(ip);

  if (clean.includes(":")) {
    return pseudonymizeIpv6(clean);
  }

  const parts = clean.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) {
    return null;
  }
  parts[3] = "0";
  return parts.join(".");
}

function pseudonymizeIpv6(ip) {
  // Vereinfachte Behandlung: "::"-Kurzschreibweise wird nicht vollstaendig
  // expandiert. Fuer produktiven Einsatz mit viel IPv6-Traffic ggf. durch
  // eine vollwertige IPv6-Bibliothek (z. B. "ip6addr") ersetzen.
  const segments = ip.split(":").filter((s) => s.length > 0 || ip.includes("::"));
  const withoutCompression = ip.split(":");
  const prefix = withoutCompression.slice(0, 4).join(":");
  return `${prefix}::`;
}

/**
 * x-forwarded-for kann eine Kommaliste sein (Client, Proxy1, Proxy2, ...).
 * Die erste Adresse ist die des tatsaechlichen Clients.
 */
function firstIp(ip) {
  return String(ip).split(",")[0].trim();
}

module.exports = { lookupCountry, pseudonymizeIp };
