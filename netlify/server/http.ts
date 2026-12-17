// Utilitários HTTP compartilhados pelas rotas do servidor.
import { createHash } from "node:crypto";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

export async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const data = await req.json();
    return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const validSocialToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9-]{16,160}$/.test(t);
export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
