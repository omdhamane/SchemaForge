-- Sandbox failing fixture (feature 005, T012): a foreign key to a table that doesn't exist.
BEGIN;
CREATE TABLE line_item (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    CONSTRAINT line_item_pkey PRIMARY KEY (id)
);
ALTER TABLE line_item ADD CONSTRAINT line_item_order_id_fkey FOREIGN KEY (order_id) REFERENCES purchase_order (id);
COMMIT;
