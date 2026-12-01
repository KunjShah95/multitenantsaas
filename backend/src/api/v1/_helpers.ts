import type { Request } from "express";
import type { ZodType } from "zod";
import { ApiError } from "../../shared/errors.js";

export function ctxOf(req: Request) {
  const a = req.auth!;
  return { tenantId: a.tenantId, actorId: a.userId, role: a.role, requestId: (req as unknown as { requestId: string }).requestId };
}

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new ApiError(400, "BAD_REQUEST", "Invalid input", r.error.flatten());
  return r.data;
}

export function uuidParam(req: Request, name = "id"): string {
  const v = req.params[name];
  if (typeof v !== "string" || !/^[0-9a-f-]{36}$/i.test(v)) throw new ApiError(400, "BAD_REQUEST", `Invalid ${name}`);
  return v;
}

export function pgGuard(e: unknown): never {
  const pg = e as { code?: string; cause?: { code?: string }; message?: string };
  const code = pg.code ?? pg.cause?.code;
  if (code === "23505") throw new ApiError(409, "CONFLICT", "Duplicate value violates unique constraint");
  if (code === "23503") throw new ApiError(400, "BAD_REQUEST", "Referenced entity does not exist");
  if (code === "23514") throw new ApiError(400, "BAD_REQUEST", "Value violates a constraint");
  throw e;
}
