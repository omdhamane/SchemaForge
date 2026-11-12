-- Sandbox failing fixture (feature 005, T012): two constraints with the same name.
BEGIN;
CREATE TABLE customer (
    id bigint NOT NULL,
    email text NOT NULL,
    CONSTRAINT customer_pkey PRIMARY KEY (id),
    CONSTRAINT customer_pkey UNIQUE (email)
);
COMMIT;
