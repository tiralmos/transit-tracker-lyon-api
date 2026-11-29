-- migrate:up

-- The distinct stop sequences ("patterns") of each line, worked out once per
-- import instead of on every request: drawing the whole network needs the
-- patterns of every line, which takes seconds to compute from stop_times.
CREATE TABLE IF NOT EXISTS public.route_patterns (
  feed_code text NOT NULL,
  route_id text NOT NULL,
  direction_id integer,
  stop_ids text[] NOT NULL,
  trip_count integer NOT NULL,
  shape_id text,
  headsign text
) PARTITION BY LIST (feed_code);

CREATE INDEX IF NOT EXISTS route_patterns_route_id_idx ON public.route_patterns USING btree (route_id);

GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.route_patterns TO gtfs;
GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.route_patterns TO gtfs_import;

-- Feeds imported before this migration get their partition now. It stays
-- empty until the next import; until then the API computes the patterns on
-- the fly, like before.
DO $$
DECLARE
  feed text;
BEGIN
  FOR feed IN SELECT feed_code FROM import_metadata LOOP
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I PARTITION OF route_patterns FOR VALUES IN (%L)',
      'route_patterns__' || feed,
      feed
    );
  END LOOP;
END
$$;

-- The path each line takes in the streets, from a source other than the GTFS
-- (feeds such as TCL's have no shapes.txt). One row per published trace: a
-- line usually has one per direction, plus its variants. Not partitioned:
-- it's small and replaced as a whole for a feed.
CREATE TABLE IF NOT EXISTS public.line_traces (
  feed_code text NOT NULL,
  -- The line's public name, as in routes.route_short_name (e.g. "C13")
  line text NOT NULL,
  -- As published (e.g. "Aller" / "Retour")
  direction text,
  family text,
  name text,
  color text,
  origin text,
  destination text,
  -- [[[lon, lat], ...], ...]: one array of points per part of the trace
  coordinates jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS line_traces_feed_code_line_idx ON public.line_traces USING btree (feed_code, line);

GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.line_traces TO gtfs;
GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.line_traces TO gtfs_import;

CREATE TABLE IF NOT EXISTS public.line_traces_metadata (
  feed_code text PRIMARY KEY,
  synced_at timestamp with time zone NOT NULL,
  trace_count integer NOT NULL
);

GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.line_traces_metadata TO gtfs;
GRANT INSERT, REFERENCES, TRUNCATE, TRIGGER, UPDATE, SELECT, DELETE ON TABLE public.line_traces_metadata TO gtfs_import;

-- migrate:down

DROP TABLE IF EXISTS public.line_traces_metadata;
DROP TABLE IF EXISTS public.line_traces;
DROP TABLE IF EXISTS public.route_patterns;
