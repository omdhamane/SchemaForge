-- References are resolved after the whole script is read (FR-016).
CREATE INDEX line_order_idx ON line (order_id);
ALTER TABLE line ADD CONSTRAINT line_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE;
CREATE TABLE line (order_id bigint NOT NULL, n int NOT NULL, PRIMARY KEY (order_id, n));
CREATE TABLE orders (id bigint PRIMARY KEY);
