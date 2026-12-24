-- Test fixtures for the mention-decoration pipeline (issue #2516).
--
-- ORDERING CONSTRAINT: this file must run AFTER the Tanahpedia seed chain
-- (tanahpedia_seed_data.sql + tanahpedia_legacy_migration.sql + family/place
-- data). The legacy migration is gated on `tanahpedia_entry` being empty — an
-- entry inserted before it (e.g. inside tanah_test_data.sql) makes the
-- populator skip the entire legacy seed. The db-populator therefore loads
-- this file only after apply_tanahpedia_full_seed completes, and only when
-- --skip-tanah-test-data is not set.
--
-- Two entries let e2e prove the full render contract: a resolved decoration
-- yields a dashed link, an unresolved one (יצחק has an entity but no entry)
-- stays plain text with no anchor at all.
--
-- tanahpedia_* tables are CREATE IF NOT EXISTS and survive repopulation, so
-- every fixture below uses INSERT IGNORE (the same idiom the populator applies
-- to the Tanahpedia seed) to stay re-runnable.
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO tanahpedia_entry (id, unique_name, title, content)
VALUES
    (
        'e2e00000-0000-4000-8000-0000000000e1',
        'אלהים',
        'אלהים',
        '<p>שם הדגמה לבדיקת קישורי אזכורים</p>'
    ),
    (
        'e2e00000-0000-4000-8000-0000000000e2',
        'ישראל',
        'ישראל',
        '<p>שם הדגמה לבדיקת קישורי אזכורים</p>'
    ),
    -- Moed preview fixture (#3381): the unique_name equals fixture moed
    -- 90's stored name ("מועד בדיקה"), so its detail page resolves an
    -- exact canonical entry and renders the 20-word introduction + the
    -- תנכפדיה link. The body exceeds twenty words to exercise the
    -- truncation ellipsis end-to-end; moed 92 has no matching entry and
    -- covers the absent state.
    (
        'e2e00000-0000-4000-8000-0000000000e3',
        'מועד בדיקה',
        'מועד בדיקה',
        '<p>מועד לבדיקות מערכת אחת שתיים שלוש ארבע חמש שש שבע שמונה תשע עשר אחת עשרה שתים עשרה שלוש עשרה ארבע עשרה חמש עשרה שש עשרה שבע עשרה שמונה עשרה תשע עשרה עשרים</p>'
    ),
    -- Repeated-entry fixtures for the reader link-density preferences (#3877).
    (
        'e2e00000-0000-4000-8000-0000000000e4',
        'אור',
        'אור',
        '<p>שם הדגמה לבדיקת העדפת קישורי תנכפדיה</p>'
    ),
    (
        'e2e00000-0000-4000-8000-0000000000e5',
        'ארץ',
        'ארץ',
        '<p>שם הדגמה לבדיקת העדפת קישורי תנכפדיה</p>'
    );

-- Pasuk decoration on perek 1 pasuk 1 (בראשית א א): segment 2 is אֱלֹהִ֑ים.
INSERT IGNORE INTO tanahpedia_mention_decoration (
    id,
    source_kind,
    perek_id,
    pasuk_number,
    segment_start,
    segment_end,
    surface,
    dedupe_key,
    intended_name,
    entity_type,
    acceptance,
    model_revision,
    source_hash
)
VALUES (
    'e2e00000-0000-4000-8000-0000000000d1',
    'pasuk',
    1,
    1,
    2,
    2,
    'אלהים',
    LEFT(SHA2('e2e-pasuk-elohim', 256), 32),
    'אלהים',
    'PERSON',
    'auto',
    'e2e-fixture',
    SHA2('e2e-pasuk-elohim', 256)
), (
    -- A second אלהים mention in pasuk 2 exercises "first occurrence only".
    'e2e00000-0000-4000-8000-0000000000d4',
    'pasuk',
    1,
    2,
    9,
    9,
    'אלהים',
    LEFT(SHA2('e2e-pasuk-elohim-repeat', 256), 32),
    'אלהים',
    'PERSON',
    'auto',
    'e2e-fixture',
    SHA2('e2e-pasuk-elohim-repeat', 256)
), (
    -- אור appears twice in pasuk 3 (segments 3 and 5).
    'e2e00000-0000-4000-8000-0000000000d5',
    'pasuk',
    1,
    3,
    3,
    3,
    'אור',
    LEFT(SHA2('e2e-pasuk-or-first', 256), 32),
    'אור',
    'OBJECT',
    'auto',
    'e2e-fixture',
    SHA2('e2e-pasuk-or-first', 256)
), (
    'e2e00000-0000-4000-8000-0000000000d6',
    'pasuk',
    1,
    3,
    5,
    5,
    'אור',
    LEFT(SHA2('e2e-pasuk-or-repeat', 256), 32),
    'אור',
    'OBJECT',
    'auto',
    'e2e-fixture',
    SHA2('e2e-pasuk-or-repeat', 256)
);

-- Article decorations on article 1: ישראל resolves to its entry; יצחק has no
-- entry so the same span must render as ordinary text. content_hash and
-- surface are computed from the stored column so the fixture cannot drift.
-- span_* are UTF-16 code-unit offsets; LOCATE/CHAR_LENGTH count characters,
-- which coincides for this BMP-only fixture content.
INSERT IGNORE INTO tanahpedia_mention_decoration (
    id,
    source_kind,
    article_id,
    content_hash,
    span_start,
    span_end,
    surface,
    dedupe_key,
    intended_name,
    entity_type,
    acceptance,
    model_revision,
    source_hash
)
SELECT 'e2e00000-0000-4000-8000-0000000000d2',
    'article',
    a.id,
    SHA2(a.content, 256),
    LOCATE('ישראל', a.content) - 1,
    LOCATE('ישראל', a.content) - 1 + CHAR_LENGTH('ישראל'),
    SUBSTRING(a.content, LOCATE('ישראל', a.content), CHAR_LENGTH('ישראל')),
    LEFT(SHA2('e2e-article-yisrael', 256), 32),
    'ישראל',
    'NATION',
    'auto',
    'e2e-fixture',
    SHA2(a.content, 256)
FROM tanah_article a
WHERE a.id = 1;

INSERT IGNORE INTO tanahpedia_mention_decoration (
    id,
    source_kind,
    article_id,
    content_hash,
    span_start,
    span_end,
    surface,
    dedupe_key,
    intended_name,
    entity_type,
    acceptance,
    model_revision,
    source_hash
)
SELECT 'e2e00000-0000-4000-8000-0000000000d3',
    'article',
    a.id,
    SHA2(a.content, 256),
    LOCATE('יצחק', a.content) - 1,
    LOCATE('יצחק', a.content) - 1 + CHAR_LENGTH('יצחק'),
    SUBSTRING(a.content, LOCATE('יצחק', a.content), CHAR_LENGTH('יצחק')),
    LEFT(SHA2('e2e-article-yitzchak', 256), 32),
    'יצחק',
    'PERSON',
    'auto',
    'e2e-fixture',
    SHA2(a.content, 256)
FROM tanah_article a
WHERE a.id = 1;

-- ---------------------------------------------------------------------------
-- Reading-metrics fixture (#2607) for the משה רבנו legacy entry: the website
-- e2e proves the stored estimate badge and the JSON-LD decoration on a real
-- long-form entry. 1084 counted words / 296 seconds were produced by the real
-- shared counter (calc_version 2) over the seeded entry body — the same rows
-- the admin write path and backfill persist. The entry id is random per
-- population, so the fixture keys off the stable unique_name; the upsert
-- idiom keeps repopulation idempotent because entry tables are never
-- drop-recreated.
-- ---------------------------------------------------------------------------
INSERT INTO tanahpedia_entry_metric (
        entry_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash
    )
SELECT
    id, 1084, 296, 220, 2, '7c047966a20b76aaabfaf4a06c62ba16f4fc4c0e3b0a9235dbe5cd9b7bfefdf3'
FROM tanahpedia_entry
WHERE unique_name = 'משה-רבנו'
ON DUPLICATE KEY UPDATE
    word_count = VALUES(word_count),
    estimated_seconds = VALUES(estimated_seconds),
    words_per_minute = VALUES(words_per_minute),
    calc_version = VALUES(calc_version),
    source_hash = VALUES(source_hash);

-- API e2e progress-contract fixture (#2607) for עלי הכהן: 181 counted words /
-- 50 seconds plus every ordered readable block. Like the entry metric above,
-- these values were produced by the real shared counter (calc_version 2) over
-- the seeded body. The compact entry keeps the GraphQL contract test exact
-- while still exercising multi-block ordering; the legacy entry id is random,
-- so both writes key off the stable unique_name.
INSERT INTO tanahpedia_entry_metric (
        entry_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash
    )
SELECT
    id, 181, 50, 220, 2, '47979a60455371c4a7ba83a0c018ae765deb2454bad75a397b3742b41ba14e5a'
FROM tanahpedia_entry
WHERE unique_name = 'עלי-הכהן'
ON DUPLICATE KEY UPDATE
    word_count = VALUES(word_count),
    estimated_seconds = VALUES(estimated_seconds),
    words_per_minute = VALUES(words_per_minute),
    calc_version = VALUES(calc_version),
    source_hash = VALUES(source_hash);

INSERT INTO tanahpedia_entry_metric_block (
        entry_id, block_idx, word_count, cumulative_words, calc_version
    )
SELECT
    e.id, b.block_idx, b.word_count, b.cumulative_words, b.calc_version
FROM tanahpedia_entry e
CROSS JOIN (
    SELECT 0 AS block_idx, 5 AS word_count, 5 AS cumulative_words, 2 AS calc_version
    UNION ALL SELECT 1, 4, 9, 2
    UNION ALL SELECT 2, 32, 41, 2
    UNION ALL SELECT 3, 5, 46, 2
    UNION ALL SELECT 4, 40, 86, 2
    UNION ALL SELECT 5, 5, 91, 2
    UNION ALL SELECT 6, 24, 115, 2
    UNION ALL SELECT 7, 5, 120, 2
    UNION ALL SELECT 8, 30, 150, 2
    UNION ALL SELECT 9, 1, 151, 2
    UNION ALL SELECT 10, 5, 156, 2
    UNION ALL SELECT 11, 5, 161, 2
    UNION ALL SELECT 12, 9, 170, 2
    UNION ALL SELECT 13, 5, 175, 2
    UNION ALL SELECT 14, 6, 181, 2
) b
WHERE e.unique_name = 'עלי-הכהן'
ON DUPLICATE KEY UPDATE
    word_count = VALUES(word_count),
    cumulative_words = VALUES(cumulative_words),
    calc_version = VALUES(calc_version);
