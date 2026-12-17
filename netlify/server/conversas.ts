// A PONTE — Conversas Privadas (mensagens diretas entre perfis da Rede).
// Rotas em /ponte-api/social/dm/*. Só quem participa da conversa lê as mensagens.
// Amigos conversam entre si e vendedores atendem seus clientes pelo mesmo canal.
import { and, desc, eq, gt, or, sql } from "drizzle-orm";
import { db, socialProfiles, dmConversations, dmMessages } from "../../db/index.js";
import { HttpError, json, body, str } from "./http.js";
import { requireProfile, mediaStore, MEDIA_PREFIX, imageIsAppropriate } from "./social.js";

type Conversation = typeof dmConversations.$inferSelect;

const MAX_TEXT = 2000;
const MAX_PER_MINUTE = 20;
const IMAGE_URL = /^\/ponte-api\/social\/media\/(\d+\/[0-9a-f-]{36}\.(jpg|png|webp))$/;
const CONTENT_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

const CONV_ID = sql.raw(`"dm_conversations"."id"`);
const CONV_A = sql.raw(`"dm_conversations"."profile_a"`);

const otherOf = (c: Conversation, meId: number) => (c.profileA === meId ? c.profileB : c.profileA);
const myReadCol = (meId: number) => sql`case when ${CONV_A} = ${meId} then "dm_conversations"."a_read_at" else "dm_conversations"."b_read_at" end`;

async function loadConversation(id: number, meId: number) {
  const [c] = await db.select().from(dmConversations).where(eq(dmConversations.id, id)).limit(1);
  if (!c || (c.profileA !== meId && c.profileB !== meId)) throw new HttpError(404, "Conversa não encontrada.");
  return c;
}

async function person(id: number) {
  const [p] = await db
    .select({ id: socialProfiles.id, name: socialProfiles.name, handle: socialProfiles.handle, avatarUrl: socialProfiles.avatarUrl, role: socialProfiles.role })
    .from(socialProfiles)
    .where(eq(socialProfiles.id, id))
    .limit(1);
  return p ?? null;
}

const blockState = (c: Conversation, meId: number) => (c.blockedBy == null ? null : c.blockedBy === meId ? "me" : "them");

function conversationInfo(c: Conversation, meId: number, other: Awaited<ReturnType<typeof person>>) {
  const otherRead = c.profileA === meId ? c.bReadAt : c.aReadAt;
  return {
    id: c.id,
    other,
    blocked: blockState(c, meId),
    otherReadAt: otherRead ? otherRead.toISOString() : null,
  };
}

// Lista de conversas (só as que já têm mensagem), da mais recente para a mais antiga
async function list(req: Request) {
  const me = await requireProfile(req);
  const otherId = sql`case when ${CONV_A} = ${me.id} then "dm_conversations"."profile_b" else ${CONV_A} end`;
  const lastMsg = (col: string) => sql.raw(`(select m.${col} from dm_messages m where m.conversation_id = "dm_conversations"."id" order by m.id desc limit 1)`);
  const rows = await db
    .select({
      id: dmConversations.id,
      blockedBy: dmConversations.blockedBy,
      lastMessageAt: dmConversations.lastMessageAt,
      otherId: socialProfiles.id,
      otherName: socialProfiles.name,
      otherHandle: socialProfiles.handle,
      otherAvatar: socialProfiles.avatarUrl,
      otherRole: socialProfiles.role,
      lastText: sql<string | null>`${lastMsg("text")}`,
      lastImage: sql<string | null>`${lastMsg("image_url")}`,
      lastSender: sql<number | null>`${lastMsg("sender_id")}`,
      unread: sql<number>`(select count(*)::int from dm_messages m where m.conversation_id = ${CONV_ID} and m.sender_id <> ${me.id} and m.created_at > coalesce(${myReadCol(me.id)}, 'epoch'::timestamptz))`,
    })
    .from(dmConversations)
    .innerJoin(socialProfiles, sql`${socialProfiles.id} = ${otherId}`)
    .where(
      and(
        or(eq(dmConversations.profileA, me.id), eq(dmConversations.profileB, me.id)),
        sql`exists(select 1 from dm_messages m where m.conversation_id = ${CONV_ID})`
      )
    )
    .orderBy(desc(dmConversations.lastMessageAt))
    .limit(100);
  return json(
    rows.map((r) => ({
      id: r.id,
      other: { id: r.otherId, name: r.otherName, handle: r.otherHandle, avatarUrl: r.otherAvatar, role: r.otherRole },
      blocked: r.blockedBy == null ? null : r.blockedBy === me.id ? "me" : "them",
      unread: r.unread,
      lastAt: r.lastMessageAt.toISOString(),
      last: { text: r.lastText || "", hasImage: !!r.lastImage, mine: r.lastSender === me.id },
    }))
  );
}

async function unreadTotal(req: Request) {
  const me = await requireProfile(req);
  const [row] = await db
    .select({
      unread: sql<number>`count(*)::int`,
    })
    .from(dmMessages)
    .innerJoin(dmConversations, eq(dmMessages.conversationId, dmConversations.id))
    .where(
      and(
        or(eq(dmConversations.profileA, me.id), eq(dmConversations.profileB, me.id)),
        sql`${dmMessages.senderId} <> ${me.id}`,
        sql`${dmMessages.createdAt} > coalesce(${myReadCol(me.id)}, 'epoch'::timestamptz)`
      )
    );
  return json({ unread: row?.unread ?? 0 });
}

// Abre (ou cria) a conversa com um perfil
async function openWith(req: Request, otherId: number) {
  const me = await requireProfile(req);
  if (otherId === me.id) throw new HttpError(400, "Você não pode conversar com você mesmo.");
  const other = await person(otherId);
  if (!other) throw new HttpError(404, "Este perfil não existe mais.");
  const [a, b] = me.id < otherId ? [me.id, otherId] : [otherId, me.id];
  await db.insert(dmConversations).values({ profileA: a, profileB: b }).onConflictDoNothing();
  const [c] = await db.select().from(dmConversations).where(and(eq(dmConversations.profileA, a), eq(dmConversations.profileB, b))).limit(1);
  return json(conversationInfo(c, me.id, other));
}

function messageOut(m: typeof dmMessages.$inferSelect, meId: number) {
  return { id: m.id, text: m.text, imageUrl: m.imageUrl, createdAt: m.createdAt.toISOString(), mine: m.senderId === meId };
}

// Mensagens da conversa. Com ?after=<id> devolve só as novas (o aparelho consulta de tempos em tempos).
async function messages(req: Request, id: number, url: URL) {
  const me = await requireProfile(req);
  const c = await loadConversation(id, me.id);
  const after = Number(url.searchParams.get("after") || 0);
  let rows;
  if (Number.isInteger(after) && after > 0) {
    rows = await db
      .select()
      .from(dmMessages)
      .where(and(eq(dmMessages.conversationId, id), gt(dmMessages.id, after)))
      .orderBy(dmMessages.id)
      .limit(200);
  } else {
    rows = (await db.select().from(dmMessages).where(eq(dmMessages.conversationId, id)).orderBy(desc(dmMessages.id)).limit(150)).reverse();
  }
  // Marca como lido para quem abriu
  const now = new Date();
  const [updated] = await db
    .update(dmConversations)
    .set(c.profileA === me.id ? { aReadAt: now } : { bReadAt: now })
    .where(eq(dmConversations.id, id))
    .returning();
  return json({ ...conversationInfo(updated ?? c, me.id, await person(otherOf(c, me.id))), messages: rows.map((m) => messageOut(m, me.id)) });
}

async function send(req: Request, id: number) {
  const me = await requireProfile(req);
  const c = await loadConversation(id, me.id);
  if (c.blockedBy === me.id) throw new HttpError(403, "Você bloqueou esta conversa. Desbloqueie para enviar mensagens.");
  if (c.blockedBy != null) throw new HttpError(403, "Esta pessoa não está recebendo mensagens suas.");

  const b = await body(req);
  const text = str(b.text, MAX_TEXT);
  const rawImage = str(b.imageUrl, 300);
  let imageUrl: string | null = null;
  if (rawImage) {
    const m = IMAGE_URL.exec(rawImage);
    if (!m || !m[1].startsWith(me.id + "/")) throw new HttpError(400, "Foto inválida. Envie de novo.");
    imageUrl = rawImage;
  }
  if (!text && !imageUrl) throw new HttpError(400, "Escreva uma mensagem ou escolha uma foto.");

  // Proteção contra envio em massa
  const [{ recent }] = await db
    .select({ recent: sql<number>`count(*)::int` })
    .from(dmMessages)
    .where(and(eq(dmMessages.senderId, me.id), gt(dmMessages.createdAt, new Date(Date.now() - 60_000))));
  if (recent >= MAX_PER_MINUTE) throw new HttpError(429, "Muitas mensagens em pouco tempo. Espere um minutinho.");

  // Moderação da foto antes de chegar à outra pessoa
  if (imageUrl) {
    const key = IMAGE_URL.exec(imageUrl)![1];
    const entry = await mediaStore().get(key, { type: "arrayBuffer" });
    if (!entry) throw new HttpError(400, "A foto não chegou. Envie de novo.");
    const ext = key.split(".").pop()!;
    if (!(await imageIsAppropriate(entry, CONTENT_TYPES[ext]))) {
      await mediaStore().delete(key).catch(() => {});
      throw new HttpError(422, "Esta foto não pode ser enviada: ela parece ter conteúdo impróprio. Aqui o espaço é seguro e respeitoso para todos.");
    }
  }

  const [msg] = await db.insert(dmMessages).values({ conversationId: id, senderId: me.id, text, imageUrl }).returning();
  await db
    .update(dmConversations)
    .set({ lastMessageAt: msg.createdAt, ...(c.profileA === me.id ? { aReadAt: msg.createdAt } : { bReadAt: msg.createdAt }) })
    .where(eq(dmConversations.id, id));
  return json(messageOut(msg, me.id), 201);
}

async function removeMessage(req: Request, id: number, messageId: number) {
  const me = await requireProfile(req);
  await loadConversation(id, me.id);
  const [m] = await db.select().from(dmMessages).where(and(eq(dmMessages.id, messageId), eq(dmMessages.conversationId, id))).limit(1);
  if (!m) throw new HttpError(404, "Esta mensagem não existe mais.");
  if (m.senderId !== me.id) throw new HttpError(403, "Você só pode apagar as suas mensagens.");
  await db.delete(dmMessages).where(eq(dmMessages.id, messageId));
  if (m.imageUrl?.startsWith(MEDIA_PREFIX)) await mediaStore().delete(m.imageUrl.slice(MEDIA_PREFIX.length)).catch(() => {});
  return json({ ok: true });
}

// Bloquear / desbloquear: quem bloqueou é o único que pode desbloquear
async function toggleBlock(req: Request, id: number) {
  const me = await requireProfile(req);
  const c = await loadConversation(id, me.id);
  if (c.blockedBy != null && c.blockedBy !== me.id) throw new HttpError(403, "Esta conversa foi bloqueada pela outra pessoa.");
  const blockedBy = c.blockedBy === me.id ? null : me.id;
  await db.update(dmConversations).set({ blockedBy }).where(eq(dmConversations.id, id));
  return json({ blocked: blockedBy ? "me" : null });
}

export async function conversasRoute(req: Request, path: string, url: URL): Promise<Response | null> {
  const m = req.method;
  if (m === "GET" && path === "") return list(req);
  if (m === "GET" && path === "/unread") return unreadTotal(req);
  let match = path.match(/^\/with\/(\d+)$/);
  if (m === "POST" && match) return openWith(req, Number(match[1]));
  match = path.match(/^\/(\d+)\/messages$/);
  if (m === "GET" && match) return messages(req, Number(match[1]), url);
  if (m === "POST" && match) return send(req, Number(match[1]));
  match = path.match(/^\/(\d+)\/messages\/(\d+)$/);
  if (m === "DELETE" && match) return removeMessage(req, Number(match[1]), Number(match[2]));
  match = path.match(/^\/(\d+)\/block$/);
  if (m === "POST" && match) return toggleBlock(req, Number(match[1]));
  return null;
}
