# consentlog-api

Kleiner, selbst gehosteter Consent-Log-Dienst fuer feixiq.de. Ersetzt die
CookieYes-Cloud-Speicherung ("Consent Log" in den Advanced Settings sollte
entsprechend **ausgeschaltet bleiben**) durch eine eigene, dedizierte
MariaDB auf der NAS (eigener Container `consentlog-db`, eigenes Volume,
getrennt von der Zisterne-Datenbank) - eingebettet in das bestehende
`zisterne-nas-docker`-Setup (Docker-Netzwerk, Keycloak).

## Was das hier ist (und was nicht)

- Ein getestetes Node/Express-Grundgeruest mit den drei Endpunkten, die fuer
  den DSGVO-Consent-Nachweis noetig sind (siehe unten).
- Kein fertig deploytes System - Schema, Docker-Compose-Ergaenzung und
  GTM-Code muessen noch in eurer echten Umgebung eingerichtet und getestet
  werden (aus dieser Sandbox heraus besteht kein Zugriff auf euer Heimnetz).
- Die Business-Logik (GeoIP-Laendererkennung, IP-Pseudonymisierung,
  Validierung, PDF-Erzeugung, Routing inkl. serverseitiger Dedupe-/
  Init-Erkennung) ist per `npm test` durchgetestet (25 Tests, `node --test`).
  Die Datenbank-Anbindung selbst lief in Tests gegen ein simuliertes
  Pool-Objekt, nicht gegen eine echte MariaDB.
- `event_type` ("init"/"update") wird nicht vom Client vorgegeben, sondern
  von `POST /api/consent` serverseitig bestimmt: kein vorheriger Eintrag zu
  dieser `consent_id` -> "init", Kategorien unterscheiden sich vom letzten
  Eintrag -> "update", unveraendert (z. B. bei wiederholten Seitenaufrufen
  mit gleichbleibendem Consent) -> kein neuer Eintrag, nur die bestehende ID
  wird zurueckgegeben. So kann der sGTM-Tag bei jedem Seitenaufruf denselben
  Consent-Snapshot schicken, ohne die DB mit Duplikaten zu fuellen.

## Endpunkte

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/consent` | Nimmt ein Consent-Event vom sGTM-Tag entgegen, ermittelt Land per lokaler GeoIP-Datenbank, maskiert die IP, schreibt die Zeile. |
| GET | `/api/consent/:consentId` | Alle Eintraege zu einer Consent-ID - fuer die Bearbeitung von Auskunftsanfragen. |
| GET | `/api/consent/:consentId/proof` | Erzeugt ein "Proof of Consent"-PDF fuer den letzten Eintrag dieser Consent-ID. |
| GET | `/healthz` | einfacher Liveness-Check, kein Auth. |

`POST`/`GET /api/consent*` erwarten wie bei `testApi`/`report`/`store` ein
gueltiges Bearer-Token von Keycloak.

## Lokale Entwicklung / Tests

```bash
npm install
npm test            # 25 Tests, kein Docker/DB noetig
AUTH_ENABLED=false npm start   # startet ohne Keycloak-Pruefung, fuer manuelle Tests per curl
```

## Einrichtung auf der NAS

1. **Dediziertes Volume anlegen** (einmalig, wegen der bekannten
   Volume-Stolperfalle): `docker volume create consentlog-app_db-data`

2. **consentlog-db starten**: Den `consentlog-db`-Service aus
   `docker-compose.snippet.yml` hochfahren (eigener MariaDB-Container,
   eigenes Volume, kein LAN-Port). `CONSENTLOG_DB_ROOT_PASSWORD` vorher
   durch ein starkes Passwort ersetzen.

3. **Datenbank/Tabelle anlegen**: `schema.sql` gegen den neuen Container
   ausfuehren, z. B.:
   ```bash
   docker cp schema.sql consentlog-db:/tmp/schema.sql
   docker exec -i consentlog-db mariadb -u root -p consentlog < schema.sql
   ```
   Erstellt die Tabelle `consent_log`, plus einen Beispiel-User
   `consentlog_api` mit minimalen Rechten (SELECT/INSERT, siehe Kommentar am
   Ende der Datei - Passwort dort anpassen).

4. **Keycloak**: neuen Client `consentlog-api` (fuer die Admin-Endpunkte,
   z. B. eure eigene Recherche-/Backoffice-Anwendung) sowie einen zweiten
   Client `consentlog-ingest` (fuer den sGTM-Tag, Client-Credentials-Flow)
   im bestehenden Realm anlegen. Nicht vergessen, analog zur bekannten
   Stolperfalle: Audience-Mapper setzen (Client Scopes ->
   `<client-id>-dedicated` -> Mappers -> "Audience" -> Access Token: On),
   sonst schlaegt die Audience-Pruefung in `src/auth.js` fehl.

5. **Image bauen und auf die NAS bringen**: Neues GitHub-Repo (z. B.
   `github.com/TFuzzi/consentlog-api`) anlegen, diesen Ordner dorthin pushen.
   `.github/workflows/docker-publish.yml` baut bei jedem Push auf `main`
   automatisch das Image und veroeffentlicht es nach
   `ghcr.io/tfuzzi/consentlog-api:latest` (Tag bewusst kleingeschrieben,
   siehe bekannte Stolperfalle). Package danach im GitHub-Profil unter
   "Packages" auf die gewuenschte Sichtbarkeit stellen. Anschliessend in
   Container Station wie gewohnt neu pullen.

6. **consentlog-api starten**: restlichen Teil von
   `docker-compose.snippet.yml` in die bestehende `docker-compose.qnap.yml`
   uebernehmen, Platzhalter (`${CONSENTLOG_DB_PASSWORD}` etc.) durch echte
   Werte ersetzen - Container Station unterstuetzt keine `.env`-Eingabe,
   siehe bekannte Stolperfalle.

7. **Web-GTM**: entfaellt bei feixiq.de - die Consent-Daten haengen dort
   bereits produktiv an den vorhandenen Events `seite_aufgerufen` (jeder
   Seitenaufruf) und `consent_update` (bei Aenderungen), inkl. IP und
   User-Agent. `gtm/web-datalayer-snippet.js` ist nur als Referenz fuer
   andere Seiten ohne vergleichbares Consent-Tracking im Web-Container
   erhalten geblieben.

8. **Server-GTM**: Custom Template mit dem Code aus
   `gtm/sgtm-custom-template.js` anlegen (Berechtigungen, Felder und Trigger
   sind im Kopfkommentar der Datei beschrieben). Liest die Consent-Daten
   direkt aus `eventData.consentData` (inkl. `user_agent`/`ip_override`) der
   beiden oben genannten Events - keine `get_remote_address`/`read_request`-
   Berechtigung mehr noetig. Zwei Trigger auf denselben Tag: Custom Event
   `seite_aufgerufen` UND Custom Event `consent_update`. `consentApiUrl` auf
   die NAS-Adresse zeigen lassen, `keycloakTokenUrl` auf
   `http://192.168.2.68:8081/realms/zisterne/protocol/openid-connect/token`.

9. **Test-Auskunftsanfrage**: `GET /api/consent/<consent-id>` bzw.
   `GET /api/consent/<consent-id>/proof` mit einem gueltigen Token aufrufen
   und pruefen, ob ein Eintrag mit plausiblem Land/IP/Consent-Status
   erscheint.

## Offene Punkte / bewusste Vereinfachungen

- IPv6-Pseudonymisierung in `src/geo.js` ist vereinfacht (kein vollstaendiges
  Parsing von "::"-Kurzschreibweisen) - fuer nennenswerten IPv6-Traffic ggf.
  durch eine vollwertige IPv6-Bibliothek ersetzen.
- Die GeoIP-Datenbank in `geoip-lite` wird ueber npm mitgeliefert und lokal
  ausgewertet (kein Laufzeitaufruf an einen externen Dienst), ist aber nicht
  taggenau aktuell - fuer den Zweck "Land fuer Auskunftsanfrage" ausreichend.
- Aufbewahrungsfrist/Loeschkonzept fuer `consent_log` ist hier nicht
  automatisiert (kein Cronjob) - sollte ergaenzt werden, sobald eine Frist
  festgelegt ist.
- Backup des neuen Volumes `consentlog-app_db-data` in die ohnehin geplante
  Backup-Strategie fuer die Docker-Volumes mit aufnehmen (analog zu
  `zisterne-app_db-data`/`zisterne-app_keycloak-data`).
