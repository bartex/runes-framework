import { describe, expect, it } from "vitest";
import { industrialPlantGraph } from "@/lib/presets/industrial-plant";
import { findCompilePreset } from "@/lib/compile/presets";
import { apply } from "@/lib/runes/engine";
import {
  draftPayload,
  draftsReducer,
  formDraftKey,
  hasDraftContent,
  pruneDrafts,
  recordActionDraftKey,
  type Drafts,
} from "./drafts";

const FORM = formDraftKey("open_work_order_form");

function graphWithWorkOrders() {
  const preset = findCompilePreset("work-orders-module");
  const result = apply(industrialPlantGraph, preset?.diff);

  if (!result.ok) {
    throw new Error("work order preset should apply");
  }

  return result.graph;
}

function typed(drafts: Drafts, formKey: string, entityId: string, field: string, value: string) {
  return draftsReducer(drafts, { type: "set", formKey, entityId, field, value });
}

describe("drafts reducer", () => {
  it("keeps typed values across a graph mutation that keeps the entity", () => {
    const v2 = graphWithWorkOrders();
    const drafts = typed({}, FORM, "work_order", "title", "Inspect T1 exhaust");

    const moc = findCompilePreset("moc-escalation");
    const v3 = apply(v2, moc?.diff);
    expect(v3.ok).toBe(true);
    if (!v3.ok) {
      return;
    }

    const afterMutation = pruneDrafts(drafts, v3.graph);

    expect(afterMutation[FORM].values.title).toBe("Inspect T1 exhaust");
  });

  it("scopes record action drafts per record", () => {
    const first = recordActionDraftKey("close_work_order", "wo-1");
    const second = recordActionDraftKey("close_work_order", "wo-2");

    const drafts = typed({}, first, "work_order", "root_cause", "Fouled blade");

    expect(first).not.toBe(second);
    expect(drafts[first].values.root_cause).toBe("Fouled blade");
    expect(drafts[second]).toBeUndefined();
  });

  it("drops drafts of entities a rollback removed and fields the graph no longer has", () => {
    const v2 = graphWithWorkOrders();
    let drafts = typed({}, FORM, "work_order", "title", "Draft");
    drafts = typed(drafts, "block_asset_form", "asset", "ghost_field", "x");
    drafts = typed(drafts, "block_asset_form", "asset", "name", "Pump-P7");

    const afterRollback = pruneDrafts(drafts, industrialPlantGraph);

    expect(pruneDrafts(drafts, v2)[FORM]).toBeDefined();
    expect(afterRollback[FORM]).toBeUndefined();
    expect(afterRollback.block_asset_form.values).toEqual({ name: "Pump-P7" });
  });

  it("clears one form after a successful submit and leaves the others", () => {
    let drafts = typed({}, FORM, "work_order", "title", "A");
    drafts = typed(drafts, "block_other", "asset", "name", "B");

    const cleared = draftsReducer(drafts, { type: "clear", formKey: FORM });

    expect(cleared[FORM]).toBeUndefined();
    expect(cleared.block_other.values.name).toBe("B");
    expect(draftsReducer(cleared, { type: "clear", formKey: FORM })).toBe(cleared);
  });

  it("resets everything on demo reset", () => {
    const drafts = typed({}, FORM, "work_order", "title", "A");

    expect(draftsReducer(drafts, { type: "reset" })).toEqual({});
  });

  it("reports content and builds a payload without empty values", () => {
    let drafts = typed({}, FORM, "work_order", "title", "");

    expect(hasDraftContent(drafts)).toBe(false);

    drafts = typed(drafts, FORM, "work_order", "root_cause", "Fouled blade");

    expect(hasDraftContent(drafts)).toBe(true);
    expect(draftPayload(drafts[FORM])).toEqual({ root_cause: "Fouled blade" });
    expect(draftPayload(undefined)).toEqual({});
  });
});
