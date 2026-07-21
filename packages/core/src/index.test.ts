import { describe, expect, it } from "vitest";
import {
  compareClocks,
  createNodeId,
  emptyClock,
  hashBytes,
  incrementClock,
  mergeClocks,
  stableStringify,
} from "./index.js";

describe("@idealtree/core", () => {
  it("creates unique node ids", () => {
    const a = createNodeId();
    const b = createNodeId();
    expect(a).not.toBe(b);
    expect(a.startsWith("node_")).toBe(true);
  });

  it("increments and merges vector clocks", () => {
    const a = incrementClock(emptyClock(), "n1");
    const b = incrementClock(a, "n2");
    expect(b).toEqual({ n1: 1, n2: 1 });

    const c = incrementClock(emptyClock(), "n1");
    const merged = mergeClocks(b, incrementClock(c, "n1"));
    expect(merged).toEqual({ n1: 2, n2: 1 });
  });

  it("compares clocks including concurrent cases", () => {
    const a = { n1: 1, n2: 0 };
    const b = { n1: 0, n2: 1 };
    expect(compareClocks(a, b)).toBeNull();
    expect(compareClocks({ n1: 1 }, { n1: 2 })).toBe(-1);
    expect(compareClocks({ n1: 2 }, { n1: 1 })).toBe(1);
    expect(compareClocks({ n1: 1 }, { n1: 1 })).toBe(0);
  });

  it("produces stable stringify and content hashes", async () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    const h1 = await hashBytes("hello");
    const h2 = await hashBytes("hello");
    const h3 = await hashBytes("world");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});
