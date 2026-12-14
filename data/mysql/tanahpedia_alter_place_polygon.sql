-- Optional polygon geometry for Tanahpedia place identifications (issue 3881).
-- Plain MySQL has no ADD COLUMN IF NOT EXISTS clause (MariaDB-only), so use
-- the information_schema prepared-statement idiom. Safe to re-run on every
-- production deploy. Existing identification rows and pins are preserved.
SET @preparedStatement = (
        SELECT IF(
                (
                    SELECT COUNT(*)
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                        AND TABLE_NAME = 'tanahpedia_place_identification'
                        AND COLUMN_NAME = 'polygon'
                ) > 0,
                'SELECT 1',
                'ALTER TABLE tanahpedia_place_identification ADD COLUMN polygon json DEFAULT NULL COMMENT ''Optional GeoJSON Polygon geometry, coordinates in longitude/latitude order'' AFTER longitude'
            )
    );
PREPARE addPolygonToPlaceIdentification
FROM @preparedStatement;
EXECUTE addPolygonToPlaceIdentification;
DEALLOCATE PREPARE addPolygonToPlaceIdentification;
