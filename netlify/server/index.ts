// A PONTE — API de contas, verificação e moderação sem exclusão.
// Rotas em /ponte-api/*. A Rede social, o Desabafe e o Assistente ficam em social.ts.
import type { Config } from "@netlify/server";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, accounts, sessions, verifications, hiddenMedia, socialProfiles, storedFiles } from "../../db/index.js";
import { HttpError, json, body, str, validSocialToken, sha256 } from "./http.js";
import { socialRoute, desabafe, assistente } from "./social.js";
import { conversasRoute } from "./conversas.js";
import { supportRoute } from "./support.js";
import { bearer, requireAccount, requireAdmin, type Account } from "./auth.js";
import { vipRoute, notify, adminIds, VIP_DAYS, VIP_PRICE_CENTS, PREMIO_DAYS, PREMIO_PRICE_CENTS } from "./vip.js";

export const config: Config = { path: "/ponte-api/*" };

const CREATOR_EMAIL = (process.env.PONTE_CREATOR_EMAIL || "wallacequerozmendes@gmail.com").trim().toLowerCase();
const VERIFICATION_DAYS = 40;
const VERIFICATION_PRICE_CENTS = 1990;
const SESSION_DAYS = 180;

const brl = (cents: number) => "R$ " + (cents / 100).toFixed(2).replace(".", ",");
// Planos pagos (Pix, aprovados manualmente no Controle). As frases são as do Assistente.
const PLANS = {
  seller: { label: "Vendedor Verificado", cents: VERIFICATION_PRICE_CENTS, days: VERIFICATION_DAYS, approvedTitle: "Conta verificada",
    approved: "Pagamento confirmado! Conta verificada por R$ 19,90 — 40 dias. Tudo pronto!" },
  user: { label: "Usuário Verificado", cents: VERIFICATION_PRICE_CENTS, days: VERIFICATION_DAYS, approvedTitle: "Conta verificada",
    approved: "Pagamento confirmado! Conta verificada por R$ 19,90 — 40 dias. Tudo pronto!" },
  vip: { label: "Plano VIP", cents: VIP_PRICE_CENTS, days: VIP_DAYS, approvedTitle: "Plano VIP ativado",
    approved: "Pagamento confirmado! Plano VIP — R$ 29,90 — 30 dias ativado. Bom proveito!" },
  premio: { label: "VIP Prêmio", cents: PREMIO_PRICE_CENTS, days: PREMIO_DAYS, approvedTitle: "VIP Prêmio ativado",
    approved: "Pagamento confirmado! VIP Prêmio — R$ 35,00 — 40 dias ativado. Nível máximo concedido!" },
} as const;
const DAY_MS = 86_400_000;

type Verification = typeof verifications.$inferSelect;

const normEmail = (v: unknown) => str(v, 160).toLowerCase();
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// ---------------------------------------------------------------------------
// Senhas e sessões
// ---------------------------------------------------------------------------
function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

function checkPassword(password: string, stored: string) {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(expected, actual);
}


async function createSession(accountId: number) {
  const token = randomBytes(32).toString("base64url");
  await db.insert(sessions).values({
    tokenHash: sha256(token),
    accountId,
    expiresAt: new Date(Date.now() + SESSION_DAYS * DAY_MS),
  });
  return token;
}

// ---------------------------------------------------------------------------
// Verificação
// ---------------------------------------------------------------------------
type KindSummary = {
  status: "none" | "pending" | "active" | "expired" | "rejected";
  expiresAt: string | null;
  requestedAt: string | null;
  pending: boolean;
};

function summarize(list: Verification[], kind: string): KindSummary {
  const base = summarizeKind(list, kind);
  if (kind !== "seller" && kind !== "vip") return base;
  // O VIP Prêmio (nível máximo) inclui o selo de Vendedor Verificado e o Plano VIP
  const premio = summarizeKind(list, "premio");
  if (premio.status !== "active") return base;
  if (base.status === "active" && base.expiresAt && premio.expiresAt && base.expiresAt > premio.expiresAt) return base;
  return { ...base, status: "active", expiresAt: premio.expiresAt };
}

function summarizeKind(list: Verification[], kind: string): KindSummary {
  const mine = list.filter((v) => v.kind === kind).sort((a, b) => +b.createdAt - +a.createdAt);
  const now = Date.now();
  const active = mine
    .filter((v) => v.status === "approved" && v.expiresAt && +v.expiresAt > now)
    .sort((a, b) => +(b.expiresAt as Date) - +(a.expiresAt as Date))[0];
  const pending = mine.find((v) => v.status === "pending");
  const latest = mine[0];
  let status: KindSummary["status"] = "none";
  if (active) status = "active";
  else if (pending) status = "pending";
  else if (latest?.status === "approved") status = "expired";
  else if (latest?.status === "rejected") status = "rejected";
  return {
    status,
    expiresAt: active?.expiresAt?.toISOString() ?? null,
    requestedAt: (pending ?? latest)?.createdAt?.toISOString() ?? null,
    pending: !!pending,
  };
}

async function verificationsOf(accountIds: number[]) {
  if (!accountIds.length) return [] as Verification[];
  return db.select().from(verifications).where(inArray(verifications.accountId, accountIds));
}

function publicAccount(acc: Account, list: Verification[]) {
  return {
    id: acc.id,
    name: acc.name,
    email: acc.email,
    role: acc.role,
    isCreator: acc.isCreator,
    socialProfileId: acc.socialProfileId,
    socialHandle: acc.socialHandle,
    createdAt: acc.createdAt.toISOString(),
    verification: {
      seller: summarize(list, "seller"),
      user: summarize(list, "user"),
      vip: summarize(list, "vip"),
      premio: summarizeKind(list, "premio"),
    },
    // Administradores têm os recursos do Plano VIP incluídos
    vip: acc.role === "admin" || summarize(list, "vip").status === "active",
    pricing: { amountCents: VERIFICATION_PRICE_CENTS, days: VERIFICATION_DAYS },
    vipPricing: { amountCents: VIP_PRICE_CENTS, days: VIP_DAYS },
    premioPricing: { amountCents: PREMIO_PRICE_CENTS, days: PREMIO_DAYS },
  };
}

async function accountPayload(acc: Account) {
  return publicAccount(acc, await verificationsOf([acc.id]));
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------
async function register(req: Request) {
  const b = await body(req);
  const name = str(b.name, 80);
  const email = normEmail(b.email);
  const password = typeof b.password === "string" ? b.password : "";
  if (name.length < 2) throw new HttpError(400, "Informe seu nome completo.");
  if (!validEmail(email)) throw new HttpError(400, "Informe um e-mail válido.");
  if (password.length < 6) throw new HttpError(400, "A senha precisa ter pelo menos 6 caracteres.");

  const exists = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email)).limit(1);
  if (exists.length) throw new HttpError(409, "Este e-mail já tem cadastro. Toque em “Entrar na Plataforma”.");

  // A conta do criador (fundador) recebe o selo oficial e o Controle Total
  let isCreator = false;
  if (email === CREATOR_EMAIL) {
    const creator = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.isCreator, true)).limit(1);
    isCreator = creator.length === 0;
  }

  const [acc] = await db
    .insert(accounts)
    .values({
      name,
      email,
      passwordHash: hashPassword(password),
      role: isCreator ? "admin" : "user",
      isCreator,
      socialToken: validSocialToken(b.socialToken) ? b.socialToken : null,
    })
    .returning();
  const token = await createSession(acc.id);
  return json({ token, account: await accountPayload(acc), socialToken: acc.socialToken }, 201);
}

async function login(req: Request) {
  const b = await body(req);
  const email = normEmail(b.email);
  const password = typeof b.password === "string" ? b.password : "";
  const [acc] = await db.select().from(accounts).where(eq(accounts.email, email)).limit(1);
  if (!acc || !checkPassword(password, acc.passwordHash)) throw new HttpError(401, "E-mail ou senha incorretos.");

  let socialToken = acc.socialToken;
  if (!socialToken && validSocialToken(b.socialToken)) {
    socialToken = b.socialToken;
    await db.update(accounts).set({ socialToken }).where(eq(accounts.id, acc.id));
  }
  const token = await createSession(acc.id);
  return json({ token, account: await accountPayload(acc), socialToken });
}

async function logout(req: Request) {
  const token = bearer(req);
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  return json({ ok: true });
}

async function changePassword(req: Request) {
  const acc = await requireAccount(req);
  const b = await body(req);
  const current = typeof b.current === "string" ? b.current : "";
  const next = typeof b.next === "string" ? b.next : "";
  if (!checkPassword(current, acc.passwordHash)) throw new HttpError(400, "Senha atual incorreta.");
  if (next.length < 6) throw new HttpError(400, "A nova senha precisa ter pelo menos 6 caracteres.");
  await db.update(accounts).set({ passwordHash: hashPassword(next) }).where(eq(accounts.id, acc.id));
  return json({ ok: true });
}

async function updateAccount(req: Request) {
  const acc = await requireAccount(req);
  const b = await body(req);
  const patch: Partial<Account> = {};
  const name = str(b.name, 80);
  if (name.length >= 2) patch.name = name;
  // O vínculo com a Rede só vale para o perfil que pertence ao token deste aparelho
  // (impede ligar a conta, e o selo dela, ao perfil de outra pessoa).
  if (validSocialToken(b.socialToken)) {
    patch.socialToken = b.socialToken;
    const [profile] = await db
      .select({ id: socialProfiles.id, handle: socialProfiles.handle })
      .from(socialProfiles)
      .where(eq(socialProfiles.tokenHash, sha256(b.socialToken)))
      .limit(1);
    if (profile) {
      patch.socialProfileId = profile.id;
      patch.socialHandle = profile.handle;
    }
  }
  let updated = acc;
  if (Object.keys(patch).length) {
    [updated] = await db.update(accounts).set(patch).where(eq(accounts.id, acc.id)).returning();
  }
  return json({ account: await accountPayload(updated) });
}

async function requestVerification(req: Request) {
  const acc = await requireAccount(req);
  const b = await body(req);
  const kind = typeof b.kind === "string" && b.kind in PLANS ? (b.kind as keyof typeof PLANS) : null;
  if (!kind) throw new HttpError(400, "Escolha o tipo de verificação.");
  const price = PLANS[kind].cents;
  const fullName = str(b.fullName, 120);
  if (fullName.length < 3) throw new HttpError(400, "Informe seu nome completo.");
  const emailConfirm = normEmail(b.emailConfirm);
  if (emailConfirm !== acc.email) throw new HttpError(400, "O e-mail informado não confere com o e-mail da sua conta.");
  const paymentMethod = b.paymentMethod === "mercadopago" ? "mercadopago" : "pix";
  const paymentReference = str(b.paymentReference, 160);
  if (!b.paid) throw new HttpError(400, `Confirme que o pagamento de R$ ${(price / 100).toFixed(2).replace(".", ",")} foi feito.`);

  const pending = await db
    .select({ id: verifications.id })
    .from(verifications)
    .where(and(eq(verifications.accountId, acc.id), eq(verifications.kind, kind), eq(verifications.status, "pending")))
    .limit(1);
  if (pending.length) throw new HttpError(409, "Você já tem um pedido em análise. Aguarde a confirmação.");

  await db.insert(verifications).values({
    accountId: acc.id,
    kind,
    fullName,
    phone: str(b.phone, 30),
    emailConfirmed: true,
    paymentMethod,
    paymentReference,
    amountCents: price,
  });
  // Aviso para a administração: o Assistente apresenta o pedido no Controle
  await notify(await adminIds(), {
    kind: "verificacao",
    title: "Novo pedido de " + PLANS[kind].label,
    body: `${fullName} pediu ${PLANS[kind].label} (${brl(price)} • ${PLANS[kind].days} dias). Confira o Pix no seu banco e aprove no Controle.`,
    link: "admin",
  });
  return json({ account: await accountPayload(acc) }, 201);
}

async function adminListVerifications(req: Request) {
  await requireAdmin(req);
  const url = new URL(req.url);
  const onlyPending = url.searchParams.get("status") !== "all";
  const base = db
    .select({ v: verifications, name: accounts.name, email: accounts.email, socialHandle: accounts.socialHandle })
    .from(verifications)
    .innerJoin(accounts, eq(verifications.accountId, accounts.id));
  const rows = await (onlyPending ? base.where(eq(verifications.status, "pending")) : base)
    .orderBy(desc(verifications.createdAt))
    .limit(100);
  // Quantos documentos cada conta guardou na pasta Verificação (o Assistente confere antes da aprovação)
  const ids = [...new Set(rows.map((r) => r.v.accountId))];
  const docs = ids.length
    ? await db
        .select({ accountId: storedFiles.accountId, n: sql<number>`count(*)::int` })
        .from(storedFiles)
        .where(and(inArray(storedFiles.accountId, ids), eq(storedFiles.category, "verificacao"), isNull(storedFiles.deletedAt)))
        .groupBy(storedFiles.accountId)
    : [];
  return json(
    rows.map((r) => ({
      id: r.v.id,
      accountId: r.v.accountId,
      accountName: r.name,
      accountEmail: r.email,
      socialHandle: r.socialHandle,
      kind: r.v.kind,
      fullName: r.v.fullName,
      phone: r.v.phone,
      emailConfirmed: r.v.emailConfirmed,
      paymentMethod: r.v.paymentMethod,
      paymentReference: r.v.paymentReference,
      amountCents: r.v.amountCents,
      status: r.v.status,
      adminNote: r.v.adminNote,
      createdAt: r.v.createdAt.toISOString(),
      expiresAt: r.v.expiresAt?.toISOString() ?? null,
      docsCount: docs.find((d) => d.accountId === r.v.accountId)?.n ?? 0,
    }))
  );
}

async function adminReviewVerification(req: Request, id: number, action: string) {
  await requireAdmin(req);
  const [v] = await db.select().from(verifications).where(eq(verifications.id, id)).limit(1);
  if (!v) throw new HttpError(404, "Pedido não encontrado.");
  if (v.status !== "pending") throw new HttpError(409, "Este pedido já foi analisado.");
  const b = await body(req);
  const note = str(b.note, 300);

  if (action === "reject") {
    await db.update(verifications).set({ status: "rejected", adminNote: note, reviewedAt: new Date() }).where(eq(verifications.id, id));
    const label = PLANS[v.kind as keyof typeof PLANS]?.label ?? "verificação";
    await notify([v.accountId], {
      kind: v.kind === "vip" || v.kind === "premio" ? "vip" : "verificacao",
      title: "Pedido não aprovado",
      body: `Seu pedido de ${label} não foi aprovado.${note ? " Motivo: " + note.replace(/[.!?]*$/, ".") : ""} Se você já pagou, confira os dados e envie um novo pedido.`,
      link: v.kind === "vip" || v.kind === "premio" ? "vip" : "profile",
    });
    return json({ ok: true });
  }

  // Renovação: soma o prazo do plano a partir do fim do período ativo do mesmo tipo (se houver)
  const now = Date.now();
  const actives = await db
    .select({ expiresAt: verifications.expiresAt })
    .from(verifications)
    .where(and(eq(verifications.accountId, v.accountId), eq(verifications.kind, v.kind), eq(verifications.status, "approved")));
  const latestEnd = Math.max(now, ...actives.map((a) => (a.expiresAt ? +a.expiresAt : 0)));
  const plan = PLANS[v.kind as keyof typeof PLANS] ?? PLANS.seller;
  const days = plan.days;
  const expiresAt = new Date(latestEnd + days * DAY_MS);
  await db
    .update(verifications)
    .set({ status: "approved", adminNote: note, reviewedAt: new Date(), expiresAt })
    .where(eq(verifications.id, id));
  const until = expiresAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  await notify([v.accountId], {
    kind: v.kind === "vip" || v.kind === "premio" ? "vip" : "verificacao",
    title: plan.approvedTitle,
    body: `${plan.approved} Válido até ${until}.`,
    link: v.kind === "vip" || v.kind === "premio" ? "vip" : "profile",
  });
  return json({ ok: true, expiresAt: expiresAt.toISOString(), days, message: plan.approved });
}

async function adminListAccounts(req: Request) {
  await requireAdmin(req);
  const list = await db.select().from(accounts).orderBy(desc(accounts.createdAt)).limit(200);
  const verifs = await verificationsOf(list.map((a) => a.id));
  return json(list.map((a) => publicAccount(a, verifs.filter((v) => v.accountId === a.id))));
}

async function adminSetRole(req: Request, id: number) {
  const admin = await requireAdmin(req);
  const b = await body(req);
  const role = b.role === "admin" ? "admin" : "user";
  const [target] = await db.select().from(accounts).where(eq(accounts.id, id)).limit(1);
  if (!target) throw new HttpError(404, "Conta não encontrada.");
  if (target.isCreator) throw new HttpError(403, "A conta oficial do criador não pode ser alterada.");
  if (target.id === admin.id) throw new HttpError(400, "Você não pode alterar o seu próprio nível.");
  await db.update(accounts).set({ role }).where(eq(accounts.id, id));
  return json({ ok: true });
}

// Selos públicos para a Rede (criador, vendedor verificado, usuário verificado)
async function badges() {
  const linked = await db
    .select()
    .from(accounts)
    .where(isNotNull(accounts.socialProfileId));
  const verifs = await verificationsOf(linked.map((a) => a.id));
  const out = [] as { socialProfileId: number | null; handle: string | null; badge: string; expiresAt: string | null }[];
  for (const a of linked) {
    const mine = verifs.filter((v) => v.accountId === a.id);
    const seller = summarize(mine, "seller");
    const user = summarize(mine, "user");
    const badge = a.isCreator ? "creator" : seller.status === "active" ? "seller" : user.status === "active" ? "user" : "";
    if (badge) out.push({ socialProfileId: a.socialProfileId, handle: a.socialHandle, badge, expiresAt: (seller.expiresAt || user.expiresAt) ?? null });
  }
  return json(out, 200, { "cache-control": "public, max-age=30" });
}

async function hiddenList() {
  const rows = await db.select({ target: hiddenMedia.target, postId: hiddenMedia.postId, reason: hiddenMedia.reason, createdAt: hiddenMedia.createdAt }).from(hiddenMedia);
  return json(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
}

async function adminHide(req: Request, hide: boolean) {
  const admin = await requireAdmin(req);
  const b = await body(req);
  const target = b.target === "rede" ? "rede" : b.target === "feed" ? "feed" : "";
  const postId = str(String(b.postId ?? ""), 80);
  if (!target || !postId) throw new HttpError(400, "Publicação inválida.");
  if (hide) {
    await db
      .insert(hiddenMedia)
      .values({ target, postId, reason: str(b.reason, 200) || "Descumpre as diretrizes de conteúdo.", hiddenBy: admin.id })
      .onConflictDoNothing();
  } else {
    await db.delete(hiddenMedia).where(and(eq(hiddenMedia.target, target), eq(hiddenMedia.postId, postId)));
  }
  return json({ ok: true });
}

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/ponte-api/, "").replace(/\/+$/, "") || "/";
  const m = req.method;

  if (m === "POST" && path === "/auth/register") return register(req);
  if (m === "POST" && path === "/auth/login") return login(req);
  if (m === "POST" && path === "/auth/logout") return logout(req);
  if (m === "GET" && path === "/auth/me") return json({ account: await accountPayload(await requireAccount(req)) });
  if (m === "POST" && path === "/auth/password") return changePassword(req);
  if (m === "PUT" && path === "/account") return updateAccount(req);
  if (m === "POST" && path === "/verifications") return requestVerification(req);
  if (m === "GET" && path === "/badges") return badges();
  if (m === "GET" && path === "/moderation/hidden") return hiddenList();
  if (m === "POST" && path === "/desabafe") return desabafe(req);
  if (m === "POST" && path === "/assistente") return assistente(req);
  const supportRes = await supportRoute(req, path);
  if (supportRes) return supportRes;
  const vipRes = await vipRoute(req, path, url);
  if (vipRes) return vipRes;
  if (path === "/social/dm" || path.startsWith("/social/dm/")) {
    const res = await conversasRoute(req, path.slice("/social/dm".length), url);
    if (res) return res;
  }
  if (path.startsWith("/social/")) {
    const res = await socialRoute(req, path.slice("/social".length), url);
    if (res) return res;
  }

  if (m === "GET" && path === "/admin/verifications") return adminListVerifications(req);
  let match = path.match(/^\/admin\/verifications\/(\d+)\/(approve|reject)$/);
  if (m === "POST" && match) return adminReviewVerification(req, Number(match[1]), match[2]);
  if (m === "GET" && path === "/admin/accounts") return adminListAccounts(req);
  match = path.match(/^\/admin\/accounts\/(\d+)\/role$/);
  if (m === "POST" && match) return adminSetRole(req, Number(match[1]));
  if (m === "POST" && path === "/admin/moderation/hide") return adminHide(req, true);
  if (m === "POST" && path === "/admin/moderation/unhide") return adminHide(req, false);

  return json({ error: "Rota não encontrada." }, 404);
}

export default async (req: Request) => {
  try {
    return await route(req);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Não foi possível concluir agora. Tente novamente." }, 500);
  }
};
