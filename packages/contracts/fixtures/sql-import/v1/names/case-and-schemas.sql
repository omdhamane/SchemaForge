CREATE TABLE public."Customer" (Id bigint PRIMARY KEY, "Name" text);
CREATE TABLE Orders (
    id bigint PRIMARY KEY,
    customer_id bigint REFERENCES public."Customer" (id)
);
CREATE TABLE sales.invoice (id bigint);
CREATE INDEX "Orders_Customer" ON orders (customer_id);
ALTER TABLE public.orders ADD UNIQUE (customer_id);
