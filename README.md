# consentlog-api

Kleiner, selbst gehosteter Consent-Log-Dienst fuer feixiq.de. Ersetzt die
CookieYes-Cloud-Speicherung ("Consent Log" in den Advanced Settings sollte
entsprechend **ausgeschaltet bleiben**) durch eine eigene, dedizierte
MariaDB auf der NAS (eigener Container `consentlog-db`, eigenes Volume,
getrennt von der Zisterne-Datenbank) - eingebettet in das bestehende
`zisterne-nas-docker`-Setup (Docker-Netzwerk, Keycloak).

## Status: produktiv im Einsatz

Seit dem 29.07.2026 End-to-End auf feixiq.de getestet und live: Ein echter
Consent-Snapshot lief erfolgreich durch die komplette Kette
Website -> Server-GTM -> `consentlog-api` -> MariaDB, inklusive Land- und
IP-Ermittlung, und liess sich per `GET /api/consent/:id` sowie
`GET /api/consent/:id/proof` (PDF) wieder abrufen. Ebenfalls am 29.07.2026
gefixt und erfolgreich getestet: `raw_payload` enthielt zunaechst noch die
volle Client-IP im Klartext (Feld `client_ip`) - `POST /api/consent` legt dort
inzwischen dieselbe pseudonymisierte IP ab wie in `ip_pseudonymized`.
Bestehende, vor dem Fix geschriebene Zeilen wurden bewusst nicht nachtraeglich
veraendert.

Neu (noch nicht auf der NAS eingerichtet, siehe Schritt 10): eine interaktive
Such-Seite unter `/admin` zum Nachschlagen einer Consent-ID inkl.
Proof-of-Consent-PDF-Download, abgesichert per Keycloak-Login und
Rollen-Pruefung.

## Was das hier ist (und was nicht)

- Ein getestetes Node/Express-Grundgeruest mit den drei Endpunkten, die fuer
  den DSGVO-Consent-Nachweis noetig sind (siehe unten).
- Die Business-Logik (GeoIP-Laendererkennung, IP-Pseudonymisierung,
  Validierung, PDF-Erzeugung, Routing inkl. serverseitiger Dedupe-/
  Init-Erkennung, Rollen-Pruefung fuer die Such-Seite) ist per `npm test`
  durchgetestet (30 Tests, `node --test`). Die Datenbank-Anbindung selbst lief
  in Tests gegen ein simuliertes Pool-Objekt, nicht gegen eine echte MariaDB.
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
| GET | `/admin/*` | Statische Such-Seite (HTML/JS) fuer Auskunftsanfragen, siehe Schritt 10. Selbst ohne Auth ausgeliefert - der Schutz laeuft ueber Keycloak-Login + Rolle beim Aufruf der eigentlichen `/api/consent*`-Endpunkte. |
| GET | `/healthz` | einfacher Liveness-Check, kein Auth. |

`POST /api/consent` erwartet ein gueltiges Bearer-Token von Keycloak
(Client-Credentials-Flow, Client `consentlog-ingest`). Die beiden
`GET /api/consent*`-Endpunkte verlangen zusaetzlich zum gueltigen Token die
Rolle `KEYCLOAK_VIEWER_ROLE` (Standard: `consentlog-viewer`) - so kann
z. B. der Client `consentlog-ingest` selbst diese Endpunkte nicht aufrufen,
und nicht jeder beliebige Nutzer der Zisterne-Realm bekommt automatisch
Einblick in Consent-/GDPR-Daten.

## Lokale Entwicklung / Tests

```bash
npm install
npm test            # 30 Tests, kein Docker/DB noetig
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

7b. **HTTPS-Zugang fuer sGTM einrichten (Pflicht, nicht optional)**: Die
    sGTM-Berechtigung `send_http` (noetig fuer `sendHttpRequest`) laesst laut
    Google-Doku *ausschliesslich* HTTPS-URLs zu, egal ob das Ziel intern/LAN
    oder oeffentlich ist ("To ensure a secure connection, only secure (HTTPS)
    URLs are permitted"). **Zusaetzlich** hat sich in der Praxis gezeigt: Auch
    mit der Berechtigungs-Einstellung "Beliebige HTTPS-URL" werden URLs mit
    einem Nicht-Standard-Port (getestet: `:11443`/`:12443`) mit der Meldung
    `Prohibited URL` abgelehnt - vermutlich eine SSRF-Schutzmassnahme der
    sGTM-Plattform. Es funktioniert nur mit dem echten Standard-Port 443
    (keine Port-Angabe in der URL). `consentApiUrl` und `keycloakTokenUrl`
    laufen deshalb ueber einen HTTPS-Reverse-Proxy auf **Port 443**, analog
    zu Matomo/sGTM selbst (siehe `Matomo_Docker_NAS_Doku.md` /
    `GTM-Server-Side-QNAP-Anleitung.md`), aber mit echtem 443 statt eigenen
    Ports wie 9443/10443:

    | Subdomain | Quelle | Ziel |
    |---|---|---|
    | `consentlog.feixiq.de` | HTTPS, Port 443 | HTTP, `192.168.2.68:8091` |
    | `auth.feixiq.de` | HTTPS, Port 443 | HTTP, `192.168.2.68:8081` (Keycloak) |

    Schritte (analog zum bestehenden Matomo-/sGTM-Setup):
    1. DNS-Eintraege fuer beide Subdomains anlegen: **CNAME** auf
       `schafstall.myqnapcloud.com`, wie bei den bestehenden Subdomains -
       nicht ueber eine eventuelle "Default Site"/Click-and-Build-Funktion
       des Domain-Providers, die eigene A/AAAA-Eintraege anlegt (Stolperfalle,
       die bei der Ersteinrichtung aufgetreten ist - siehe "Bekannte
       Stolperfallen" unten).
    2. Zwei QTS-Reverse-Proxy-Regeln gemaess Tabelle oben anlegen (Quell-Port
       jeweils **443**, nicht 11443/12443 - QTS unterscheidet ueber den
       Hostnamen/SNI, mehrere Domains koennen sich denselben Port teilen).
    3. Am Router (Speedport) **einmalig** eine Portfreigabe WAN `443` -> NAS
       `443` ergaenzen (deckt automatisch beide Subdomains ab, war bisher bei
       keinem anderen Dienst genutzt - die anderen laufen ueber eigene Ports
       9443/10443).
    4. Bestehendes Let's-Encrypt-Zertifikat um beide Subdomains erweitern:
       Control Panel -> Sicherheit -> SSL-Zertifikat -> Zertifikat ersetzen ->
       Let's Encrypt -> "Alternativer Name": bestehende Subdomains **plus**
       `consentlog.feixiq.de,auth.feixiq.de` - **mit Komma, nicht Semikolon**
       getrennt (bekannte Stolperfalle: Semikolon fuehrt zu einem stillen
       ACME-Validierungsfehler).
    5. `docker-compose.snippet.yml`: `consentlog-api` laeuft auf LAN-Port
       `8091` (vom Reverse-Proxy als `192.168.2.68:8091` angesprochen).
       Keycloaks `KC_HOSTNAME` bleibt unveraendert (`http://192.168.2.68:8081`)
       - der neue Reverse-Proxy-Eintrag aendert nichts an bestehenden
       Tokens/iss-Werten, er ist nur ein zusaetzlicher HTTPS-Zugang fuer
       diesen einen sGTM-Aufruf.
    6. Testen: `https://consentlog.feixiq.de/healthz` und
       `https://auth.feixiq.de/realms/zisterne/.well-known/openid-configuration`
       sollten beide ohne Zertifikatswarnung antworten. **Wichtig:** von einem
       anderen Geraet im LAN aus testen (z. B. dem eigenen PC), nicht direkt
       aus einer SSH-Session auf der NAS selbst - das kann an NAT-Hairpinning
       des Routers scheitern (Verbindung haengt einfach, ohne Fehlermeldung).

8. **Server-GTM**: Custom Template mit dem Code aus
   `gtm/sgtm-custom-template.js` anlegen (Berechtigungen, Felder und Trigger
   sind im Kopfkommentar der Datei beschrieben, inkl. der konkreten
   HTTPS-URLs aus Schritt 7b). Liest die Consent-Daten direkt aus
   `eventData.consentData` (inkl. `user_agent`/`ip_override`) der beiden oben
   genannten Events - keine `get_remote_address`/`read_request`-Berechtigung
   mehr noetig. Zwei Trigger auf denselben Tag: Custom Event
   `seite_aufgerufen` UND Custom Event `consent_update`. Bei der
   `send_http_request`-Berechtigung Host **und** Pfad angeben (reine Domain
   reicht dem Editor nicht, Port **weglassen** - siehe 7b), z. B.
   `https://consentlog.feixiq.de/api/consent` und
   `https://auth.feixiq.de/realms/zisterne/protocol/openid-connect/token`.

9. **Test-Auskunftsanfrage**: `GET /api/consent/<consent-id>` bzw.
   `GET /api/consent/<consent-id>/proof` mit einem gueltigen Token aufrufen
   und pruefen, ob ein Eintrag mit plausiblem Land/IP/Consent-Status
   erscheint. **Erfolgreich getestet am 29.07.2026** - realer Consent-Snapshot
   kam mit korrektem Land, maskierter IP, User-Agent und Kategorien an, Proof-
   PDF liess sich abrufen.

10. **Interaktive Such-Seite unter `/admin` einrichten** (noch offen, Code ist
    fertig und getestet): Eine kleine HTML/JS-Seite (`public/admin/`), auf der
    man eine Consent-ID eingibt, eine Uebersicht der Eintraege sieht und das
    Proof-of-Consent-PDF herunterladen kann. Laeuft auf derselben Domain wie
    die API (`https://consentlog.feixiq.de/admin/`), also ohne CORS. Absicherung
    per Keycloak-Login (Authorization-Code-Flow mit PKCE, reines JS ohne
    externe Bibliothek) plus einer eigenen Rolle - ein Login allein reicht
    nicht, da sonst jeder Nutzer der Zisterne-Realm Consent-Daten abrufen
    koennte.

    1. **Neuen Keycloak-Client anlegen**: `consentlog-search-ui`, Typ "OpenID
       Connect", **Public Client** (kein Client-Secret), "Standard Flow"
       (Authorization Code) aktiviert, "Direct Access Grants" und
       "Client authentication" **aus**. Valid Redirect URIs:
       `https://consentlog.feixiq.de/admin/*`. Web Origins:
       `https://consentlog.feixiq.de`. "Advanced" -> "Proof Key for Code
       Exchange Code Challenge Method": `S256`.
    2. **Audience-Mapper ergaenzen** (analog zur bekannten Stolperfalle bei
       `consentlog-ingest`): Client Scopes -> `consentlog-search-ui-dedicated`
       -> Mapper hinzufuegen -> "Audience" -> "Included Custom Audience":
       `consentlog-api` -> "Add to access token": On. Ohne diesen Mapper
       schlaegt die Audience-Pruefung in `src/auth.js` fuer eingeloggte
       Nutzer fehl.
    3. **Neue Realm-Rolle anlegen**: `consentlog-viewer` (Realm roles -> Create
       role). Anschliessend beim eigenen Benutzerkonto (und ggf. weiteren
       Personen, die Auskunftsanfragen bearbeiten) unter "Role mapping"
       zuweisen. Ohne diese Rolle liefert `GET /api/consent*` trotz gueltigem
       Login ein `403`.
    4. **ENV-Variablen setzen** (siehe `docker-compose.snippet.yml`):
       `KEYCLOAK_BASE_URL=https://auth.feixiq.de`,
       `KEYCLOAK_BROWSER_LOGIN_URL=http://192.168.2.68:8081`,
       `KEYCLOAK_REALM=zisterne`, `KEYCLOAK_UI_CLIENT_ID=consentlog-search-ui`,
       `KEYCLOAK_VIEWER_ROLE=consentlog-viewer` (Default, falls nicht gesetzt).
       Bewusst **zwei** verschiedene Keycloak-Adressen: `KEYCLOAK_BASE_URL`
       (HTTPS-Reverse-Proxy) fuer den Token-Austausch per `fetch()`, aber
       `KEYCLOAK_BROWSER_LOGIN_URL` (interne LAN-Adresse, identisch mit dem
       Host/Port aus `KEYCLOAK_ISSUER`) fuer den eigentlichen Login-Redirect -
       siehe Stolperfalle "Restart login cookie not found" unten, warum das
       nicht dieselbe Adresse sein darf. Konsequenz: der Login-Schritt der
       Such-Seite funktioniert nur aus dem heimischen LAN oder per VPN dorthin,
       nicht von unterwegs ueber das offene Internet.
    5. **Testen**: `https://consentlog.feixiq.de/admin/` aufrufen, "Mit
       Keycloak anmelden" klicken, mit dem eigenen Zisterne-Account einloggen,
       nach einer bekannten Consent-ID suchen, PDF-Download pruefen. Ohne
       zugewiesene Rolle sollte nach dem Login eine "Kein Zugriff"-Meldung
       erscheinen, kein Datensatz.

## Bekannte Stolperfallen bei der sGTM-Einrichtung

| Problem | Ursache | Loesung |
|---|---|---|
| Custom-Template-Code laesst sich nicht speichern: "no viable alternative ... Offending token 'Promise'" | Sandboxed JS kennt kein `new` - `new Promise(...)` ist ungueltige Syntax | `Promise.create((resolve, reject) => {...})` statt `new Promise(...)` verwenden |
| Custom-Template-Code laesst sich nicht speichern: "try/catch/finally block definition unsupported" | Sandboxed JS unterstuetzt kein `try`/`catch` | Fehlerbehandlung ueber Promise-`reject()`/`.catch()` loesen, kein `try`/`catch` im Code |
| Preview-Modus: "consentlog tag error: Error: Prohibited URL" trotz korrekt gesetzter `send_http_request`-Berechtigung | `sendHttpRequest` wurde faelschlich mit Callback-Parameter aufgerufen (Node-Gewohnheit) - die API gibt aber direkt ein Promise zurueck: `sendHttpRequest(url, options, body)` | Aufruf ohne Callback, stattdessen `.then((result) => ...)` auf das zurueckgegebene Promise |
| `send_http`-Berechtigung im GTM-UI: "In URL-Uebereinstimmungsmustern ist HTTPS erforderlich. Ausserdem muessen Muster fuer Host und Pfad angegeben werden." | Nur Domain ohne Pfad angegeben (z. B. `https://192.168.2.68/`) | Host **und** Pfad angeben, z. B. `https://consentlog.feixiq.de/api/consent` |
| Preview-Modus: "Permission 'send_http' ... failed with error: Prohibited URL" trotz Einstellung "Beliebige HTTPS-URL" | Ziel-URL nutzt einen Nicht-Standard-Port (z. B. `:11443`) - send_http laesst offenbar nur den echten Standard-Port 443 zu | Reverse-Proxy-Regel auf Quell-Port 443 umstellen, Portfreigabe 443 am Router ergaenzen, Port aus der URL entfernen |
| Let's-Encrypt-Anfrage schlaegt fehl: "Es wurde keine Anforderung zur Domain-Validierung vom ACME-Server empfangen" trotz korrekter Kommas im SAN-Feld und aufloesender DNS | Die neu angelegten Subdomains waren beim Domain-Provider (IONOS) automatisch einer "Default Site"/Click-and-Build-Funktion zugeordnet worden (eigene A/AAAA-Eintraege statt CNAME auf die NAS) | Beim Domain-Provider pruefen: neue Subdomains muessen **CNAME** auf `schafstall.myqnapcloud.com` sein, genau wie die bestehenden funktionierenden Subdomains - nicht eigene A/AAAA-Eintraege |
| curl/Test-Request von der NAS selbst gegen die eigene oeffentliche Domain haengt endlos, ohne Fehlermeldung | NAT-Hairpinning: der Router kommt nicht klar damit, dass die NAS ueber ihre eigene WAN-Adresse auf sich selbst zugreift | Test von einem anderen Geraet im selben LAN aus wiederholen (z. B. vom eigenen PC per curl/`Invoke-RestMethod`) |
| Frage: hilft eine zusaetzliche myQNAPcloud-"Alternate Domain" (z. B. `xyz.mycloudnas.com`), um zwei Dienste auf Port 443 zu vermeiden? | Missverstaendnis: "Alternate Domain" ist nur ein zweiter DNS-Name fuer dieselbe NAS/IP, kein Relay-/Tunnel-Mechanismus. Mehrere Domains koennen sich ohnehin einen Port teilen (QTS unterscheidet per SNI/Hostname), das ist also kein echtes Problem | Bestehende Domains (`consentlog.feixiq.de`, `auth.feixiq.de`) mit Port 443 nutzen, keine zusaetzliche Domain noetig |
| `https://consentlog.feixiq.de/admin/` liefert "Cannot GET /admin/" | `Dockerfile` kopierte bisher nur `src/` und `schema.sql` ins Image - der neue Ordner `public/` (Such-Seite) fehlte im gebauten Image komplett | `Dockerfile` um `COPY public ./public` ergaenzt - Image neu bauen/pullen lassen, danach Container neu starten |
| Nach dem Keycloak-Login auf der Such-Seite: "We are sorry... Restart login cookie not found" (Chrome warnt zusaetzlich vor einer unsicheren Verbindung) | Login startete ueber `https://auth.feixiq.de`, aber Keycloak baut die Login-Formular-URL trotzdem mit seinem fest eingestellten `KC_HOSTNAME` (`http://192.168.2.68:8081`, siehe Schritt 7b-Hinweis zu iss/KC_HOSTNAME) - das Session-Cookie wurde auf `auth.feixiq.de` gesetzt, das Formular sendet aber an eine andere Origin (`192.168.2.68:8081`), der Browser schickt das Cookie deshalb nicht mit | `KEYCLOAK_BROWSER_LOGIN_URL=http://192.168.2.68:8081` einfuehren: NUR `/auth` und `/logout` (reine Seiten-Redirects) laufen darueber, damit die ganze Login-Formular-Strecke auf einer einzigen Origin bleibt. Der Token-Austausch (`/token`, per `fetch()`) bleibt ueber `https://auth.feixiq.de`, da er keine Cookies braucht und HTTPS sein muss (Mixed-Content-Block sonst). Konsequenz: Login nur aus dem LAN/per VPN moeglich |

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
