import { z } from "zod";

export const CONDITION_OPS = ["eq", "neq", "in", "exists", "missing", "gte", "lte", "contains"] as const;

/** One declarative predicate over a record: `{ field: "rating", op: "gte", value: 4 }`. */
export const conditionSchema = z.object({
  field: z.string().min(1).max(60),
  op: z.enum(CONDITION_OPS),
  value: z.unknown().optional(),
});
export type Condition = z.infer<typeof conditionSchema>;

function read(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    if (part === "__proto__" || part === "constructor" || part === "prototype") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const present = (v: unknown) =>
  v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0) && !(typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

export function evalCondition(obj: unknown, c: Condition): boolean {
  const v = read(obj, c.field);
  switch (c.op) {
    case "exists":
      return present(v);
    case "missing":
      return !present(v);
    case "eq":
      return typeof v === "string" && typeof c.value === "string" ? v.toLowerCase() === c.value.toLowerCase() : v === c.value;
    case "neq":
      return !evalCondition(obj, { ...c, op: "eq" });
    case "in":
      return Array.isArray(c.value) && c.value.some((x) => (typeof x === "string" && typeof v === "string" ? x.toLowerCase() === v.toLowerCase() : x === v));
    case "gte":
      return typeof v === "number" && typeof c.value === "number" && v >= c.value;
    case "lte":
      return typeof v === "number" && typeof c.value === "number" && v <= c.value;
    case "contains":
      if (typeof v === "string" && typeof c.value === "string") return v.toLowerCase().includes(c.value.toLowerCase());
      if (Array.isArray(v)) return v.some((x) => (typeof x === "string" && typeof c.value === "string" ? x.toLowerCase() === c.value.toLowerCase() : x === c.value));
      return false;
  }
}

export const evalAll = (obj: unknown, cs: Condition[]): boolean => cs.every((c) => evalCondition(obj, c));
