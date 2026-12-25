import { beforeEach, describe, expect, it } from "vitest";
import { useBoardStore } from "./boardStore";

describe("board store", () => {
  beforeEach(() => useBoardStore.getState().clear());

  it("adds content commands and rejects malformed ones", () => {
    const apply = useBoardStore.getState().apply;
    apply({ kind: "write_equation", latex: "x=1", id: "a" });
    expect(useBoardStore.getState().items).toHaveLength(1);
    apply({ kind: "launch_missiles" });
    expect(useBoardStore.getState().rejected).toBeTruthy();
    expect(useBoardStore.getState().items).toHaveLength(1);
  });

  it("highlights without adding a board card and stamps each highlight", () => {
    const apply = useBoardStore.getState().apply;
    apply({ kind: "highlight", target_id: "a", note: "focus" });
    const first = useBoardStore.getState().highlight;
    expect(useBoardStore.getState().items).toHaveLength(0);
    expect(first?.targetId).toBe("a");
    expect(typeof first?.at).toBe("number");
    apply({ kind: "highlight", target_id: "a", note: "again" });
    const second = useBoardStore.getState().highlight;
    expect(second?.at).toBeGreaterThanOrEqual(first!.at);
    expect(second?.note).toBe("again");
  });

  it("erases the targeted item or the most recent one", () => {
    const apply = useBoardStore.getState().apply;
    apply({ kind: "write_equation", latex: "a", id: "a" });
    apply({ kind: "write_equation", latex: "b", id: "b" });
    apply({ kind: "erase", target_id: "a" });
    expect(useBoardStore.getState().items.map((i) => i.command.id)).toEqual(["b"]);
    apply({ kind: "erase" });
    expect(useBoardStore.getState().items).toEqual([]);
  });

  it("clear wipes items and any highlight", () => {
    const apply = useBoardStore.getState().apply;
    apply({ kind: "write_equation", latex: "a", id: "a" });
    apply({ kind: "highlight", target_id: "a" });
    apply({ kind: "clear" });
    const s = useBoardStore.getState();
    expect(s.items).toEqual([]);
    expect(s.highlight).toBeNull();
  });
});
