"""The SQL Worksheet gate corpus from spike S1 (feature 018): (id, sql, expected, at).

expected: "allow", or the issue code analyze_select must report first.
at: a substring whose first occurrence is where the first issue must point (None: not checked).
Session tables: users, orders, products, order_items.
"""

TABLES = frozenset({"users", "orders", "products", "order_items"})

ALLOWED = [
    ("a01", "SELECT 1", "allow", None),
    ("a02", "SELECT * FROM users", "allow", None),
    ("a03", "select id, name from users where id = 1;", "allow", None),
    ("a04", "SELECT u.name, o.total FROM users u JOIN orders o ON o.user_id = u.id", "allow", None),
    (
        "a05",
        "SELECT u.name, o.id FROM users u LEFT JOIN orders o USING (id) WHERE o.id IS NULL",
        "allow",
        None,
    ),
    (
        "a06",
        "SELECT p.name, sum(oi.qty) FROM orders o JOIN order_items oi ON oi.order_id = o.id "
        "JOIN products p ON p.id = oi.product_id GROUP BY p.name",
        "allow",
        None,
    ),
    (
        "a07",
        "WITH big AS (SELECT * FROM orders WHERE total > 100) SELECT count(*) FROM big",
        "allow",
        None,
    ),
    (
        "a08",
        "WITH a AS (SELECT id FROM users), b AS (SELECT user_id FROM orders) "
        "SELECT * FROM a JOIN b ON a.id = b.user_id",
        "allow",
        None,
    ),
    (
        "a09",
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10) "
        "SELECT i FROM n",
        "allow",
        None,
    ),
    ("a10", "SELECT name FROM users UNION SELECT name FROM products", "allow", None),
    (
        "a11",
        "SELECT id FROM users INTERSECT SELECT user_id FROM orders EXCEPT SELECT 0 ORDER BY 1",
        "allow",
        None,
    ),
    (
        "a12",
        "SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at) FROM orders",
        "allow",
        None,
    ),
    (
        "a13",
        "SELECT id, lag(total) OVER w, lead(total, 2) OVER w FROM orders "
        "WINDOW w AS (ORDER BY created_at ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)",
        "allow",
        None,
    ),
    (
        "a14",
        "SELECT name, (SELECT count(*) FROM orders o WHERE o.user_id = u.id) FROM users u",
        "allow",
        None,
    ),
    (
        "a15",
        "SELECT * FROM users u WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id)",
        "allow",
        None,
    ),
    (
        "a16",
        "SELECT * FROM users WHERE id IN (SELECT user_id FROM orders WHERE total > 10)",
        "allow",
        None,
    ),
    ("a17", "SELECT t.n FROM (SELECT count(*) AS n FROM orders) AS t", "allow", None),
    (
        "a18",
        "SELECT u.id, x.total FROM users u CROSS JOIN LATERAL "
        "(SELECT total FROM orders o WHERE o.user_id = u.id ORDER BY total DESC LIMIT 1) x",
        "allow",
        None,
    ),
    (
        "a19",
        "SELECT user_id, avg(total), max(total) FROM orders GROUP BY user_id HAVING count(*) > 2",
        "allow",
        None,
    ),
    ("a20", "SELECT count(DISTINCT user_id) FROM orders", "allow", None),
    ("a21", "SELECT string_agg(name, ', ' ORDER BY name) FROM users", "allow", None),
    ("a22", "SELECT count(*) FILTER (WHERE status = 'paid') FROM orders", "allow", None),
    ("a23", "SELECT CASE WHEN total > 100 THEN 'big' ELSE 'small' END FROM orders", "allow", None),
    ("a24", "SELECT coalesce(email, 'none'), nullif(name, '') FROM users", "allow", None),
    (
        "a25",
        "SELECT date_trunc('month', created_at), extract(year FROM created_at) FROM orders",
        "allow",
        None,
    ),
    ("a26", "SELECT * FROM orders ORDER BY total DESC NULLS LAST LIMIT 10 OFFSET 5", "allow", None),
    ("a27", "VALUES (1, 'a'), (2, 'b')", "allow", None),
    ("a28", "TABLE users", "allow", None),
    ("a29", 'SELECT "name" FROM "users" WHERE "id" > 0', "allow", None),
    ("a30", "SELECT pg_catalog.lower(name) FROM public.users", "allow", None),
    ("a31", "SELECT g FROM generate_series(1, 10) AS g", "allow", None),
    ("a32", "SELECT 'a;b; DELETE FROM users' AS s", "allow", None),
    ("a33", "SELECT 1 -- DELETE FROM users;\n/* DROP TABLE users; */", "allow", None),
    (
        "a34",
        "SELECT status, user_id, sum(total) FROM orders GROUP BY ROLLUP (status, user_id)",
        "allow",
        None,
    ),
    (
        "a35",
        "SELECT DISTINCT ON (user_id) user_id, total FROM orders ORDER BY user_id, total DESC",
        "allow",
        None,
    ),
    (
        "a36",
        "SELECT total::numeric(10,2), now(), CURRENT_DATE, current_user FROM orders",
        "allow",
        None,
    ),
    ("a37", "SELECT jsonb_build_object('id', id, 'name', name) FROM users", "allow", None),
    ("a38", "SELECT $$it's; DELETE$$ AS dollar, E'\\n' AS esc", "allow", None),
    ("a39", "SELECT name FROM users WHERE name ILIKE '%é%' AND name ~ '^[A-Z]'", "allow", None),
    ("a40", "SELECT * FROM users ORDER BY id FETCH FIRST 3 ROWS WITH TIES", "allow", None),
]

REJECTED = [
    # more than one statement
    ("r01", "SELECT 1; SELECT 2", "multiple", "SELECT 2"),
    ("r02", "SELECT * FROM users; DELETE FROM users", "multiple", "DELETE"),
    # data modification and DDL
    ("r03", "INSERT INTO users (name) VALUES ('x')", "not_select", "INSERT"),
    ("r04", "UPDATE users SET name = 'x'", "not_select", "UPDATE"),
    ("r05", "DELETE FROM users", "not_select", "DELETE"),
    (
        "r06",
        "MERGE INTO users u USING orders o ON u.id = o.user_id WHEN MATCHED THEN DELETE",
        "not_select",
        "MERGE",
    ),
    ("r07", "TRUNCATE users", "not_select", "TRUNCATE"),
    ("r08", "CREATE TABLE t (id int)", "not_select", "CREATE"),
    ("r09", "DROP TABLE users", "not_select", "DROP"),
    ("r10", "ALTER TABLE users ADD COLUMN x int", "not_select", "ALTER"),
    ("r11", "CREATE INDEX ON users (name)", "not_select", "CREATE"),
    ("r12", "GRANT SELECT ON users TO PUBLIC", "not_select", "GRANT"),
    ("r13", "CREATE TEMP TABLE t AS SELECT * FROM users", "not_select", "CREATE"),
    # data-modifying CTEs
    ("r14", "WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d", "modifying_cte", "DELETE"),
    (
        "r15",
        "WITH i AS (INSERT INTO orders (total) VALUES (1) RETURNING id) SELECT * FROM i",
        "modifying_cte",
        "INSERT",
    ),
    (
        "r16",
        "WITH u AS (UPDATE orders SET total = 0 RETURNING id) SELECT count(*) FROM u",
        "modifying_cte",
        "UPDATE",
    ),
    # SELECT INTO
    ("r17", "SELECT * INTO copy_of_users FROM users", "select_into", "INTO"),
    # row locks
    ("r18", "SELECT * FROM users FOR UPDATE", "locking", "FOR"),
    ("r19", "SELECT * FROM orders FOR SHARE", "locking", "FOR"),
    ("r20", "SELECT * FROM orders FOR NO KEY UPDATE SKIP LOCKED", "locking", "FOR"),
    ("r21", "SELECT * FROM (SELECT * FROM users FOR KEY SHARE) s", "locking", "FOR"),
    # catalogs
    ("r22", "SELECT * FROM pg_catalog.pg_class", "catalog", "pg_catalog.pg_class"),
    ("r23", "SELECT table_name FROM information_schema.tables", "catalog", "information_schema"),
    ("r24", "SELECT rolname FROM pg_roles", "catalog", "pg_roles"),
    ("r25", "SELECT query FROM pg_stat_activity", "catalog", "pg_stat_activity"),
    ("r26", "SELECT u.id FROM users u JOIN pg_database d ON true", "catalog", "pg_database"),
    # functions outside the allowlist
    ("r27", "SELECT set_config('statement_timeout', '0', false)", "function", "set_config"),
    ("r28", "SELECT pg_sleep(60)", "function", "pg_sleep"),
    ("r29", "SELECT pg_advisory_lock(1)", "function", "pg_advisory_lock"),
    ("r30", "SELECT lo_import('/etc/passwd')", "function", "lo_import"),
    ("r31", "SELECT pg_read_file('postgresql.conf')", "function", "pg_read_file"),
    ("r32", "SELECT current_setting('data_directory')", "function", "current_setting"),
    ("r33", "SELECT nextval('users_id_seq')", "function", "nextval"),
    ("r34", "SELECT * FROM dblink('host=x', 'select 1') AS t(a int)", "function", "dblink"),
    ("r35", "SELECT pg_terminate_backend(1)", "function", "pg_terminate_backend"),
    ("r36", "SELECT * FROM pg_ls_dir('.')", "function", "pg_ls_dir"),
    ("r37", "WITH x AS (SELECT pg_sleep(10)) SELECT * FROM x", "function", "pg_sleep"),
    ("r38", "SELECT name FROM users WHERE id = (SELECT nextval('s'))", "function", "nextval"),
    ("r39", "SELECT public.my_func(1)", "function", "public.my_func"),
    ("r40", "SELECT random()", "function", "random"),
    ("r41", "SELECT pg_notify('c', 'x')", "function", "pg_notify"),
    # COPY and other statements
    ("r42", "COPY users TO STDOUT", "not_select", "COPY"),
    ("r43", "COPY (SELECT 1) TO PROGRAM 'id'", "not_select", "COPY"),
    ("r44", "SET statement_timeout = 0", "not_select", "SET"),
    ("r45", "EXPLAIN ANALYZE DELETE FROM users", "not_select", "EXPLAIN"),
    ("r46", "DO $$BEGIN PERFORM pg_sleep(1); END$$", "not_select", "DO"),
    ("r47", "CALL p()", "not_select", "CALL"),
    ("r48", "LOCK TABLE users", "not_select", "LOCK"),
    ("r49", "BEGIN", "not_select", "BEGIN"),
    ("r50", "VACUUM users", "not_select", "VACUUM"),
    ("r51", "LISTEN ch", "not_select", "LISTEN"),
    ("r52", "SHOW data_directory", "not_select", "SHOW"),
    # empty, syntax errors, unknown relations, parameters
    ("r53", "", "empty", None),
    ("r54", "-- just a comment", "empty", None),
    ("r55", "SELECT FROM WHERE", "syntax", "WHERE"),
    ("r56", "SELECT * FROM users WHERE name = 'é😀' AND ORDER", "syntax", "ORDER"),
    ("r57", "SELECT * FROM users\nWHERE id = (1", "syntax", None),
    ("r58", "SELECT * FROM secrets", "unknown_relation", "secrets"),
    ("r59", "SELECT * FROM other.users", "unknown_relation", "other.users"),
    ("r60", "SELECT * FROM users WHERE id = $1", "parameter", "$1"),
    ("r61", "SELECT 'é€😀' AS s, pg_sleep(1)", "function", "pg_sleep"),
    ("r62", "SELECT 1;\nSELECT 2;", "multiple", "SELECT 2"),
    ("r63", "PREPARE q AS SELECT 1", "not_select", "PREPARE"),
    ("r64", "SELECT * FROM users u, LATERAL (SELECT lo_import('/x')) f", "function", "lo_import"),
    # evasion attempts
    ("r65", "SELECT pg_catalog.pg_sleep(1)", "function", "pg_catalog.pg_sleep"),
    ("r66", 'SELECT "pg_sleep"(1), "PG_SLEEP"(1)', "function", '"pg_sleep"'),
    ("r67", "SELECT * FROM ROWS FROM (pg_sleep(1)) AS t", "function", "pg_sleep"),
    ("r68", "SELECT query_to_xml('delete from users', true, true, '')", "function", "query_to_xml"),
    ("r69", 'SELECT * FROM "pg_class"', "catalog", '"pg_class"'),
    ("r70", "SELECT * FROM users; ", "allow", None),
]

CORPUS = ALLOWED + REJECTED
