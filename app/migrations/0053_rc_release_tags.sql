-- Release candidates (D153): an update may be to vX.Y.Z-rc.N as well as vX.Y.Z. 0035 is applied history and is not edited.
ALTER TABLE updates DROP CONSTRAINT updates_tag_check;
ALTER TABLE updates ADD CONSTRAINT updates_tag_check
  CHECK (tag ~ '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-rc\.[1-9][0-9]*)?$');  -- also names the staging folder
