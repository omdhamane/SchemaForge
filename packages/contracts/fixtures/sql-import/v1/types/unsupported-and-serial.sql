CREATE TABLE event (
    id bigserial PRIMARY KEY,
    small smallserial,
    n serial4,
    status mood,
    tags text[],
    at timestamp(3) with time zone,
    clock time with time zone,
    amount money,
    ratio float(10),
    wide float(40),
    code character varying(32),
    flag bool,
    span interval day to second
);
