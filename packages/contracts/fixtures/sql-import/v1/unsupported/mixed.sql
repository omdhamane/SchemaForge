-- One of every statement and clause the import doesn't keep (SC-004).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA billing;
CREATE TYPE mood AS ENUM ('ok', 'sad');
CREATE SEQUENCE order_seq;

CREATE TABLE customer (
    id bigint PRIMARY KEY,
    email text COLLATE "C" NOT NULL,
    age integer CHECK (age >= 0),
    CONSTRAINT customer_email_check CHECK (email <> '')
);

CREATE TABLE "order" (
    id bigint GENERATED ALWAYS AS IDENTITY,
    customer_id bigint REFERENCES customer DEFERRABLE INITIALLY DEFERRED,
    total numeric(10, 2) GENERATED ALWAYS AS (0) STORED,
    PRIMARY KEY (id)
) WITH (fillfactor = 70);

CREATE INDEX order_total_gist ON "order" USING gist (total);
CREATE INDEX order_lower_email ON customer ((lower(email)));
CREATE INDEX order_partial ON "order" (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX order_customer_desc ON "order" (customer_id DESC) INCLUDE (total);

ALTER TABLE customer OWNER TO app;
ALTER TABLE ONLY "order" ADD CONSTRAINT order_total_check CHECK (total >= 0);

CREATE VIEW big_orders AS SELECT * FROM "order" WHERE total > 100;
CREATE OR REPLACE FUNCTION f() RETURNS int LANGUAGE sql AS $$ SELECT 1; $$;
CREATE TRIGGER t AFTER INSERT ON "order" FOR EACH ROW EXECUTE FUNCTION f();
INSERT INTO customer (id, email) VALUES (1, 'a@example.com');
COPY customer FROM stdin;
COMMENT ON TABLE customer IS 'People';
GRANT SELECT ON customer TO reporting;
