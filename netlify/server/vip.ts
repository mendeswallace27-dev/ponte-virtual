// A PONTE — Agenda do criador, Meus Arquivos, avisos e recursos do Plano VIP.
// Rotas em /ponte-api/agenda/*, /ponte-api/files/*, /ponte-api/notifications, /ponte-api/s/<token>.
import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { getStore } from "@netlify/blobs";
import { db, accounts, verifications, agendaSettings, appointments, notifications, storedFiles, fileShares } from "../../db/index.js";
import { HttpError, json, body, str } from "./http.js";
import { requireAccount, requireAdmin, type Account } from "./auth.js";

export const VIP_PRICE_CENTS = 2990;
export const VIP_DAYS = 30;
// VIP Prêmio (nível máximo): Plano VIP + selo de Vendedor Verificado
export const PREMIO_PRICE_CENTS = 3500;
export const PREMIO_DAYS = 40;

const DAY_MS = 86_400_000;
const TZ = "America/Sao_Paulo";
// O Brasil não tem horário de verão desde 2019: Brasília é sempre UTC-3
const TZ_OFFSET = "-03:00";
const MIN_NOTICE_MS = 30 * 60_000;
const MAX_OPEN_BOOKINGS = 3;

const MB = 1024 * 1024;
const MAX_FILE_BYTES = 50 * MB;
const QUOTA_FREE = 200 * MB;
const QUOTA_VIP = 2048 * MB;
const TRASH_DAYS = 30;
const CATEGORIES = ["perfil", "verificacao", "produtos", "lives", "outros"] as const;
type Category = (typeof CATEGORIES)[number];

const fileStore = () => getStore({ name: "ponte-arquivos", consistency: "strong" });

// ---------------------------------------------------------------------------
// Plano VIP
// ---------------------------------------------------------------------------
export async function isVip(acc: Account) {
  if (acc.role === "admin") return true;
  const rows = await db
    .select({ id: verifications.id })
    .from(verifications)
    .where(
      and(
        eq(verifications.accountId, acc.id),
        inArray(verifications.kind, ["vip", "premio"]),
        eq(verifications.status, "approved"),
        gt(verifications.expiresAt, new Date())
      )
    )
    .limit(1);
  return rows.length > 0;
}

async function requireVip(acc: Account) {
  if (!(await isVip(acc))) throw new HttpError(403, "Recurso exclusivo do Plano VIP.");
}

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------
type Notice = { kind: string; title: string; body: string; link?: string };

export async function notify(accountIds: (number | null | undefined)[], n: Notice) {
  const ids = [...new Set(accountIds.filter((x): x is number => typeof x === "number"))];
  if (!ids.length) return;
  await db.insert(notifications).values(ids.map((accountId) => ({ accountId, kind: n.kind, title: n.title, body: n.body, link: n.link ?? "" })));
}

export async function adminIds() {
  const rows = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.role, "admin"));
  return rows.map((r) => r.id);
}

async function listNotifications(req: Request) {
  const acc = await requireAccount(req);
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.accountId, acc.id))
    .orderBy(desc(notifications.createdAt))
    .limit(40);
  const [{ unread }] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.accountId, acc.id), isNull(notifications.readAt)));
  return json({
    unread,
    items: rows.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      link: n.link,
      read: !!n.readAt,
      createdAt: n.createdAt.toISOString(),
    })),
  });
}

async function readNotifications(req: Request) {
  const acc = await requireAccount(req);
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.accountId, acc.id), isNull(notifications.readAt)));
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Agenda: horários
// ---------------------------------------------------------------------------
type Settings = typeof agendaSettings.$inferSelect;

async function getSettings(): Promise<Settings> {
  const [row] = await db.select().from(agendaSettings).where(eq(agendaSettings.id, 1)).limit(1);
  if (row) return row;
  const [created] = await db.insert(agendaSettings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(agendaSettings).where(eq(agendaSettings.id, 1)).limit(1))[0];
}

const workDaysOf = (s: Settings) =>
  s.workDays
    .split(",")
    .map((d) => Number(d))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};
const validTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const validDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + "T12:00:00Z"));

// Data de hoje no fuso de Brasília (AAAA-MM-DD)
const localDate = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => new Date(Date.parse(date + "T12:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();

function slotsOf(s: Settings, date: string) {
  if (!workDaysOf(s).includes(weekdayOf(date))) return [] as { start: Date; end: Date }[];
  const out: { start: Date; end: Date }[] = [];
  const startMin = toMinutes(s.startTime);
  const endMin = toMinutes(s.endTime);
  const step = Math.max(15, s.slotMinutes);
  for (let m = startMin; m + step <= endMin; m += step) {
    const hh = String(Math.floor(m / 60)).padStart(2, "0");
    const mm = String(m % 60).padStart(2, "0");
    const start = new Date(`${date}T${hh}:${mm}:00${TZ_OFFSET}`);
    out.push({ start, end: new Date(start.getTime() + step * 60_000) });
  }
  return out;
}

const fmtWhen = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: TZ, weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function publicSettings(s: Settings) {
  return {
    workDays: workDaysOf(s),
    startTime: s.startTime,
    endTime: s.endTime,
    slotMinutes: s.slotMinutes,
    daysAhead: s.daysAhead,
    timezone: "Horário de Brasília",
  };
}

async function slots(req: Request, url: URL) {
  const acc = await requireAccount(req);
  const admin = acc.role === "admin";
  const s = await getSettings();
  const today = localDate(new Date());
  const lastDay = addDays(today, s.daysAhead);
  let from = url.searchParams.get("from") || today;
  if (!validDate(from) || from < today) from = today;
  if (from > lastDay) from = lastDay;
  const days = Math.min(14, Math.max(1, Number(url.searchParams.get("days")) || 7));

  const dates: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    if (d > lastDay) break;
    dates.push(d);
  }
  const rangeStart = new Date(`${dates[0]}T00:00:00${TZ_OFFSET}`);
  const rangeEnd = new Date(`${addDays(dates[dates.length - 1], 1)}T00:00:00${TZ_OFFSET}`);
  const taken = await db
    .select()
    .from(appointments)
    .where(and(ne(appointments.status, "cancelled"), lt(appointments.startsAt, rangeEnd), gt(appointments.endsAt, rangeStart)));

  const now = Date.now();
  return json({
    settings: publicSettings(s),
    today,
    lastDay,
    from,
    isAdmin: admin,
    days: dates.map((date) => ({
      date,
      weekday: weekdayOf(date),
      slots: slotsOf(s, date).map(({ start, end }) => {
        const hit = taken.find((a) => +a.startsAt < +end && +a.endsAt > +start);
        let status = "free";
        if (hit) status = hit.status === "blocked" ? "blocked" : hit.accountId === acc.id ? "mine" : "busy";
        else if (+start - now < MIN_NOTICE_MS) status = "past";
        // Os clientes veem só "ocupado"; o criador vê quem marcou
        if (!admin && status === "blocked") status = "busy";
        return {
          start: start.toISOString(),
          end: end.toISOString(),
          status,
          appointmentId: hit && (admin || hit.accountId === acc.id) ? hit.id : null,
          clientName: admin && hit ? hit.clientName : undefined,
          topic: hit && (admin || hit.accountId === acc.id) ? hit.topic : undefined,
        };
      }),
    })),
  });
}

// Confere se o horário pedido existe na agenda e ainda está livre
async function checkSlot(startIso: unknown) {
  const s = await getSettings();
  const start = typeof startIso === "string" ? new Date(startIso) : new Date(NaN);
  if (isNaN(+start)) throw new HttpError(400, "Escolha um horário.");
  const date = localDate(start);
  const slot = slotsOf(s, date).find((x) => +x.start === +start);
  if (!slot) throw new HttpError(400, "Este horário não faz parte da agenda.");
  if (+start - Date.now() < MIN_NOTICE_MS) throw new HttpError(400, "Este horário já passou. Escolha outro.");
  if (date > addDays(localDate(new Date()), s.daysAhead)) throw new HttpError(400, "Este horário ainda não está aberto para agendamento.");
  const clash = await db
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(ne(appointments.status, "cancelled"), lt(appointments.startsAt, slot.end), gt(appointments.endsAt, slot.start)))
    .limit(1);
  if (clash.length) throw new HttpError(409, "Este horário acabou de ser reservado. Escolha outro.");
  return slot;
}

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

type Appointment = typeof appointments.$inferSelect;

function publicAppointment(a: Appointment, admin: boolean) {
  return {
    id: a.id,
    start: a.startsAt.toISOString(),
    end: a.endsAt.toISOString(),
    status: a.status,
    topic: a.topic,
    note: a.note,
    clientName: a.clientName,
    clientEmail: admin ? a.clientEmail : undefined,
    clientPhone: a.clientPhone,
    cancelledBy: a.cancelledBy,
    cancelReason: a.cancelReason,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

async function book(req: Request) {
  const acc = await requireAccount(req);
  const b = await body(req);
  const topic = str(b.topic, 120);
  if (topic.length < 2) throw new HttpError(400, "Informe o assunto do atendimento.");
  const open = await db
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(eq(appointments.accountId, acc.id), eq(appointments.status, "booked"), gt(appointments.startsAt, new Date())));
  if (open.length >= MAX_OPEN_BOOKINGS && acc.role !== "admin")
    throw new HttpError(409, `Você já tem ${MAX_OPEN_BOOKINGS} horários marcados. Cancele um para marcar outro.`);

  const slot = await checkSlot(b.start);
  let created: Appointment;
  try {
    [created] = await db
      .insert(appointments)
      .values({
        accountId: acc.id,
        clientName: str(b.name, 80) || acc.name,
        clientEmail: acc.email,
        clientPhone: str(b.phone, 30),
        topic,
        note: str(b.note, 500),
        startsAt: slot.start,
        endsAt: slot.end,
        status: "booked",
      })
      .returning();
  } catch (e) {
    if (isUniqueViolation(e)) throw new HttpError(409, "Este horário acabou de ser reservado. Escolha outro.");
    throw e;
  }
  const when = fmtWhen(created.startsAt);
  await notify(await adminIds(), {
    kind: "agenda",
    title: "Novo agendamento",
    body: `${created.clientName} marcou ${when} • ${topic}.`,
    link: "agenda",
  });
  await notify([acc.id], { kind: "agenda", title: "Horário confirmado", body: `Seu atendimento está marcado para ${when}.`, link: "agenda" });
  return json({ appointment: publicAppointment(created, acc.role === "admin") }, 201);
}

async function mine(req: Request) {
  const acc = await requireAccount(req);
  const rows = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.accountId, acc.id), ne(appointments.status, "blocked"), gt(appointments.startsAt, new Date(Date.now() - 30 * DAY_MS))))
    .orderBy(desc(appointments.startsAt))
    .limit(50);
  return json(rows.map((a) => publicAppointment(a, false)));
}

async function cancel(req: Request, id: number) {
  const acc = await requireAccount(req);
  const admin = acc.role === "admin";
  const [a] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
  if (!a || (!admin && a.accountId !== acc.id)) throw new HttpError(404, "Agendamento não encontrado.");
  if (a.status !== "booked") throw new HttpError(409, "Este agendamento já foi cancelado.");
  const b = await body(req);
  const reason = str(b.reason, 300);
  const by = admin && a.accountId !== acc.id ? "admin" : "client";
  const [updated] = await db
    .update(appointments)
    .set({ status: "cancelled", cancelledBy: by, cancelReason: reason, updatedAt: new Date() })
    .where(eq(appointments.id, id))
    .returning();
  const when = fmtWhen(a.startsAt);
  if (by === "admin") {
    await notify([a.accountId], {
      kind: "agenda",
      title: "Agendamento cancelado",
      body: `O atendimento de ${when} foi cancelado pelo A PONTE.${reason ? " Motivo: " + reason.replace(/[.!?]*$/, ".") : ""} Escolha um novo horário quando quiser.`,
      link: "agenda",
    });
  } else {
    await notify(await adminIds(), {
      kind: "agenda",
      title: "Agendamento cancelado pelo cliente",
      body: `${a.clientName} cancelou o horário de ${when}.${reason ? " Motivo: " + reason.replace(/[.!?]*$/, ".") : ""} O horário voltou a ficar livre.`,
      link: "agenda",
    });
    await notify([a.accountId], { kind: "agenda", title: "Cancelamento confirmado", body: `Seu horário de ${when} foi cancelado.`, link: "agenda" });
  }
  return json({ appointment: publicAppointment(updated, admin) });
}

// ---------------------------------------------------------------------------
// Agenda: administração (criador)
// ---------------------------------------------------------------------------
async function adminAgenda(req: Request, url: URL) {
  await requireAdmin(req);
  const from = new Date(Date.now() - DAY_MS);
  const to = new Date(Date.now() + Math.min(90, Number(url.searchParams.get("days")) || 60) * DAY_MS);
  const rows = await db
    .select()
    .from(appointments)
    .where(and(ne(appointments.status, "blocked"), gte(appointments.startsAt, from), lt(appointments.startsAt, to)))
    .orderBy(appointments.startsAt)
    .limit(300);
  return json({ settings: publicSettings(await getSettings()), appointments: rows.map((a) => publicAppointment(a, true)) });
}

// Depois de um cancelamento, o criador sugere outro horário livre ao cliente (aviso na plataforma)
async function adminSuggest(req: Request, id: number) {
  await requireAdmin(req);
  const [a] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
  if (!a || !a.accountId || a.status === "blocked") throw new HttpError(404, "Agendamento não encontrado.");
  const b = await body(req);
  const slot = await checkSlot(b.start);
  await notify([a.accountId], {
    kind: "agenda",
    title: "Novo horário sugerido",
    body: `O A PONTE sugere ${fmtWhen(slot.start)} para o seu atendimento (${a.topic}). Toque para marcar, se ficar bom para você.`,
    link: "agenda",
  });
  return json({ ok: true, start: slot.start.toISOString() });
}

async function adminSettings(req: Request) {
  await requireAdmin(req);
  const b = await body(req);
  const workDays = Array.isArray(b.workDays) ? [...new Set(b.workDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : null;
  if (!workDays || !workDays.length) throw new HttpError(400, "Escolha pelo menos um dia de atendimento.");
  if (!validTime(b.startTime) || !validTime(b.endTime)) throw new HttpError(400, "Informe os horários no formato 09:00.");
  const slotMinutes = [15, 20, 30, 45, 60, 90, 120].includes(Number(b.slotMinutes)) ? Number(b.slotMinutes) : 60;
  if (toMinutes(b.endTime) - toMinutes(b.startTime) < slotMinutes) throw new HttpError(400, "O horário final precisa vir depois do inicial.");
  const daysAhead = Math.min(90, Math.max(1, Number(b.daysAhead) || 30));
  await getSettings();
  const [s] = await db
    .update(agendaSettings)
    .set({ workDays: workDays.join(","), startTime: b.startTime, endTime: b.endTime, slotMinutes, daysAhead, updatedAt: new Date() })
    .where(eq(agendaSettings.id, 1))
    .returning();
  return json({ settings: publicSettings(s) });
}

async function adminBlock(req: Request, block: boolean) {
  const admin = await requireAdmin(req);
  const b = await body(req);
  if (!block) {
    const id = Number(b.id);
    await db.delete(appointments).where(and(eq(appointments.id, id), eq(appointments.status, "blocked")));
    return json({ ok: true });
  }
  const slot = await checkSlot(b.start);
  try {
    await db.insert(appointments).values({ accountId: admin.id, clientName: "Bloqueado", topic: "Horário bloqueado", startsAt: slot.start, endsAt: slot.end, status: "blocked" });
  } catch (e) {
    if (isUniqueViolation(e)) throw new HttpError(409, "Este horário já está ocupado.");
    throw e;
  }
  return json({ ok: true });
}

async function adminFeedUrl(req: Request, url: URL, reset: boolean) {
  await requireAdmin(req);
  const s = await getSettings();
  let token = s.feedToken;
  if (!token || reset) {
    token = randomBytes(24).toString("base64url");
    await db.update(agendaSettings).set({ feedToken: token }).where(eq(agendaSettings.id, 1));
  }
  return json({ url: `${url.origin}/ponte-api/agenda/feed/${token}.ics` });
}

// ---------------------------------------------------------------------------
// Agenda: calendário .ics (Google Agenda, iPhone, Outlook)
// ---------------------------------------------------------------------------
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (v: string) => v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

function icsEvent(a: Appointment, host: string, forAdmin: boolean) {
  const summary = forAdmin ? `A PONTE • ${a.clientName} • ${a.topic}` : `Atendimento A PONTE • ${a.topic}`;
  const desc = forAdmin
    ? [`Cliente: ${a.clientName}`, a.clientEmail && `E-mail: ${a.clientEmail}`, a.clientPhone && `Telefone: ${a.clientPhone}`, a.note && `Observação: ${a.note}`]
        .filter(Boolean)
        .join("\n")
    : "Agendado pela plataforma A PONTE.";
  return [
    "BEGIN:VEVENT",
    `UID:agenda-${a.id}@${host}`,
    `DTSTAMP:${icsDate(a.updatedAt)}`,
    `DTSTART:${icsDate(a.startsAt)}`,
    `DTEND:${icsDate(a.endsAt)}`,
    `SUMMARY:${icsText(summary)}`,
    `DESCRIPTION:${icsText(desc)}`,
    `STATUS:${a.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`,
    `SEQUENCE:${a.status === "cancelled" ? 1 : 0}`,
    "END:VEVENT",
  ].join("\r\n");
}

const icsCalendar = (events: string[], name: string) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//A PONTE//Agenda//PT-BR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(name)}`, `X-WR-TIMEZONE:${TZ}`, ...events, "END:VCALENDAR", ""].join("\r\n");

async function feed(token: string, url: URL) {
  const s = await getSettings();
  if (!s.feedToken || token !== s.feedToken) return json({ error: "Calendário não encontrado." }, 404);
  const rows = await db
    .select()
    .from(appointments)
    .where(and(ne(appointments.status, "blocked"), gt(appointments.startsAt, new Date(Date.now() - 60 * DAY_MS))))
    .orderBy(appointments.startsAt)
    .limit(1000);
  return new Response(icsCalendar(rows.map((a) => icsEvent(a, url.hostname, true)), "A PONTE • Agendamentos"), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" },
  });
}

async function appointmentIcs(req: Request, id: number, url: URL) {
  const acc = await requireAccount(req);
  const [a] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
  if (!a || (acc.role !== "admin" && a.accountId !== acc.id)) throw new HttpError(404, "Agendamento não encontrado.");
  return new Response(icsCalendar([icsEvent(a, url.hostname, acc.role === "admin")], "A PONTE"), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="agendamento-${a.id}.ics"`, "cache-control": "no-store" },
  });
}

// ---------------------------------------------------------------------------
// Meus Arquivos
// ---------------------------------------------------------------------------
type StoredFile = typeof storedFiles.$inferSelect;

// Tipos aceitos em cada pasta
function allowed(category: Category, mime: string) {
  if (category === "perfil" || category === "produtos") return mime.startsWith("image/");
  if (category === "verificacao") return mime.startsWith("image/") || mime === "application/pdf";
  if (category === "lives") return mime.startsWith("video/");
  return true;
}

const CATEGORY_HINT: Record<Category, string> = {
  perfil: "Na pasta Perfil, envie só imagens.",
  verificacao: "Nos documentos da verificação, envie imagem (foto do documento) ou PDF.",
  produtos: "Na pasta Produtos e lojas, envie só imagens.",
  lives: "Na pasta Gravações de lives, envie só vídeos.",
  outros: "",
};

const asCategory = (v: unknown): Category | null => (CATEGORIES.includes(v as Category) ? (v as Category) : null);

async function usage(accountId: number) {
  const [{ used }] = await db
    .select({ used: sql<number>`coalesce(sum(${storedFiles.size}), 0)::bigint` })
    .from(storedFiles)
    .where(eq(storedFiles.accountId, accountId));
  return Number(used);
}

async function purgeTrash(accountId: number) {
  const old = await db
    .select()
    .from(storedFiles)
    .where(and(eq(storedFiles.accountId, accountId), isNotNull(storedFiles.deletedAt), lt(storedFiles.deletedAt, new Date(Date.now() - TRASH_DAYS * DAY_MS))));
  for (const f of old) await destroyFile(f);
}

async function destroyFile(f: StoredFile) {
  await fileStore().delete(f.blobKey);
  await db.delete(storedFiles).where(eq(storedFiles.id, f.id));
}

async function sharesOf(fileIds: number[]) {
  if (!fileIds.length) return [] as (typeof fileShares.$inferSelect)[];
  return db
    .select()
    .from(fileShares)
    .where(and(inArray(fileShares.fileId, fileIds), isNull(fileShares.revokedAt)));
}

function publicFile(f: StoredFile, shares: (typeof fileShares.$inferSelect)[], origin: string) {
  const now = Date.now();
  return {
    id: f.id,
    category: f.category,
    name: f.name,
    mimeType: f.mimeType,
    size: f.size,
    createdAt: f.createdAt.toISOString(),
    deletedAt: f.deletedAt?.toISOString() ?? null,
    shares: shares
      .filter((s) => s.fileId === f.id && (!s.expiresAt || +s.expiresAt > now))
      .map((s) => ({ id: s.id, url: `${origin}/ponte-api/s/${s.token}`, expiresAt: s.expiresAt?.toISOString() ?? null })),
  };
}

async function listFiles(req: Request, url: URL) {
  const acc = await requireAccount(req);
  await purgeTrash(acc.id);
  const trash = url.searchParams.get("trash") === "1";
  const category = asCategory(url.searchParams.get("category"));
  const conds = [eq(storedFiles.accountId, acc.id), trash ? isNotNull(storedFiles.deletedAt) : isNull(storedFiles.deletedAt)];
  if (category) conds.push(eq(storedFiles.category, category));
  const rows = await db.select().from(storedFiles).where(and(...conds)).orderBy(desc(storedFiles.createdAt)).limit(300);
  const shares = await sharesOf(rows.map((f) => f.id));
  const counts = await db
    .select({ category: storedFiles.category, n: sql<number>`count(*)::int` })
    .from(storedFiles)
    .where(and(eq(storedFiles.accountId, acc.id), isNull(storedFiles.deletedAt)))
    .groupBy(storedFiles.category);
  const vip = await isVip(acc);
  return json({
    files: rows.map((f) => publicFile(f, shares, url.origin)),
    counts: Object.fromEntries(counts.map((c) => [c.category, c.n])),
    usage: { used: await usage(acc.id), quota: vip ? QUOTA_VIP : QUOTA_FREE, maxFile: MAX_FILE_BYTES },
    vip,
  });
}

async function uploadFile(req: Request, url: URL) {
  const acc = await requireAccount(req);
  const category = asCategory(url.searchParams.get("category"));
  if (!category) throw new HttpError(400, "Escolha a pasta do arquivo.");
  const mime = (req.headers.get("content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase().slice(0, 100);
  if (!allowed(category, mime)) throw new HttpError(400, CATEGORY_HINT[category] || "Tipo de arquivo não aceito.");
  let name = "arquivo";
  try {
    name = decodeURIComponent(req.headers.get("x-file-name") || "arquivo");
  } catch {
    /* nome inválido: usa o padrão */
  }
  name = name.replace(/[\\/\r\n"]/g, "_").trim().slice(0, 140) || "arquivo";

  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_FILE_BYTES) throw new HttpError(413, "O arquivo passa de 50 MB.");
  const data = await req.arrayBuffer();
  if (!data.byteLength) throw new HttpError(400, "O arquivo está vazio.");
  if (data.byteLength > MAX_FILE_BYTES) throw new HttpError(413, "O arquivo passa de 50 MB.");

  const vip = await isVip(acc);
  const quota = vip ? QUOTA_VIP : QUOTA_FREE;
  if ((await usage(acc.id)) + data.byteLength > quota)
    throw new HttpError(413, vip ? "Seu espaço de 2 GB está cheio. Apague arquivos para liberar espaço." : "Seu espaço de 200 MB está cheio. Apague arquivos ou assine o Plano VIP (2 GB).");

  const blobKey = `${acc.id}/${category}/${randomUUID()}`;
  await fileStore().set(blobKey, data, { metadata: { accountId: acc.id, category, name, mimeType: mime } });
  const [f] = await db.insert(storedFiles).values({ accountId: acc.id, category, name, mimeType: mime, size: data.byteLength, blobKey }).returning();
  return json({ file: publicFile(f, [], url.origin) }, 201);
}

// Cabeçalhos seguros: só imagem, vídeo, áudio e PDF abrem no navegador; o resto é baixado
function fileHeaders(f: StoredFile, download: boolean) {
  const inline = /^(image\/(png|jpe?g|gif|webp|avif|heic|heif)|video\/|audio\/|application\/pdf)/.test(f.mimeType) && !download;
  return {
    "content-type": inline ? f.mimeType : "application/octet-stream",
    "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'",
    "content-length": String(f.size),
  };
}

async function streamFile(f: StoredFile, download: boolean, cache = "private, no-store") {
  const stream = await fileStore().get(f.blobKey, { type: "stream" });
  if (!stream) throw new HttpError(404, "Arquivo não encontrado.");
  return new Response(stream as ReadableStream, { headers: { ...fileHeaders(f, download), "cache-control": cache } });
}

async function findFile(id: number) {
  const [f] = await db.select().from(storedFiles).where(eq(storedFiles.id, id)).limit(1);
  return f ?? null;
}

async function fileContent(req: Request, id: number, url: URL) {
  const acc = await requireAccount(req);
  const f = await findFile(id);
  // Controle de acesso: só o dono abre; a administração confere os documentos da verificação
  const canAdmin = acc.role === "admin" && f?.category === "verificacao";
  if (!f || (f.accountId !== acc.id && !canAdmin)) throw new HttpError(404, "Arquivo não encontrado.");
  return streamFile(f, url.searchParams.get("download") === "1");
}

async function deleteFile(req: Request, id: number, url: URL) {
  const acc = await requireAccount(req);
  const f = await findFile(id);
  if (!f || f.accountId !== acc.id) throw new HttpError(404, "Arquivo não encontrado.");
  const permanent = url.searchParams.get("permanent") === "1";
  // Plano VIP: o arquivo vai para a Lixeira e pode ser restaurado por 30 dias
  if (!permanent && !f.deletedAt && (await isVip(acc))) {
    await db.update(storedFiles).set({ deletedAt: new Date() }).where(eq(storedFiles.id, id));
    await db.update(fileShares).set({ revokedAt: new Date() }).where(and(eq(fileShares.fileId, id), isNull(fileShares.revokedAt)));
    return json({ ok: true, trashed: true });
  }
  await destroyFile(f);
  return json({ ok: true, trashed: false });
}

async function restoreFile(req: Request, id: number) {
  const acc = await requireAccount(req);
  const f = await findFile(id);
  if (!f || f.accountId !== acc.id || !f.deletedAt) throw new HttpError(404, "Arquivo não encontrado na Lixeira.");
  await db.update(storedFiles).set({ deletedAt: null }).where(eq(storedFiles.id, id));
  return json({ ok: true });
}

async function shareFile(req: Request, id: number, url: URL) {
  const acc = await requireAccount(req);
  await requireVip(acc);
  const f = await findFile(id);
  if (!f || f.accountId !== acc.id || f.deletedAt) throw new HttpError(404, "Arquivo não encontrado.");
  const b = await body(req);
  const days = [1, 7, 30].includes(Number(b.days)) ? Number(b.days) : 0;
  const token = randomBytes(18).toString("base64url");
  const [s] = await db
    .insert(fileShares)
    .values({ fileId: f.id, token, expiresAt: days ? new Date(Date.now() + days * DAY_MS) : null })
    .returning();
  return json({ share: { id: s.id, url: `${url.origin}/ponte-api/s/${token}`, expiresAt: s.expiresAt?.toISOString() ?? null } }, 201);
}

async function revokeShare(req: Request, id: number) {
  const acc = await requireAccount(req);
  const [row] = await db
    .select({ share: fileShares, owner: storedFiles.accountId })
    .from(fileShares)
    .innerJoin(storedFiles, eq(fileShares.fileId, storedFiles.id))
    .where(eq(fileShares.id, id))
    .limit(1);
  if (!row || row.owner !== acc.id) throw new HttpError(404, "Link não encontrado.");
  await db.update(fileShares).set({ revokedAt: new Date() }).where(eq(fileShares.id, id));
  return json({ ok: true });
}

async function sharedFile(token: string) {
  const [row] = await db
    .select({ share: fileShares, file: storedFiles })
    .from(fileShares)
    .innerJoin(storedFiles, eq(fileShares.fileId, storedFiles.id))
    .where(eq(fileShares.token, token))
    .limit(1);
  const expired = row && ((row.share.expiresAt && +row.share.expiresAt < Date.now()) || row.share.revokedAt || row.file.deletedAt);
  if (!row || expired)
    return new Response("Este link expirou ou foi desativado pelo dono do arquivo.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return streamFile(row.file, false, "private, max-age=300");
}

async function adminAccountFiles(req: Request, accountId: number, url: URL) {
  await requireAdmin(req);
  const rows = await db
    .select()
    .from(storedFiles)
    .where(and(eq(storedFiles.accountId, accountId), eq(storedFiles.category, "verificacao"), isNull(storedFiles.deletedAt)))
    .orderBy(desc(storedFiles.createdAt))
    .limit(50);
  return json(rows.map((f) => publicFile(f, [], url.origin)));
}

// ---------------------------------------------------------------------------
// Roteamento
// ---------------------------------------------------------------------------
export async function vipRoute(req: Request, path: string, url: URL): Promise<Response | null> {
  const m = req.method;
  let match: RegExpMatchArray | null;

  if (m === "GET" && path === "/notifications") return listNotifications(req);
  if (m === "POST" && path === "/notifications/read") return readNotifications(req);

  if (m === "GET" && path === "/agenda/slots") return slots(req, url);
  if (m === "GET" && path === "/agenda/mine") return mine(req);
  if (m === "POST" && path === "/agenda/appointments") return book(req);
  if (m === "POST" && (match = path.match(/^\/agenda\/appointments\/(\d+)\/cancel$/))) return cancel(req, Number(match[1]));
  if (m === "GET" && (match = path.match(/^\/agenda\/appointments\/(\d+)\/ics$/))) return appointmentIcs(req, Number(match[1]), url);
  if (m === "GET" && (match = path.match(/^\/agenda\/feed\/([A-Za-z0-9_-]{16,64})(\.ics)?$/))) return feed(match[1], url);
  if (m === "GET" && path === "/admin/agenda") return adminAgenda(req, url);
  if (m === "PUT" && path === "/admin/agenda/settings") return adminSettings(req);
  if (m === "POST" && (match = path.match(/^\/admin\/agenda\/appointments\/(\d+)\/suggest$/))) return adminSuggest(req, Number(match[1]));
  if (m === "POST" && path === "/admin/agenda/block") return adminBlock(req, true);
  if (m === "POST" && path === "/admin/agenda/unblock") return adminBlock(req, false);
  if (m === "GET" && path === "/admin/agenda/feed") return adminFeedUrl(req, url, false);
  if (m === "POST" && path === "/admin/agenda/feed/reset") return adminFeedUrl(req, url, true);

  if (m === "GET" && path === "/files") return listFiles(req, url);
  if (m === "POST" && path === "/files") return uploadFile(req, url);
  if (m === "GET" && (match = path.match(/^\/files\/(\d+)\/content$/))) return fileContent(req, Number(match[1]), url);
  if (m === "DELETE" && (match = path.match(/^\/files\/(\d+)$/))) return deleteFile(req, Number(match[1]), url);
  if (m === "POST" && (match = path.match(/^\/files\/(\d+)\/restore$/))) return restoreFile(req, Number(match[1]));
  if (m === "POST" && (match = path.match(/^\/files\/(\d+)\/share$/))) return shareFile(req, Number(match[1]), url);
  if (m === "DELETE" && (match = path.match(/^\/shares\/(\d+)$/))) return revokeShare(req, Number(match[1]));
  if (m === "GET" && (match = path.match(/^\/s\/([A-Za-z0-9_-]{16,64})$/))) return sharedFile(match[1]);
  if (m === "GET" && (match = path.match(/^\/admin\/accounts\/(\d+)\/files$/))) return adminAccountFiles(req, Number(match[1]), url);

  return null;
}
