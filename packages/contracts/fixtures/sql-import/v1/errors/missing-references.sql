CREATE TABLE child (
    id bigint PRIMARY KEY,
    parent_id bigint REFERENCES parent (id),
    other_id bigint,
    PRIMARY KEY (other_id)
);
CREATE TABLE keyless (code text);
ALTER TABLE child ADD CONSTRAINT child_keyless_fkey FOREIGN KEY (other_id) REFERENCES keyless;
ALTER TABLE child ADD CONSTRAINT child_missing_col_fkey FOREIGN KEY (nope) REFERENCES child (id);
CREATE INDEX ghost_idx ON ghost (id);
CREATE INDEX child_missing_idx ON child (missing);
CREATE TABLE child (id bigint);
