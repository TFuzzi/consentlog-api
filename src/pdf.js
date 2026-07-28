const PDFDocument = require("pdfkit");

const CATEGORY_KEYS = [
  "necessary",
  "functional",
  "analytics",
  "performance",
  "advertisement",
];

/**
 * Rendert ein "Proof of Consent"-PDF fuer einen Consent-Log-Eintrag,
 * analog zum CookieYes-Feature, aber vollstaendig lokal erzeugt.
 * @param {object} entry Zeile aus consent_log (bzw. aequivalentes Objekt)
 * @returns {Promise<Buffer>}
 */
function renderProofOfConsentPdf(entry) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(18).text("Proof of Consent", { underline: true });
    doc.moveDown();

    doc.fontSize(11);
    doc.text(`Consent-ID: ${entry.consent_id ?? "-"}`);
    doc.text(`Ereignistyp: ${entry.event_type ?? "-"}`);
    doc.text(`Zeitpunkt (UTC): ${formatTimestamp(entry.received_at)}`);
    doc.text(`Rechtsgrundlage/Banner: ${entry.active_law ?? "-"}`);
    doc.text(`Sprache: ${entry.language_code ?? "-"}`);
    doc.text(`Land: ${entry.country_code ?? "-"}`);
    doc.text(`IP (pseudonymisiert): ${entry.ip_pseudonymized ?? "-"}`);
    doc.text(`User-Agent: ${entry.user_agent ?? "-"}`);

    doc.moveDown();
    doc.fontSize(13).text("Consent-Status je Kategorie:", { underline: true });
    doc.fontSize(11);
    for (const key of CATEGORY_KEYS) {
      const val = entry[`category_${key}`];
      const label =
        val === null || val === undefined
          ? "nicht erfasst"
          : val
          ? "akzeptiert"
          : "abgelehnt";
      doc.text(`- ${key}: ${label}`);
    }

    if (entry.page_url) {
      doc.moveDown();
      doc.text(`Seite: ${entry.page_url}`);
    }

    doc.moveDown(2);
    doc
      .fontSize(9)
      .fillColor("#666666")
      .text(
        "Automatisch erzeugt aus dem selbst betriebenen Consent-Log von feixiq.de. " +
          "Kein CookieYes-Cloud-Dokument.",
        { italics: true }
      );

    doc.end();
  });
}

function formatTimestamp(value) {
  if (!value) return "-";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

module.exports = { renderProofOfConsentPdf };
