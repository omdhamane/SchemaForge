/** Canvas tooltip content and timing (feature 009, FR-006 – FR-008, contracts/ui.md). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOVER_DELAY_MS,
  LEAVE_GRACE_MS,
  columnTooltip,
  createCanvasTooltipStore,
  relationshipTooltip,
  tableTooltip,
} from "@/app/canvasTooltip";
import { createForeignKey } from "@/domain/commands/fkCommands";
import type { Model } from "@/domain/model";
import { applyOk, columnId, tableNamed, testContext } from "../../support/domain";
import { startModel } from "../../support/historySteps";

function withRelationship(): Model {
  const m = startModel();
  return applyOk(
    m,
    createForeignKey({
      childTableId: tableNamed(m, "order").id,
      childColumnIds: [columnId(tableNamed(m, "order"), "customer_id")],
      parentTableId: tableNamed(m, "customer").id,
      parentColumnIds: [columnId(tableNamed(m, "customer"), "id")],
    }),
    testContext(3),
  );
}

describe("tooltip content", () => {
  it("summarises a table: columns, primary key, relationships", () => {
    const m = withRelationship();
    expect(tableTooltip(m, tableNamed(m, "order").id)).toEqual({
      title: "order",
      lines: [
        "2 columns",
        "Primary key: id",
        "1 relationship",
        "order (customer_id) → customer (id)",
      ],
    });
  });

  it("describes a column: type, nullability, keys", () => {
    const m = withRelationship();
    const order = tableNamed(m, "order");
    const fkLine = columnTooltip(m, columnId(order, "customer_id"))!;
    expect(fkLine.title).toBe("order.customer_id");
    expect(fkLine.lines).toContain("Foreign key → customer.id");
    const pkLine = columnTooltip(m, columnId(order, "id"))!;
    expect(pkLine.lines).toContain("Primary key");
    expect(pkLine.lines[0]).toBe("integer");
  });

  it("describes a relationship: tables, cardinality, actions", () => {
    const m = withRelationship();
    const content = relationshipTooltip(m, m.schema.foreignKeys[0]!.id)!;
    expect(content.lines[0]).toBe("order (customer_id) → customer (id)");
    expect(content.lines[1]).toMatch(/^Each order belongs to/);
    expect(content.lines[2]).toBe("On delete: NO ACTION · On update: NO ACTION");
  });

  it("returns null for an unknown element", () => {
    const m = startModel();
    expect(tableTooltip(m, "tbl_missing")).toBeNull();
    expect(columnTooltip(m, "col_missing")).toBeNull();
    expect(relationshipTooltip(m, "fk_missing")).toBeNull();
  });
});

describe("tooltip store", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const anchor = () => document.createElement("div");

  it("opens on hover only after the delay", () => {
    const store = createCanvasTooltipStore();
    store.getState().hoverStart("table", "t1", anchor());
    vi.advanceTimersByTime(HOVER_DELAY_MS - 1);
    expect(store.getState().target).toBeNull();
    vi.advanceTimersByTime(1);
    expect(store.getState().target).toMatchObject({ kind: "table", id: "t1", via: "hover" });
  });

  it("stays open while the pointer moves onto the tooltip", () => {
    const store = createCanvasTooltipStore();
    store.getState().hoverStart("column", "c1", anchor());
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    store.getState().hoverEnd();
    store.getState().tooltipEnter();
    vi.advanceTimersByTime(LEAVE_GRACE_MS * 2);
    expect(store.getState().target).not.toBeNull();
    store.getState().tooltipLeave();
    vi.advanceTimersByTime(LEAVE_GRACE_MS);
    expect(store.getState().target).toBeNull();
  });

  it("opens at once on focus and closes on blur of the same element", () => {
    const store = createCanvasTooltipStore();
    const a = anchor();
    store.getState().focus("relationship", "fk1", a);
    expect(store.getState().target?.via).toBe("focus");
    store.getState().blur(anchor());
    expect(store.getState().target).not.toBeNull();
    store.getState().blur(a);
    expect(store.getState().target).toBeNull();
  });

  it("opens nothing during a drag", () => {
    const store = createCanvasTooltipStore();
    store.getState().focus("table", "t1", anchor());
    store.getState().setSuppressed(true);
    expect(store.getState().target).toBeNull();
    store.getState().hoverStart("table", "t1", anchor());
    vi.advanceTimersByTime(HOVER_DELAY_MS);
    expect(store.getState().target).toBeNull();
  });
});
