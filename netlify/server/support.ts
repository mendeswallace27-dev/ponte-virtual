// Chamados de suporte dentro do A PONTE.
import { asc, desc, eq } from "drizzle-orm";
import { db, accounts, supportMessages, supportTickets } from "../../db/index.js";
import { HttpError, json, body } from "./http.js";
import { requireAccount, type Account } from "./auth.js";

const SUBJECT_MAX = 120;
const MESSAGE_MAX = 3000;

function requiredText(value: unknown, max: number, error: string) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new HttpError(400, error);
  if (text.length > max) throw new HttpError(400, `O limite é de ${max} caracteres.`);
  return text;
}

async function listTickets(account: Account) {
  const query = db
    .select({
      ticket: supportTickets,
      accountName: accounts.name,
      accountEmail: accounts.email,
    })
    .from(supportTickets)
    .innerJoin(accounts, eq(supportTickets.accountId, accounts.id));
  const rows = account.role === "admin"
    ? await query.orderBy(desc(supportTickets.updatedAt)).limit(100)
    : await query
      .where(eq(supportTickets.accountId, account.id))
      .orderBy(desc(supportTickets.updatedAt))
      .limit(100);

  return json({
    tickets: rows.map(({ ticket, accountName, accountEmail }) => ({
      id: ticket.id,
      accountId: ticket.accountId,
      accountName,
      accountEmail,
      subject: ticket.subject,
      status: ticket.status,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
    })),
  });
}

async function accessibleTicket(id: number, account: Account) {
  const [ticket] = await db.select().from(supportTickets).where(eq(supportTickets.id, id)).limit(1);
  if (!ticket || (account.role !== "admin" && ticket.accountId !== account.id)) {
    throw new HttpError(404, "Este chamado não foi encontrado.");
  }
  return ticket;
}

async function readTicket(id: number, account: Account) {
  const ticket = await accessibleTicket(id, account);
  const rows = await db
    .select({
      id: supportMessages.id,
      authorId: supportMessages.authorId,
      authorRole: supportMessages.authorRole,
      message: supportMessages.message,
      createdAt: supportMessages.createdAt,
      authorName: accounts.name,
    })
    .from(supportMessages)
    .innerJoin(accounts, eq(supportMessages.authorId, accounts.id))
    .where(eq(supportMessages.ticketId, id))
    .orderBy(asc(supportMessages.id))
    .limit(500);

  return json({
    ticket: {
      id: ticket.id,
      accountId: ticket.accountId,
      subject: ticket.subject,
      status: ticket.status,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
    },
    messages: rows.map((message) => ({
      id: message.id,
      authorId: message.authorId,
      authorName: message.authorName,
      isStaff: message.authorRole === "admin",
      message: message.message,
      createdAt: message.createdAt.toISOString(),
    })),
  });
}

async function createTicket(req: Request, account: Account) {
  const input = await body(req);
  const subject = requiredText(input.subject, SUBJECT_MAX, "Informe o assunto do chamado.");
  const message = requiredText(input.message, MESSAGE_MAX, "Escreva uma mensagem para o suporte.");
  const [ticket] = await db
    .insert(supportTickets)
    .values({ accountId: account.id, subject })
    .returning();
  await db.insert(supportMessages).values({
    ticketId: ticket.id,
    authorId: account.id,
    authorRole: account.role === "admin" ? "admin" : "user",
    message,
  });
  return json({ id: ticket.id }, 201);
}

async function addMessage(req: Request, id: number, account: Account) {
  const ticket = await accessibleTicket(id, account);
  if (ticket.status === "closed" && account.role !== "admin") {
    throw new HttpError(409, "Este chamado foi encerrado. Abra um novo chamado para continuar.");
  }
  const message = requiredText((await body(req)).message, MESSAGE_MAX, "Escreva uma mensagem.");
  await db.insert(supportMessages).values({
    ticketId: id,
    authorId: account.id,
    authorRole: account.role === "admin" ? "admin" : "user",
    message,
  });
  await db.update(supportTickets)
    .set({ status: "open", updatedAt: new Date() })
    .where(eq(supportTickets.id, id));
  return json({ ok: true }, 201);
}

async function setTicketStatus(req: Request, id: number, account: Account) {
  if (account.role !== "admin") throw new HttpError(403, "Permitido apenas para Administradores.");
  const status = (await body(req)).status;
  if (status !== "open" && status !== "closed") throw new HttpError(400, "Situação do chamado inválida.");
  const [ticket] = await db.update(supportTickets)
    .set({ status, updatedAt: new Date() })
    .where(eq(supportTickets.id, id))
    .returning({ id: supportTickets.id });
  if (!ticket) throw new HttpError(404, "Este chamado não foi encontrado.");
  return json({ ok: true });
}

export async function supportRoute(req: Request, path: string): Promise<Response | null> {
  const method = req.method;
  if (path === "/support/tickets" && (method === "GET" || method === "POST")) {
    const account = await requireAccount(req);
    return method === "GET" ? listTickets(account) : createTicket(req, account);
  }

  const match = path.match(/^\/support\/tickets\/(\d+)(?:\/(messages|status))?$/);
  if (!match) return null;
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "Chamado inválido.");
  const account = await requireAccount(req);
  if (!match[2] && method === "GET") return readTicket(id, account);
  if (match[2] === "messages" && method === "POST") return addMessage(req, id, account);
  if (match[2] === "status" && method === "POST") return setTicketStatus(req, id, account);
  return null;
}
