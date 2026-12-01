CREATE TABLE t (a int, a text, b int);
ALTER TABLE t ADD PRIMARY KEY (a);
ALTER TABLE t ADD CONSTRAINT t_second_pkey PRIMARY KEY (b);
-- Names equal to the derived ones come back as unset; other names are kept.
CREATE TABLE u (id int CONSTRAINT u_pkey PRIMARY KEY, x int CONSTRAINT custom_x_key UNIQUE);
