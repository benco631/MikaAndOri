-- Attendance limits: up to 10 adults and 10 children per guest (20 people together).
-- "Guest"."maxGuests" stays as planning information only and no longer limits an answer, so
-- existing values are kept as they are.
-- If a row already holds more than 10, this migration stops without changing anything.
ALTER TABLE "Guest"
  ADD CONSTRAINT "Guest_adults_max" CHECK ("adults" IS NULL OR "adults" <= 10),
  ADD CONSTRAINT "Guest_children_max" CHECK ("children" IS NULL OR "children" <= 10),
  ADD CONSTRAINT "Guest_std_adults_max" CHECK ("stdAdults" IS NULL OR "stdAdults" <= 10),
  ADD CONSTRAINT "Guest_std_children_max" CHECK ("stdChildren" IS NULL OR "stdChildren" <= 10);
