-- Sandbox failing fixture (feature 005, T012): a default that doesn't match the column type.
BEGIN;
CREATE TABLE account (
    id bigint NOT NULL,
    created_at date DEFAULT 'not a date',
    CONSTRAINT account_pkey PRIMARY KEY (id)
);
COMMIT;
