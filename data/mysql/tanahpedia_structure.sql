-- Tanahpedia structure
-- For tests: USE `tanah_test`
-- For prod: USE `tanah`
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */
;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */
;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */
;
/*!50503 SET NAMES utf8mb4 */
;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */
;
/*!40103 SET TIME_ZONE='+00:00' */
;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */
;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */
;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */
;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */
;
-- -------------------------------------------
-- GOD (singleton)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_god`;
CREATE TABLE `tanahpedia_god` (
    `id` char(36) NOT NULL COMMENT 'Single row - the one God',
    PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- SOURCE TABLES
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_source_group`;
CREATE TABLE `tanahpedia_source_group` (
    `id` char(36) NOT NULL,
    `target_table` varchar(100) NOT NULL,
    `target_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_source_group_target` (`target_table`, `target_id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_tanah_source`;
CREATE TABLE `tanahpedia_tanah_source` (
    `id` char(36) NOT NULL,
    `source_group_id` char(36) NOT NULL,
    `perush_id` smallint DEFAULT NULL,
    `perek_id` int DEFAULT NULL,
    `pasuk_number` int DEFAULT NULL COMMENT '1-based pasuk index within perek; NULL = perek-level',
    PRIMARY KEY (`id`),
    KEY `idx_tanah_source_group` (`source_group_id`),
    CONSTRAINT `fk_tanah_source_group` FOREIGN KEY (`source_group_id`) REFERENCES `tanahpedia_source_group` (`id`) ON DELETE CASCADE,
    KEY `idx_tanah_source_perush` (`perush_id`),
    CONSTRAINT `fk_tanah_source_perush` FOREIGN KEY (`perush_id`) REFERENCES `perush` (`id`),
    KEY `idx_tanah_source_perek` (`perek_id`),
    CONSTRAINT `fk_tanah_source_perek` FOREIGN KEY (`perek_id`) REFERENCES `tanah_perek` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_non_tanah_source`;
CREATE TABLE `tanahpedia_non_tanah_source` (
    `id` char(36) NOT NULL,
    `source_group_id` char(36) NOT NULL,
    `source_text` varchar(500) NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_non_tanah_source_group` (`source_group_id`),
    CONSTRAINT `fk_non_tanah_source_group` FOREIGN KEY (`source_group_id`) REFERENCES `tanahpedia_source_group` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- ENTITY BASE TABLE
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_entity`;
CREATE TABLE `tanahpedia_entity` (
    `id` char(36) NOT NULL,
    `entity_type` enum(
        'PERSON',
        'PLACE',
        'EVENT',
        'WAR',
        'ANIMAL',
        'OBJECT',
        'TEMPLE_TOOL',
        'PLANT',
        'ASTRONOMICAL_OBJECT',
        'SAYING',
        'SEFER',
        'PROPHECY',
        'NATION'
    ) NOT NULL,
    `name` varchar(255) NOT NULL COMMENT 'Primary display name',
    `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_entity_type` (`entity_type`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_entity_tanah_source`;
CREATE TABLE `tanahpedia_entity_tanah_source` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    `perek_id` int NOT NULL,
    `pasuk_number` int NOT NULL COMMENT '1-based pasuk index within perek',
    `segment_start` int DEFAULT NULL COMMENT '0-based segment index; NULL = entire pasuk',
    `segment_end` int DEFAULT NULL COMMENT '0-based segment index (inclusive); NULL = entire pasuk',
    PRIMARY KEY (`id`),
    KEY `idx_entity_tanah_source_entity` (`entity_id`),
    KEY `idx_entity_tanah_source_perek` (`perek_id`),
    CONSTRAINT `fk_entity_tanah_source_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_entity_tanah_source_perek` FOREIGN KEY (`perek_id`) REFERENCES `tanah_perek` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- MENTION DECORATIONS (annotation pipeline, issue #2516)
-- Name-keyed NLP decorations: intended_name resolves against the live
-- entry table at presentation time, so a decoration persists even when
-- no matching entry exists yet. Mirrored by
-- tanahpedia_alter_mention_decoration.sql for existing deployments.
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_mention_decoration`;
CREATE TABLE `tanahpedia_mention_decoration` (
    `id` char(36) NOT NULL,
    `contract_version` smallint NOT NULL DEFAULT 1,
    `source_kind` enum('pasuk', 'article') NOT NULL,
    `perek_id` int DEFAULT NULL,
    `pasuk_number` int DEFAULT NULL,
    `segment_start` int DEFAULT NULL,
    `segment_end` int DEFAULT NULL,
    `article_id` mediumint DEFAULT NULL,
    `content_hash` char(64) DEFAULT NULL,
    `span_start` int DEFAULT NULL,
    `span_end` int DEFAULT NULL,
    `surface` varchar(255) NOT NULL,
    -- Natural dedupe key (md5 over source_kind + coordinates + model_revision):
    -- lets repeat imports upsert idempotently even though the pasuk/article
    -- coordinate halves are mutually NULL.
    `dedupe_key` char(32) NOT NULL,
    `intended_name` varchar(255) NOT NULL,
    `entity_type` enum(
        'PERSON',
        'PLACE',
        'EVENT',
        'WAR',
        'ANIMAL',
        'OBJECT',
        'TEMPLE_TOOL',
        'PLANT',
        'ASTRONOMICAL_OBJECT',
        'SAYING',
        'SEFER',
        'PROPHECY',
        'NATION'
    ) NOT NULL,
    `disambiguation` varchar(255) DEFAULT NULL,
    `confidence` decimal(4,3) DEFAULT NULL,
    `acceptance` enum('auto', 'manual', 'held', 'rejected') NOT NULL DEFAULT 'auto',
    `model_revision` varchar(255) NOT NULL,
    `source_hash` char(64) NOT NULL,
    `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_decoration_dedupe` (`dedupe_key`),
    KEY `idx_decoration_pasuk` (`source_kind`, `perek_id`, `pasuk_number`),
    KEY `idx_decoration_article` (`source_kind`, `article_id`),
    KEY `idx_decoration_intended_name` (`intended_name`),
    KEY `idx_decoration_perek` (`perek_id`),
    CONSTRAINT `fk_decoration_perek` FOREIGN KEY (`perek_id`) REFERENCES `tanah_perek` (`id`),
    KEY `idx_decoration_article_id` (`article_id`),
    CONSTRAINT `fk_decoration_article` FOREIGN KEY (`article_id`) REFERENCES `tanah_article` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- ENTRY SYSTEM
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_entry`;
CREATE TABLE `tanahpedia_entry` (
    `id` char(36) NOT NULL,
    `unique_name` varchar(255) NOT NULL,
    -- Mention-resolution key: unique_name with hyphens as spaces (the
    -- pipeline's space-separated intended_name contract). Indexed so
    -- tanahpedia_mention_decoration.intended_name joins stay sargable.
    `normalized_name` varchar(255) GENERATED ALWAYS AS (REPLACE(`unique_name`, '-', ' ')) VIRTUAL COMMENT 'Mention-resolution key: unique_name with hyphens as spaces',
    `title` varchar(255) NOT NULL,
    `content` mediumtext,
    `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_entry_unique_name` (`unique_name`),
    KEY `idx_entry_normalized_name` (`normalized_name`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_entry_synonym`;
CREATE TABLE `tanahpedia_entry_synonym` (
    `id` char(36) NOT NULL,
    `name` varchar(255) NOT NULL,
    -- Same mention-resolution contract as tanahpedia_entry.normalized_name.
    `normalized_name` varchar(255) GENERATED ALWAYS AS (REPLACE(`name`, '-', ' ')) VIRTUAL COMMENT 'Mention-resolution key: name with hyphens as spaces',
    `entry_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_entry_synonym_name` (`name`),
    KEY `idx_synonym_normalized_name` (`normalized_name`),
    KEY `idx_entry_synonym_entry` (`entry_id`),
    CONSTRAINT `fk_entry_synonym_entry` FOREIGN KEY (`entry_id`) REFERENCES `tanahpedia_entry` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_entry_synonym_disambiguation`;
CREATE TABLE `tanahpedia_entry_synonym_disambiguation` (
    `id` char(36) NOT NULL,
    `synonym_id` char(36) NOT NULL,
    `entry_id` char(36) NOT NULL,
    `disambiguation_label` varchar(255) NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_synonym_disambig_synonym` (`synonym_id`),
    KEY `idx_synonym_disambig_entry` (`entry_id`),
    CONSTRAINT `fk_synonym_disambig_synonym` FOREIGN KEY (`synonym_id`) REFERENCES `tanahpedia_entry_synonym` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_synonym_disambig_entry` FOREIGN KEY (`entry_id`) REFERENCES `tanahpedia_entry` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_entry_entity`;
CREATE TABLE `tanahpedia_entry_entity` (
    `id` char(36) NOT NULL,
    `entry_id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_entry_entity_pair` (`entry_id`, `entity_id`),
    KEY `idx_entry_entity_entry` (`entry_id`),
    KEY `idx_entry_entity_entity` (`entity_id`),
    CONSTRAINT `fk_entry_entity_entry` FOREIGN KEY (`entry_id`) REFERENCES `tanahpedia_entry` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_entry_entity_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- Wiki-style revision history for entry content, plus a proposal queue for
-- EXTERNAL AI clients. Every applied content change (admin save, LLM-assistant
-- apply, external apply) is an immutable APPLIED row; `entry_id` NULL = the
-- revision proposes a brand-new entry. `status` is a free-text lifecycle marker
-- (PENDING / APPLIED / REJECTED) kept as a string to avoid an enum migration.
-- `base_revision_id` records the APPLIED head the change was based on, for
-- optimistic concurrency and restore auditing; it is deliberately not a
-- foreign key so revision rows never block each other's lifecycle.
DROP TABLE IF EXISTS `tanahpedia_entry_revision`;
CREATE TABLE `tanahpedia_entry_revision` (
    `id` char(36) NOT NULL,
    `entry_id` char(36) DEFAULT NULL COMMENT 'NULL = proposes a new entry',
    `proposed_unique_name` varchar(255) DEFAULT NULL,
    `proposed_title` varchar(255) DEFAULT NULL,
    `proposed_content` mediumtext,
    `source` varchar(255) NOT NULL COMMENT 'Writer identifier: admin, llm-assistant, or external AI client id',
    `notes` text COMMENT 'AI rationale / notes for the human editor',
    `status` varchar(20) NOT NULL DEFAULT 'PENDING',
    `base_revision_id` char(36) DEFAULT NULL COMMENT 'APPLIED head this change was based on',
    `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_entry_revision_entry` (`entry_id`),
    KEY `idx_entry_revision_status` (`status`),
    CONSTRAINT `fk_entry_revision_entry` FOREIGN KEY (`entry_id`) REFERENCES `tanahpedia_entry` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- IMAGES (issue #3769)
-- The asset + provenance live once in tanahpedia_image; the two link tables
-- attach it to an entity and/or an entry with per-link sort order and a
-- primary flag. `primary_owner` is a generated column enforcing at most one
-- primary link per owner. permission_evidence is private editorial metadata
-- — never returned by public readers. Mirrored by
-- tanahpedia_images_upgrade.sql for existing deployments.
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_entity_image`;
DROP TABLE IF EXISTS `tanahpedia_entry_image`;
DROP TABLE IF EXISTS `tanahpedia_image`;
CREATE TABLE `tanahpedia_image` (
    `id` char(36) NOT NULL,
    `url` varchar(1024) NOT NULL COMMENT 'Served asset URL (CDN/S3 public object or external host)',
    `width` smallint unsigned DEFAULT NULL,
    `height` smallint unsigned DEFAULT NULL,
    `alt_text` varchar(500) NOT NULL,
    `caption` varchar(500) DEFAULT NULL,
    `creator` varchar(255) DEFAULT NULL COMMENT 'Artist / photographer when known',
    `credit_line` varchar(500) DEFAULT NULL COMMENT 'Concise display credit line',
    `source_name` varchar(255) DEFAULT NULL COMMENT 'Holding collection/site, e.g. Wikimedia Commons',
    `source_url` varchar(1024) DEFAULT NULL COMMENT 'Source item page URL',
    `license_name` varchar(255) DEFAULT NULL COMMENT 'License / rights statement; NULL when public domain',
    `license_url` varchar(1024) DEFAULT NULL,
    `is_public_domain` tinyint(1) NOT NULL DEFAULT 0,
    `modifications` varchar(500) DEFAULT NULL COMMENT 'Changes from the source item, e.g. crops',
    `permission_evidence` text COMMENT 'PRIVATE: permission/public-domain evidence; never publicly exposed',
    `is_public` tinyint(1) NOT NULL DEFAULT 0 COMMENT 'Published to readers only after evidence is recorded',
    `revision` int NOT NULL DEFAULT 1 COMMENT 'Optimistic editor revision; increments on every asset write',
    `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    CONSTRAINT `ck_image_rights_state` CHECK (`is_public_domain` = 0 OR (`license_name` IS NULL AND `license_url` IS NULL))
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
CREATE TABLE `tanahpedia_entity_image` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    `image_id` char(36) NOT NULL,
    `sort_order` smallint NOT NULL DEFAULT 0,
    `is_primary` tinyint(1) NOT NULL DEFAULT 0,
    `primary_owner` char(36) GENERATED ALWAYS AS (IF(`is_primary` = 1, `entity_id`, NULL)) VIRTUAL COMMENT 'Unique-primary guard: entity_id when this row is primary, else NULL',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_entity_image_pair` (`entity_id`, `image_id`),
    UNIQUE KEY `uk_entity_image_primary` (`primary_owner`),
    KEY `idx_entity_image_entity` (`entity_id`, `sort_order`),
    KEY `idx_entity_image_image` (`image_id`),
    CONSTRAINT `fk_entity_image_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_entity_image_image` FOREIGN KEY (`image_id`) REFERENCES `tanahpedia_image` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
CREATE TABLE `tanahpedia_entry_image` (
    `id` char(36) NOT NULL,
    `entry_id` char(36) NOT NULL,
    `image_id` char(36) NOT NULL,
    `sort_order` smallint NOT NULL DEFAULT 0,
    `is_primary` tinyint(1) NOT NULL DEFAULT 0,
    `primary_owner` char(36) GENERATED ALWAYS AS (IF(`is_primary` = 1, `entry_id`, NULL)) VIRTUAL COMMENT 'Unique-primary guard: entry_id when this row is primary, else NULL',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_entry_image_pair` (`entry_id`, `image_id`),
    UNIQUE KEY `uk_entry_image_primary` (`primary_owner`),
    KEY `idx_entry_image_entry` (`entry_id`, `sort_order`),
    KEY `idx_entry_image_image` (`image_id`),
    CONSTRAINT `fk_entry_image_entry` FOREIGN KEY (`entry_id`) REFERENCES `tanahpedia_entry` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_entry_image_image` FOREIGN KEY (`image_id`) REFERENCES `tanahpedia_image` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- PLACE
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_place`;
CREATE TABLE `tanahpedia_place` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_place_entity` (`entity_id`),
    CONSTRAINT `fk_place_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_place_identification`;
CREATE TABLE `tanahpedia_place_identification` (
    `id` char(36) NOT NULL,
    `place_id` char(36) NOT NULL,
    `modern_name` varchar(255) DEFAULT NULL,
    `latitude` decimal(10, 8) DEFAULT NULL,
    `longitude` decimal(11, 8) DEFAULT NULL,
    `polygon` json DEFAULT NULL COMMENT 'Optional GeoJSON Polygon geometry, coordinates in longitude/latitude order',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_place_ident_place` (`place_id`),
    CONSTRAINT `fk_place_ident_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- NATION
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_nation`;
CREATE TABLE `tanahpedia_nation` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_nation_entity` (`entity_id`),
    CONSTRAINT `fk_nation_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_nation_source_nation`;
CREATE TABLE `tanahpedia_nation_source_nation` (
    `id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `source_nation_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_nation_source_nation` (`nation_id`),
    KEY `idx_nation_source_source` (`source_nation_id`),
    CONSTRAINT `fk_nation_source_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_nation_source_source` FOREIGN KEY (`source_nation_id`) REFERENCES `tanahpedia_nation` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_nation_territory`;
CREATE TABLE `tanahpedia_nation_territory` (
    `id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `place_id` char(36) NOT NULL,
    `start_date` int DEFAULT NULL COMMENT 'YYYYMMDD format',
    `end_date` int DEFAULT NULL COMMENT 'YYYYMMDD format',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_nation_territory_nation` (`nation_id`),
    KEY `idx_nation_territory_place` (`place_id`),
    CONSTRAINT `fk_nation_territory_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_nation_territory_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- PERSON
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_person`;
CREATE TABLE `tanahpedia_person` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_person_entity` (`entity_id`),
    CONSTRAINT `fk_person_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_lookup_name_type`;
CREATE TABLE `tanahpedia_lookup_name_type` (
    `id` char(36) NOT NULL,
    `name` varchar(50) NOT NULL,
    PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_name`;
CREATE TABLE `tanahpedia_person_name` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `name` varchar(255) NOT NULL,
    `name_type_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_name_person` (`person_id`),
    KEY `idx_person_name_type` (`name_type_id`),
    CONSTRAINT `fk_person_name_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_person_name_type` FOREIGN KEY (`name_type_id`) REFERENCES `tanahpedia_lookup_name_type` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_name_giver_person`;
CREATE TABLE `tanahpedia_person_name_giver_person` (
    `id` char(36) NOT NULL,
    `person_name_id` char(36) NOT NULL,
    `giver_person_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_name_giver_person_name` (`person_name_id`),
    KEY `idx_name_giver_person` (`giver_person_id`),
    CONSTRAINT `fk_name_giver_person_name` FOREIGN KEY (`person_name_id`) REFERENCES `tanahpedia_person_name` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_name_giver_person` FOREIGN KEY (`giver_person_id`) REFERENCES `tanahpedia_person` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_name_giver_god`;
CREATE TABLE `tanahpedia_person_name_giver_god` (
    `id` char(36) NOT NULL,
    `person_name_id` char(36) NOT NULL,
    `god_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_name_giver_god_name` (`person_name_id`),
    CONSTRAINT `fk_name_giver_god_name` FOREIGN KEY (`person_name_id`) REFERENCES `tanahpedia_person_name` (`id`) ON DELETE CASCADE,
    KEY `idx_name_giver_god_god` (`god_id`),
    CONSTRAINT `fk_name_giver_god` FOREIGN KEY (`god_id`) REFERENCES `tanahpedia_god` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_sex`;
CREATE TABLE `tanahpedia_person_sex` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `sex` enum('MALE', 'FEMALE', 'UNKNOWN') NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_sex_person` (`person_id`),
    CONSTRAINT `fk_person_sex_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_birth_date`;
CREATE TABLE `tanahpedia_person_birth_date` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `birth_date` int NOT NULL COMMENT 'YYYYMMDD format, see docs',
    `month_day` int GENERATED ALWAYS AS (IF(`birth_date` > 0 AND `birth_date` <> 99991229, `birth_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of birth_date, NULL for sentinels',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_birth_date_person` (`person_id`),
    KEY `idx_person_birth_date_month_day` (`month_day`),
    CONSTRAINT `fk_person_birth_date_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_death_date`;
CREATE TABLE `tanahpedia_person_death_date` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `death_date` int NOT NULL COMMENT 'YYYYMMDD format, -1 = not yet (Eliyahu)',
    `month_day` int GENERATED ALWAYS AS (IF(`death_date` > 0 AND `death_date` <> 99991229, `death_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of death_date, NULL for sentinels',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_death_date_person` (`person_id`),
    KEY `idx_person_death_date_month_day` (`month_day`),
    CONSTRAINT `fk_person_death_date_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_death_cause`;
CREATE TABLE `tanahpedia_person_death_cause` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `death_cause` varchar(255) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_death_cause_person` (`person_id`),
    CONSTRAINT `fk_person_death_cause_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_birth_place`;
CREATE TABLE `tanahpedia_person_birth_place` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `place_id` char(36) DEFAULT NULL COMMENT 'Linked place; exactly one of place_id/place_text is set',
    `place_text` varchar(255) DEFAULT NULL COMMENT 'Free-text place when no place entity exists',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_birth_place_person` (`person_id`),
    KEY `idx_person_birth_place_place` (`place_id`),
    CONSTRAINT `fk_person_birth_place_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_person_birth_place_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_death_place`;
CREATE TABLE `tanahpedia_person_death_place` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `place_id` char(36) DEFAULT NULL COMMENT 'Linked place; exactly one of place_id/place_text is set',
    `place_text` varchar(255) DEFAULT NULL COMMENT 'Free-text place when no place entity exists',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_death_place_person` (`person_id`),
    KEY `idx_person_death_place_place` (`place_id`),
    CONSTRAINT `fk_person_death_place_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_person_death_place_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_activity_place`;
CREATE TABLE `tanahpedia_person_activity_place` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `place_id` char(36) DEFAULT NULL COMMENT 'Linked place; exactly one of place_id/place_text is set',
    `place_text` varchar(255) DEFAULT NULL COMMENT 'Free-text place when no place entity exists',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_activity_place_person` (`person_id`),
    KEY `idx_person_activity_place_place` (`place_id`),
    CONSTRAINT `fk_person_activity_place_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_person_activity_place_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- PERSON ROLES (non-exclusive: a person can hold multiple roles)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_person_role_prophet`;
CREATE TABLE `tanahpedia_person_role_prophet` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_prophet_person` (`person_id`),
    CONSTRAINT `fk_prophet_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_role_king`;
CREATE TABLE `tanahpedia_person_role_king` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_king_person` (`person_id`),
    CONSTRAINT `fk_king_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_role_commentator`;
CREATE TABLE `tanahpedia_person_role_commentator` (
    `id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_commentator_person` (`person_id`),
    CONSTRAINT `fk_commentator_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_king_reign`;
CREATE TABLE `tanahpedia_king_reign` (
    `id` char(36) NOT NULL,
    `king_role_id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `start_date` int DEFAULT NULL COMMENT 'YYYYMMDD Hebrew, reign start',
    `end_date` int DEFAULT NULL COMMENT 'YYYYMMDD Hebrew, reign end',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_king_reign_king` (`king_role_id`),
    KEY `idx_king_reign_nation` (`nation_id`),
    CONSTRAINT `fk_king_reign_king` FOREIGN KEY (`king_role_id`) REFERENCES `tanahpedia_person_role_king` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_king_reign_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- EVENT
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_event`;
CREATE TABLE `tanahpedia_event` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_event_entity` (`entity_id`),
    CONSTRAINT `fk_event_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_event_place`;
CREATE TABLE `tanahpedia_event_place` (
    `id` char(36) NOT NULL,
    `event_id` char(36) NOT NULL,
    `place_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_event_place_event` (`event_id`),
    KEY `idx_event_place_place` (`place_id`),
    CONSTRAINT `fk_event_place_event` FOREIGN KEY (`event_id`) REFERENCES `tanahpedia_event` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_event_place_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_event_date_range`;
CREATE TABLE `tanahpedia_event_date_range` (
    `id` char(36) NOT NULL,
    `event_id` char(36) NOT NULL,
    `start_date` int DEFAULT NULL COMMENT 'YYYYMMDD format',
    `end_date` int DEFAULT NULL COMMENT 'YYYYMMDD format',
    `start_month_day` int GENERATED ALWAYS AS (IF(`start_date` > 0 AND `start_date` <> 99991229, `start_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of start_date, NULL for sentinels',
    `end_month_day` int GENERATED ALWAYS AS (IF(`end_date` > 0 AND `end_date` <> 99991229, `end_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of end_date, NULL for sentinels',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_event_date_range_event` (`event_id`),
    KEY `idx_event_date_range_start_month_day` (`start_month_day`),
    KEY `idx_event_date_range_end_month_day` (`end_month_day`),
    CONSTRAINT `fk_event_date_range_event` FOREIGN KEY (`event_id`) REFERENCES `tanahpedia_event` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- WAR (extends Event)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_war`;
CREATE TABLE `tanahpedia_war` (
    `id` char(36) NOT NULL,
    `event_id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_war_event` (`event_id`),
    UNIQUE KEY `uk_war_entity` (`entity_id`),
    CONSTRAINT `fk_war_event` FOREIGN KEY (`event_id`) REFERENCES `tanahpedia_event` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_war_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_war_side`;
CREATE TABLE `tanahpedia_war_side` (
    `id` char(36) NOT NULL,
    `war_id` char(36) NOT NULL,
    `side_number` int NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_war_side_war` (`war_id`),
    CONSTRAINT `fk_war_side_war` FOREIGN KEY (`war_id`) REFERENCES `tanahpedia_war` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_war_side_participant_person`;
CREATE TABLE `tanahpedia_war_side_participant_person` (
    `id` char(36) NOT NULL,
    `war_side_id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_war_side_part_person_side` (`war_side_id`),
    KEY `idx_war_side_part_person_person` (`person_id`),
    CONSTRAINT `fk_war_side_part_person_side` FOREIGN KEY (`war_side_id`) REFERENCES `tanahpedia_war_side` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_war_side_part_person_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_war_side_participant_nation`;
CREATE TABLE `tanahpedia_war_side_participant_nation` (
    `id` char(36) NOT NULL,
    `war_side_id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_war_side_part_nation_side` (`war_side_id`),
    KEY `idx_war_side_part_nation_nation` (`nation_id`),
    CONSTRAINT `fk_war_side_part_nation_side` FOREIGN KEY (`war_side_id`) REFERENCES `tanahpedia_war_side` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_war_side_part_nation_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- ANIMAL
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_animal`;
CREATE TABLE `tanahpedia_animal` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_animal_entity` (`entity_id`),
    CONSTRAINT `fk_animal_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_animal_kind`;
CREATE TABLE `tanahpedia_animal_kind` (
    `id` char(36) NOT NULL,
    `animal_id` char(36) NOT NULL,
    `kind` enum('BEHEMA', 'CHAYA', 'OF', 'SHERETZ') NOT NULL COMMENT 'בהמה/חיה/עוף/שרץ',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_animal_kind` (`animal_id`),
    CONSTRAINT `fk_animal_kind_animal` FOREIGN KEY (`animal_id`) REFERENCES `tanahpedia_animal` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_animal_purity`;
CREATE TABLE `tanahpedia_animal_purity` (
    `id` char(36) NOT NULL,
    `animal_id` char(36) NOT NULL,
    `purity` enum('TAHOR', 'TAMEH') NOT NULL COMMENT 'טהור/טמא',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_animal_purity` (`animal_id`),
    CONSTRAINT `fk_animal_purity_animal` FOREIGN KEY (`animal_id`) REFERENCES `tanahpedia_animal` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- OBJECT
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_object`;
CREATE TABLE `tanahpedia_object` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_object_entity` (`entity_id`),
    CONSTRAINT `fk_object_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- TEMPLE_TOOL (extends Object)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_temple_tool`;
CREATE TABLE `tanahpedia_temple_tool` (
    `id` char(36) NOT NULL,
    `object_id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_temple_tool_object` (`object_id`),
    UNIQUE KEY `uk_temple_tool_entity` (`entity_id`),
    CONSTRAINT `fk_temple_tool_object` FOREIGN KEY (`object_id`) REFERENCES `tanahpedia_object` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_temple_tool_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- 3D MODEL (for Object, Temple Tool, Animal, Plant)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_3d_model`;
CREATE TABLE `tanahpedia_3d_model` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    `blob_key` varchar(500) NOT NULL COMMENT 'S3/blob storage key',
    `format` varchar(50) NOT NULL COMMENT 'glTF, GLB, OBJ, etc.',
    `label` varchar(255) DEFAULT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_3d_model_entity` (`entity_id`),
    CONSTRAINT `fk_3d_model_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- CATEGORY HOMEPAGE
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_category_homepage`;
CREATE TABLE `tanahpedia_category_homepage` (
    `id` char(36) NOT NULL,
    `entity_type` enum(
        'PERSON',
        'PLACE',
        'EVENT',
        'WAR',
        'ANIMAL',
        'OBJECT',
        'TEMPLE_TOOL',
        'PLANT',
        'ASTRONOMICAL_OBJECT',
        'SAYING',
        'SEFER',
        'PROPHECY',
        'NATION'
    ) NOT NULL,
    `layout_type` varchar(50) NOT NULL COMMENT 'LIST, MAP, GALLERY, TIMELINE, etc.',
    `config` json DEFAULT NULL COMMENT 'Layout-specific config (map center/zoom, gallery columns, etc.)',
    `content` mediumtext COMMENT 'Optional rich-text intro/description',
    `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_category_homepage_entity_type` (`entity_type`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- PLANT
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_plant`;
CREATE TABLE `tanahpedia_plant` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_plant_entity` (`entity_id`),
    CONSTRAINT `fk_plant_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_plant_creation_day`;
CREATE TABLE `tanahpedia_plant_creation_day` (
    `id` char(36) NOT NULL,
    `plant_id` char(36) NOT NULL,
    `creation_day` tinyint NOT NULL COMMENT '1-6, Bereishit creation day',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_plant_creation_day_plant` (`plant_id`),
    CONSTRAINT `fk_plant_creation_day_plant` FOREIGN KEY (`plant_id`) REFERENCES `tanahpedia_plant` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- ASTRONOMICAL_OBJECT
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_astronomical_object`;
CREATE TABLE `tanahpedia_astronomical_object` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_astronomical_object_entity` (`entity_id`),
    CONSTRAINT `fk_astronomical_object_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_astronomical_object_creation_day`;
CREATE TABLE `tanahpedia_astronomical_object_creation_day` (
    `id` char(36) NOT NULL,
    `astronomical_object_id` char(36) NOT NULL,
    `creation_day` tinyint NOT NULL COMMENT '1-6, Bereishit creation day',
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_astro_creation_day_astro` (`astronomical_object_id`),
    CONSTRAINT `fk_astro_creation_day_astro` FOREIGN KEY (`astronomical_object_id`) REFERENCES `tanahpedia_astronomical_object` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- SEFER
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_sefer`;
CREATE TABLE `tanahpedia_sefer` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_sefer_entity` (`entity_id`),
    CONSTRAINT `fk_sefer_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_sefer_tanah_match`;
CREATE TABLE `tanahpedia_sefer_tanah_match` (
    `id` char(36) NOT NULL,
    `sefer_id` char(36) NOT NULL,
    `tanah_sefer_id` int NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_sefer_tanah_match_sefer` (`sefer_id`),
    KEY `idx_sefer_tanah_match_tanah` (`tanah_sefer_id`),
    CONSTRAINT `fk_sefer_tanah_match_sefer` FOREIGN KEY (`sefer_id`) REFERENCES `tanahpedia_sefer` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_sefer_tanah_match_tanah` FOREIGN KEY (`tanah_sefer_id`) REFERENCES `tanah_sefer` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- TANAH_SEFER (sub-type of SEFER – a Sefer that is part of the Tanah canon)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_tanah_sefer`;
CREATE TABLE `tanahpedia_tanah_sefer` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    `tanah_sefer_id` int NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_tanah_sefer_entity` (`entity_id`),
    UNIQUE KEY `uk_tanah_sefer_tanah` (`tanah_sefer_id`),
    CONSTRAINT `fk_tanah_sefer_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_tanah_sefer_tanah` FOREIGN KEY (`tanah_sefer_id`) REFERENCES `tanah_sefer` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- SAYING
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_saying`;
CREATE TABLE `tanahpedia_saying` (
    `id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    `content` text,
    `saying_date` int DEFAULT NULL COMMENT 'YYYYMMDD Hebrew date; 00 for unknown components',
    `month_day` int GENERATED ALWAYS AS (IF(`saying_date` > 0 AND `saying_date` <> 99991229, `saying_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of saying_date, NULL for sentinels',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_saying_entity` (`entity_id`),
    KEY `idx_saying_month_day` (`month_day`),
    CONSTRAINT `fk_saying_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_saying_location`;
CREATE TABLE `tanahpedia_saying_location` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `place_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_saying_location_saying` (`saying_id`),
    KEY `idx_saying_location_place` (`place_id`),
    CONSTRAINT `fk_saying_location_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_saying_location_place` FOREIGN KEY (`place_id`) REFERENCES `tanahpedia_place` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_saying_speaker_person`;
CREATE TABLE `tanahpedia_saying_speaker_person` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_saying_speaker_person_saying` (`saying_id`),
    KEY `idx_saying_speaker_person_person` (`person_id`),
    CONSTRAINT `fk_saying_speaker_person_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_saying_speaker_person_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_saying_speaker_nation`;
CREATE TABLE `tanahpedia_saying_speaker_nation` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_saying_speaker_nation_saying` (`saying_id`),
    KEY `idx_saying_speaker_nation_nation` (`nation_id`),
    CONSTRAINT `fk_saying_speaker_nation_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_saying_speaker_nation_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_saying_speaker_god`;
CREATE TABLE `tanahpedia_saying_speaker_god` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `god_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_saying_speaker_god_saying` (`saying_id`),
    CONSTRAINT `fk_saying_speaker_god_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    KEY `idx_saying_speaker_god_god` (`god_id`),
    CONSTRAINT `fk_saying_speaker_god_god` FOREIGN KEY (`god_id`) REFERENCES `tanahpedia_god` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_saying_audience_person`;
CREATE TABLE `tanahpedia_saying_audience_person` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_saying_audience_person_saying` (`saying_id`),
    KEY `idx_saying_audience_person_person` (`person_id`),
    CONSTRAINT `fk_saying_audience_person_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_saying_audience_person_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_saying_audience_nation`;
CREATE TABLE `tanahpedia_saying_audience_nation` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_saying_audience_nation_saying` (`saying_id`),
    KEY `idx_saying_audience_nation_nation` (`nation_id`),
    CONSTRAINT `fk_saying_audience_nation_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_saying_audience_nation_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- PROPHECY (extends Saying)
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_prophecy`;
CREATE TABLE `tanahpedia_prophecy` (
    `id` char(36) NOT NULL,
    `saying_id` char(36) NOT NULL,
    `entity_id` char(36) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_prophecy_saying` (`saying_id`),
    UNIQUE KEY `uk_prophecy_entity` (`entity_id`),
    CONSTRAINT `fk_prophecy_saying` FOREIGN KEY (`saying_id`) REFERENCES `tanahpedia_saying` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_prophecy_entity` FOREIGN KEY (`entity_id`) REFERENCES `tanahpedia_entity` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_prophecy_is_good`;
CREATE TABLE `tanahpedia_prophecy_is_good` (
    `id` char(36) NOT NULL,
    `prophecy_id` char(36) NOT NULL,
    `is_good` tinyint(1) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_prophecy_is_good_prophecy` (`prophecy_id`),
    CONSTRAINT `fk_prophecy_is_good_prophecy` FOREIGN KEY (`prophecy_id`) REFERENCES `tanahpedia_prophecy` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_prophecy_prophet`;
CREATE TABLE `tanahpedia_prophecy_prophet` (
    `id` char(36) NOT NULL,
    `prophecy_id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_prophecy_prophet_prophecy` (`prophecy_id`),
    KEY `idx_prophecy_prophet_person` (`person_id`),
    CONSTRAINT `fk_prophecy_prophet_prophecy` FOREIGN KEY (`prophecy_id`) REFERENCES `tanahpedia_prophecy` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_prophecy_prophet_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_prophecy_recipient_person`;
CREATE TABLE `tanahpedia_prophecy_recipient_person` (
    `id` char(36) NOT NULL,
    `prophecy_id` char(36) NOT NULL,
    `person_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_prophecy_recip_person_prophecy` (`prophecy_id`),
    KEY `idx_prophecy_recip_person_person` (`person_id`),
    CONSTRAINT `fk_prophecy_recip_person_prophecy` FOREIGN KEY (`prophecy_id`) REFERENCES `tanahpedia_prophecy` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_prophecy_recip_person_person` FOREIGN KEY (`person_id`) REFERENCES `tanahpedia_person` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_prophecy_recipient_nation`;
CREATE TABLE `tanahpedia_prophecy_recipient_nation` (
    `id` char(36) NOT NULL,
    `prophecy_id` char(36) NOT NULL,
    `nation_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_prophecy_recip_nation_prophecy` (`prophecy_id`),
    KEY `idx_prophecy_recip_nation_nation` (`nation_id`),
    CONSTRAINT `fk_prophecy_recip_nation_prophecy` FOREIGN KEY (`prophecy_id`) REFERENCES `tanahpedia_prophecy` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_prophecy_recip_nation_nation` FOREIGN KEY (`nation_id`) REFERENCES `tanahpedia_nation` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
-- -------------------------------------------
-- FAMILY RELATIONSHIPS
-- -------------------------------------------
DROP TABLE IF EXISTS `tanahpedia_lookup_union_type`;
CREATE TABLE `tanahpedia_lookup_union_type` (
    `id` char(36) NOT NULL,
    `name` varchar(50) NOT NULL,
    PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_lookup_union_end_reason`;
CREATE TABLE `tanahpedia_lookup_union_end_reason` (
    `id` char(36) NOT NULL,
    `name` varchar(50) NOT NULL,
    PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_union`;
CREATE TABLE `tanahpedia_person_union` (
    `id` char(36) NOT NULL,
    `person1_id` char(36) NOT NULL,
    `person2_id` char(36) NOT NULL,
    `union_type_id` char(36) NOT NULL,
    `union_order` int DEFAULT NULL,
    `start_date` int DEFAULT NULL COMMENT 'YYYYMMDD format',
    `end_date` int DEFAULT NULL COMMENT 'YYYYMMDD format',
    `start_month_day` int GENERATED ALWAYS AS (IF(`start_date` > 0 AND `start_date` <> 99991229, `start_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of start_date, NULL for sentinels',
    `end_month_day` int GENERATED ALWAYS AS (IF(`end_date` > 0 AND `end_date` <> 99991229, `end_date` % 10000, NULL)) VIRTUAL COMMENT 'Anniversary key: month*100+day of end_date, NULL for sentinels',
    `end_reason_id` char(36) DEFAULT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    `source_citation` varchar(400) DEFAULT NULL,
    `person_source_citation` varchar(400) DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_person_union_person1` (`person1_id`),
    KEY `idx_person_union_person2` (`person2_id`),
    KEY `idx_person_union_type` (`union_type_id`),
    KEY `idx_person_union_start_month_day` (`start_month_day`),
    KEY `idx_person_union_end_month_day` (`end_month_day`),
    CONSTRAINT `fk_person_union_person1` FOREIGN KEY (`person1_id`) REFERENCES `tanahpedia_person` (`id`),
    CONSTRAINT `fk_person_union_person2` FOREIGN KEY (`person2_id`) REFERENCES `tanahpedia_person` (`id`),
    CONSTRAINT `fk_person_union_type` FOREIGN KEY (`union_type_id`) REFERENCES `tanahpedia_lookup_union_type` (`id`),
    KEY `idx_person_union_end_reason` (`end_reason_id`),
    CONSTRAINT `fk_person_union_end_reason` FOREIGN KEY (`end_reason_id`) REFERENCES `tanahpedia_lookup_union_end_reason` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_lookup_parent_child_type`;
CREATE TABLE `tanahpedia_lookup_parent_child_type` (
    `id` char(36) NOT NULL,
    `name` varchar(50) NOT NULL,
    PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_lookup_parent_role`;
CREATE TABLE `tanahpedia_lookup_parent_role` (
    `id` char(36) NOT NULL,
    `name` varchar(50) NOT NULL,
    PRIMARY KEY (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
DROP TABLE IF EXISTS `tanahpedia_person_parent_child`;
CREATE TABLE `tanahpedia_person_parent_child` (
    `id` char(36) NOT NULL,
    `parent_id` char(36) NOT NULL,
    `child_id` char(36) NOT NULL,
    `relationship_type_id` char(36) NOT NULL,
    `parent_role_id` char(36) NOT NULL,
    `alt_group_id` char(36) DEFAULT NULL,
    `source_citation` varchar(400) DEFAULT NULL,
    `birth_order` int DEFAULT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_parent_child_parent` (`parent_id`),
    KEY `idx_parent_child_child` (`child_id`),
    KEY `idx_parent_child_type` (`relationship_type_id`),
    KEY `idx_parent_child_role` (`parent_role_id`),
    CONSTRAINT `fk_parent_child_parent` FOREIGN KEY (`parent_id`) REFERENCES `tanahpedia_person` (`id`),
    CONSTRAINT `fk_parent_child_child` FOREIGN KEY (`child_id`) REFERENCES `tanahpedia_person` (`id`),
    CONSTRAINT `fk_parent_child_type` FOREIGN KEY (`relationship_type_id`) REFERENCES `tanahpedia_lookup_parent_child_type` (`id`),
    CONSTRAINT `fk_parent_child_role` FOREIGN KEY (`parent_role_id`) REFERENCES `tanahpedia_lookup_parent_role` (`id`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */
;
/*!40101 SET SQL_MODE=@OLD_SQL_MODE */
;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */
;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */
;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */
;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */
;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */
;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */
;
