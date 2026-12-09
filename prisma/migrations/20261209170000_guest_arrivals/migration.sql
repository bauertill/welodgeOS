-- Each guest's own arrival (the owner, 2026-12-09: "guests can have different flights. And airport is
-- important as well"): the stay's one flight and landing time move onto each of its guests, then go.
UPDATE "RoomingStay"
SET "guests" = (
  SELECT COALESCE(jsonb_agg(g || jsonb_strip_nulls(jsonb_build_object('flight', "arrivalFlight", 'lands', "arrival")) ORDER BY i), '[]'::jsonb)
  FROM jsonb_array_elements("guests") WITH ORDINALITY AS t(g, i)
)
WHERE ("arrival" IS NOT NULL OR "arrivalFlight" IS NOT NULL) AND jsonb_typeof("guests") = 'array';

ALTER TABLE "RoomingStay" DROP COLUMN "arrival";
ALTER TABLE "RoomingStay" DROP COLUMN "arrivalFlight";
