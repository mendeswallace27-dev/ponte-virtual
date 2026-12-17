// Sessão da conta (cabeçalho Authorization: Bearer <token>) compartilhada pelas rotas.
import { and, eq, gt } from "drizzle-orm";
import { db, accounts, sessions } from "../../db/index.js";
import { HttpError, sha256 } from "./http.js";

export type Account = typeof accounts.$inferSelect;

export function bearer(req: Request) {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

export async function currentAccount(req: Request): Promise<Account | null> {
  const token = bearer(req);
  if (!token) return null;
  const rows = await db
    .select({ account: accounts })
    .from(sessions)
    .innerJoin(accounts, eq(sessions.accountId, accounts.id))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0]?.account ?? null;
}

export async function requireAccount(req: Request) {
  const acc = await currentAccount(req);
  if (!acc) throw new HttpError(401, "Sua sessão expirou. Entre novamente.");
  return acc;
}

export async function requireAdmin(req: Request) {
  const acc = await requireAccount(req);
  if (acc.role !== "admin") throw new HttpError(403, "Permitido apenas para Administradores.");
  return acc;
}
