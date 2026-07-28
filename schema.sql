-- Schema fuer den eigenen Consent-Log (MariaDB), Ersatz fuer die
-- CookieYes-Cloud-Speicherung. Kann in der bestehenden MariaDB-Instanz
-- aus zisterne-nas-docker als eigene Datenbank angelegt werden.

CREATE DATABASE IF NOT EXISTS consentlog CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE consentlog;

CREATE TABLE IF NOT EXISTS consent_log (
  id                      BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  consent_id              VARCHAR(191)    NOT NULL,
  event_type              ENUM('init','update') NOT NULL,
  received_at             DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  active_law              VARCHAR(32)     NULL,
  language_code           VARCHAR(8)      NULL,
  country_code            CHAR(2)         NULL,
  ip_pseudonymized        VARCHAR(64)     NULL,
  user_agent              VARCHAR(512)    NULL,
  category_necessary      BOOLEAN         NULL,
  category_functional     BOOLEAN         NULL,
  category_analytics      BOOLEAN         NULL,
  category_performance    BOOLEAN         NULL,
  category_advertisement  BOOLEAN         NULL,
  page_url                VARCHAR(512)    NULL,
  raw_payload             JSON            NULL,

  INDEX idx_consent_id (consent_id),
  INDEX idx_received_at (received_at)
) ENGINE=InnoDB;

-- Empfehlung: separater, nur INSERT/SELECT-berechtigter DB-User fuer die API,
-- kein root-Zugriff:
-- CREATE USER 'consentlog_api'@'%' IDENTIFIED BY '<starkes_passwort>';
-- GRANT SELECT, INSERT ON consentlog.* TO 'consentlog_api'@'%';
-- FLUSH PRIVILEGES;
