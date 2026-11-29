-- migrate:up

-- What the configurator's line map needs: the kind of each line (metro,
-- tram, bus...), its text color and sort order, and the path its trips
-- follow on the map.
ALTER TABLE routes ADD COLUMN IF NOT EXISTS route_type integer;
ALTER TABLE routes ADD COLUMN IF NOT EXISTS route_text_color text;
ALTER TABLE routes ADD COLUMN IF NOT EXISTS route_sort_order integer;

ALTER TABLE trips ADD COLUMN IF NOT EXISTS shape_id text;

-- No primary key on purpose: a shapes.txt with a duplicate or missing point
-- must not make the whole import fail (the timetables matter more than the
-- drawing). Rows without coordinates are skipped when read.
CREATE TABLE IF NOT EXISTS public.shapes (
  feed_code text NOT NULL,
  shape_id text,
  shape_pt_lat double precision,
  shape_pt_lon double precision,
  shape_pt_sequence integer
) PARTITION BY LIST (feed_code);

-- Queries run against one feed's partition, so no feed_code here (like the
-- other tables' indexes).
CREATE INDEX IF NOT EXISTS shapes_shape_id_sequence_idx ON public.shapes USING btree (shape_id, shape_pt_sequence);

GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.shapes TO gtfs;
GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.shapes TO gtfs_import;

-- Feeds that were imported before this migration get their partition now,
-- so queries on it work before the next import fills it.
DO $$
DECLARE
  feed text;
BEGIN
  FOR feed IN SELECT feed_code FROM import_metadata LOOP
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I PARTITION OF shapes FOR VALUES IN (%L)',
      'shapes__' || feed,
      feed
    );
  END LOOP;
END
$$;

-- Forget what the last import downloaded, so the next sync imports the feed
-- again (even if the file didn't change) and fills the new columns.
UPDATE import_metadata SET last_modified = NULL, etag = NULL, hash = NULL;

-- migrate:down

DROP TABLE IF EXISTS public.shapes;

ALTER TABLE trips DROP COLUMN IF EXISTS shape_id;

ALTER TABLE routes DROP COLUMN IF EXISTS route_sort_order;
ALTER TABLE routes DROP COLUMN IF EXISTS route_text_color;
ALTER TABLE routes DROP COLUMN IF EXISTS route_type;
