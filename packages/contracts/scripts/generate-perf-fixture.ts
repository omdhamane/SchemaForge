/**
 * Deterministic performance fixture (T099, SC-003 – SC-005): 100 tables, 1,000 columns, about 150
 * foreign keys, generated from a fixed seed so every run produces the same bytes.
 *
 * Each table has 10 columns: `id bigint` identity primary key, one or two `<parent>_id bigint`
 * foreign-key columns referencing earlier tables' primary keys, and plain data columns. Tables sit
 * on a 10 × 10 grid without overlaps. The output follows the canonical serialization
 * (contracts/serialization.md: tables and foreign keys sorted by ID, keys sorted, 2-space indent,
 * trailing newline), so opening and saving it in the editor reproduces it byte for byte.
 *
 * Usage:
 *   tsx scripts/generate-perf-fixture.ts           write the fixture
 *   tsx scripts/generate-perf-fixture.ts --check   exit 1 if the committed fixture differs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const PERF_FIXTURE_PATH = join(
  ROOT,
  "fixtures/canonical-schema/v1/perf/large-100t-1000c.json",
);

const SEED = 20261105;
const TABLES = 100;
const COLUMNS_PER_TABLE = 10;
const GRID_COLUMNS = 10;
/** Grid pitch: wider and taller than a 10-column table node, multiples of the 16 px grid. */
const PITCH_X = 352;
const PITCH_Y = 352;
const ORIGIN = { x: 96, y: 64 };

/** mulberry32: small, fast, deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const WORDS = [
  "account",
  "address",
  "audit",
  "batch",
  "booking",
  "branch",
  "campaign",
  "carrier",
  "category",
  "contract",
  "customer",
  "delivery",
  "device",
  "discount",
  "employee",
  "event",
  "invoice",
  "item",
  "ledger",
  "location",
  "member",
  "message",
  "order",
  "payment",
  "product",
  "region",
  "shipment",
  "store",
  "supplier",
  "ticket",
];
const DATA_COLUMNS: Array<[string, string]> = [
  ["name", "text"],
  ["code", "text"],
  ["quantity", "integer"],
  ["active", "boolean"],
  ["valid_from", "date"],
  ["created_at", "timestamptz"],
  ["external_ref", "uuid"],
  ["attributes", "jsonb"],
  ["score", "real"],
  ["version", "bigint"],
  ["notes", "text"],
];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function sortKeysDeep(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeysDeep(value[key]!);
    return out;
  }
  return value;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function generatePerfFixture(): string {
  const random = prng(SEED);
  const used = new Set<string>();
  const id = (prefix: string) => {
    for (;;) {
      let body = "";
      for (let i = 0; i < 26; i++) body += CROCKFORD[Math.floor(random() * 32)];
      const candidate = `${prefix}_${body}`;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
  };
  const column = (name: string, dataType: string, nullable: boolean, identity = false) => ({
    id: id("col"),
    name,
    dataType,
    length: null,
    precision: null,
    scale: null,
    nullable,
    default: null,
    identity,
  });

  interface Table {
    id: string;
    name: string;
    columns: Array<ReturnType<typeof column>>;
    primaryKey: { id: string; name: null; columnIds: string[] };
    uniqueConstraints: [];
    indexes: [];
  }
  const tables: Table[] = [];
  const foreignKeys: Array<Record<string, Json>> = [];
  const layout: Record<string, { x: number; y: number }> = {};

  for (let t = 0; t < TABLES; t++) {
    const name = `${WORDS[t % WORDS.length]}_${String(t).padStart(2, "0")}`;
    const pk = column("id", "bigint", false, true);
    const columns = [pk];

    const parents = new Set<number>();
    if (t > 0) {
      const wanted = random() < 0.56 ? 2 : 1;
      while (parents.size < Math.min(wanted, t)) parents.add(Math.floor(random() * t));
    }
    const tableId = id("tbl");
    const fkColumns: Array<{ parent: number; columnId: string }> = [];
    for (const parent of [...parents].sort((a, b) => a - b)) {
      const fkColumn = column(`${tables[parent]!.name}_id`, "bigint", random() < 0.3);
      columns.push(fkColumn);
      fkColumns.push({ parent, columnId: fkColumn.id });
    }
    const pool = [...DATA_COLUMNS];
    while (columns.length < COLUMNS_PER_TABLE) {
      const [columnName, dataType] = pool.splice(Math.floor(random() * pool.length), 1)[0]!;
      columns.push(column(columnName, dataType, random() < 0.5));
    }

    const table: Table = {
      id: tableId,
      name,
      columns,
      primaryKey: { id: id("pk"), name: null, columnIds: [pk.id] },
      uniqueConstraints: [],
      indexes: [],
    };
    tables.push(table);
    for (const { parent, columnId } of fkColumns) {
      const parentTable = tables[parent]!;
      foreignKeys.push({
        id: id("fk"),
        name: null,
        childTableId: tableId,
        childColumnIds: [columnId],
        parentTableId: parentTable.id,
        parentColumnIds: [parentTable.primaryKey.columnIds[0]!],
        onDelete: "NO ACTION",
        onUpdate: "NO ACTION",
      });
    }
    layout[tableId] = {
      x: ORIGIN.x + (t % GRID_COLUMNS) * PITCH_X,
      y: ORIGIN.y + Math.floor(t / GRID_COLUMNS) * PITCH_Y,
    };
  }

  const model = {
    formatVersion: 1,
    dialect: "postgresql",
    schema: {
      tables: [...tables].sort(byId),
      foreignKeys: [...foreignKeys].sort((a, b) => byId(a as { id: string }, b as { id: string })),
    },
    layout: { tables: layout, viewport: { x: 0, y: 0, zoomPercent: 100 } },
  };
  return `${JSON.stringify(sortKeysDeep(model as unknown as Json), null, 2)}\n`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const text = generatePerfFixture();
  if (process.argv.includes("--check")) {
    const current = existsSync(PERF_FIXTURE_PATH) ? readFileSync(PERF_FIXTURE_PATH, "utf8") : "";
    if (current !== text) {
      console.error("Perf fixture is out of date. Run: pnpm --filter contracts perf-fixture");
      process.exit(1);
    }
    console.log("Perf fixture is up to date.");
  } else {
    mkdirSync(dirname(PERF_FIXTURE_PATH), { recursive: true });
    writeFileSync(PERF_FIXTURE_PATH, text);
    console.log(`Wrote ${PERF_FIXTURE_PATH}`);
  }
}
