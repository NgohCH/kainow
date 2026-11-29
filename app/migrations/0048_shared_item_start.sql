-- Sub-project 11a.4 (D145, spec §4): a shared item's planned start is part of its common part, copied to every
-- sub-project's copy with its due date. Optional, and never after the due date. A copy with own dates keeps its own
-- planned start as well as its own due date (plan call 3).
ALTER TABLE shared_items ADD COLUMN planned_start date;
ALTER TABLE shared_items ADD CONSTRAINT shared_items_start_not_after_due CHECK (planned_start IS NULL OR planned_start <= due_on);
