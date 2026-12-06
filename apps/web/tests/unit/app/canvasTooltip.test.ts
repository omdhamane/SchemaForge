/** Canvas tooltips: what they say, and when they open and close. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTooltipStore,
  HIDE_DELAY_MS,
  SHOW_DELAY_MS,
  tooltipDetails,
  type TooltipTarget,
} from "@/app/canvasTooltip";
import { deepFreeze, emptyModel, type Column, type Model } from "@/domain/model";

const CUSTOMER = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A01";
const ORDER = "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9A02";
const CUSTOMER_ID = "col_01JC8Q4Z6N7Y5V3K2M1H0G9B01";
const ORDER_ID = "col_01JC8Q4Z6N7Y5V3K2M1H0G9B02";
const ORDER_CUSTOMER = "col_01JC8Q4Z6N7Y5V3K2M1H0G9B03";
const FK = "fk_01JC8Q4Z6N7Y5V3K2M1H0G9C01";

const column = (id: string, name: string, patch: Partial<Column> = {}): Column => ({
  id,
  name,
  dataType: "bigint",
  length: null,
  precision: null,
  scale: null,
  nullable: false,
  identity: false,
  default: null,
  ...patch,
});

function model(): Model {
  const base = emptyModel();
  return deepFreeze({
    ...base,
    schema: {
      tables: [
        {
          id: CUSTOMER,
          name: "Customer",
          columns: [column(CUSTOMER_ID, "id", { identity: true })],
          primaryKey: { id: "pk_01JC8Q4Z6N7Y5V3K2M1H0G9D01", name: null, columnIds: [CUSTOMER_ID] },
          uniqueConstraints: [],
          indexes: [],
        },
        {
          id: ORDER,
          name: "orders",
          columns: [
            column(ORDER_ID, "id"),
            column(ORDER_CUSTOMER, "customer_id", { nullable: true, default: "0" }),
          ],
          primaryKey: { id: "pk_01JC8Q4Z6N7Y5V3K2M1H0G9D02", name: null, columnIds: [ORDER_ID] },
          uniqueConstraints: [],
          indexes: [],
        },
      ],
      foreignKeys: [
        {
          id: FK,
          name: null,
          childTableId: ORDER,
          childColumnIds: [ORDER_CUSTOMER],
          parentTableId: CUSTOMER,
          parentColumnIds: [CUSTOMER_ID],
          onDelete: "CASCADE",
          onUpdate: "NO ACTION",
        },
      ],
    },
  } as Model);
}

describe("tooltipDetails", () => {
  it("a table: columns, primary key and relationships", () => {
    expect(tooltipDetails(model(), "table", CUSTOMER)).toEqual({
      title: "Table Customer",
      lines: ["1 column", "Primary key: id", "Referenced by: orders"],
    });
    expect(tooltipDetails(model(), "table", ORDER)?.lines).toEqual([
      "2 columns",
      "Primary key: id",
      "References: Customer",
    ]);
  });

  it("a column: type, nullability, keys, identity and default", () => {
    expect(tooltipDetails(model(), "column", CUSTOMER_ID)).toEqual({
      title: "Customer.id",
      lines: ["bigint", "NOT NULL", "Primary key", "Identity"],
    });
    expect(tooltipDetails(model(), "column", ORDER_CUSTOMER)?.lines).toEqual([
      "bigint",
      "Nullable",
      "Foreign key → Customer.id",
      "Default: 0",
    ]);
  });

  it("a relationship: columns, cardinality and actions", () => {
    expect(tooltipDetails(model(), "relationship", FK)).toEqual({
      title: "Relationship orders_customer_id_fkey",
      lines: [
        "orders(customer_id) → Customer(id)",
        "One-to-many, optional",
        "On delete: CASCADE",
        "On update: NO ACTION",
      ],
    });
  });

  it("nothing for an element that no longer exists", () => {
    expect(tooltipDetails(model(), "table", "tbl_gone")).toBeNull();
    expect(tooltipDetails(model(), "column", "col_gone")).toBeNull();
    expect(tooltipDetails(model(), "relationship", "fk_gone")).toBeNull();
  });
});

describe("tooltip store", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const anchor = { left: 0, top: 0, right: 10, bottom: 10 };
  const target = (source: TooltipTarget["source"], id = CUSTOMER): TooltipTarget => ({
    kind: "table",
    id,
    anchor,
    source,
  });

  it("opens at once on focus, after a delay on hover", () => {
    const store = createTooltipStore();
    store.getState().show(target("pointer"));
    expect(store.getState().target).toBeNull();
    vi.advanceTimersByTime(SHOW_DELAY_MS);
    expect(store.getState().target?.source).toBe("pointer");

    const focused = createTooltipStore();
    focused.getState().show(target("focus"));
    expect(focused.getState().target?.source).toBe("focus");
  });

  it("stays open while the pointer moves onto it, and closes after it leaves", () => {
    const store = createTooltipStore();
    store.getState().show(target("focus"));
    store.getState().hideSoon("focus");
    store.getState().keep();
    vi.advanceTimersByTime(HIDE_DELAY_MS * 2);
    expect(store.getState().target).not.toBeNull();
    store.getState().hideSoon("focus");
    vi.advanceTimersByTime(HIDE_DELAY_MS);
    expect(store.getState().target).toBeNull();
  });

  it("a keyboard tooltip is not replaced or closed by the pointer passing by", () => {
    const store = createTooltipStore();
    store.getState().show(target("focus"));
    store.getState().show(target("pointer", ORDER));
    store.getState().hideSoon("pointer");
    vi.advanceTimersByTime(SHOW_DELAY_MS + HIDE_DELAY_MS);
    expect(store.getState().target).toMatchObject({ id: CUSTOMER, source: "focus" });
  });

  it("hide() closes it at once and cancels a pending hover", () => {
    const store = createTooltipStore();
    store.getState().show(target("pointer"));
    store.getState().hide();
    vi.advanceTimersByTime(SHOW_DELAY_MS);
    expect(store.getState().target).toBeNull();
  });
});
