// A PONTE — Rede social pessoal, Desabafe Aqui e Assistente.
// Rotas em /ponte-api/social/*, /ponte-api/desabafe e /ponte-api/assistente.
// O perfil social é identificado pelo token do aparelho (cabeçalho x-ponte-token).
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { getStore } from "@netlify/blobs";
import Anthropic from "@anthropic-ai/sdk";
import { db, accounts, verifications, hiddenMedia, socialProfiles, socialPosts, socialLikes, socialFollows, socialComments } from "../../db/index.js";
import { HttpError, json, body, str, validSocialToken, sha256 } from "./http.js";

type Profile = typeof socialProfiles.$inferSelect;

const CREATOR_HANDLES = ["@wmqueiroz"];
export const MEDIA_PREFIX = "/ponte-api/social/media/";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const VIDEO_TYPES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const VIDEO_EXT = /\.(mp4|webm|mov)$/;
const AI_MODEL = "claude-haiku-5-5";

export const mediaStore = () => getStore("rede-media");

// ---------------------------------------------------------------------------
// Perfil do aparelho
// ---------------------------------------------------------------------------
function deviceToken(req: Request) {
  const t = req.headers.get("x-ponte-token");
  return validSocialToken(t) ? t : "";
}

export async function currentProfile(req: Request): Promise<Profile | null> {
  const token = deviceToken(req);
  if (!token) return null;
  const [p] = await db.select().from(socialProfiles).where(eq(socialProfiles.tokenHash, sha256(token))).limit(1);
  return p ?? null;
}

export async function requireProfile(req: Request) {
  const p = await currentProfile(req);
  if (!p) throw new HttpError(401, "Crie seu perfil social primeiro.");
  return p;
}

// Conta de acesso ligada a este aparelho (define o selo de nível que o perfil pode mostrar)
async function linkedAccount(token: string) {
  if (!token) return null;
  const [acc] = await db.select().from(accounts).where(eq(accounts.socialToken, token)).limit(1);
  return acc ?? null;
}

async function sellerActive(accountId: number) {
  const rows = await db
    .select({ id: verifications.id })
    .from(verifications)
    .where(
      and(
        eq(verifications.accountId, accountId),
        inArray(verifications.kind, ["seller", "premio"]),
        eq(verifications.status, "approved"),
        gt(verifications.expiresAt, new Date())
      )
    )
    .limit(1);
  return rows.length > 0;
}

// O nível exibido na Rede é conferido no servidor: ninguém se declara Administrador ou Vendedor sozinho
async function allowedRole(requested: unknown, token: string) {
  const acc = await linkedAccount(token);
  const want = requested === "admin" || requested === "verified" ? requested : "user";
  if (!acc) return { role: "user", acc };
  if (acc.role === "admin") return { role: want, acc };
  if (want !== "user" && (await sellerActive(acc.id))) return { role: "verified", acc };
  return { role: "user", acc };
}

function normalizeHandle(raw: string, fallbackName: string) {
  const base = (raw || fallbackName)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9._]/g, "")
    .slice(0, 30);
  return base.length >= 3 ? "@" + base : "";
}

// ---------------------------------------------------------------------------
// Consultas com contagens
// ---------------------------------------------------------------------------
// Colunas sempre qualificadas: dentro das subconsultas, um "id" solto apontaria para a tabela errada
const PROFILE_ID = sql.raw(`"social_profiles"."id"`);
const POST_ID = sql.raw(`"social_posts"."id"`);
const followersCount = sql<number>`(select count(*)::int from social_follows f where f.following_id = ${PROFILE_ID})`;
const followingCount = sql<number>`(select count(*)::int from social_follows f where f.follower_id = ${PROFILE_ID})`;
const postsCount = sql<number>`(select count(*)::int from social_posts p2 where p2.profile_id = ${PROFILE_ID})`;
const isFollowedBy = (meId: number | null) =>
  meId
    ? sql<boolean>`exists(select 1 from social_follows f where f.follower_id = ${meId} and f.following_id = ${PROFILE_ID})`
    : sql<boolean>`false`;

const profileFields = (meId: number | null) => ({
  id: socialProfiles.id,
  name: socialProfiles.name,
  handle: socialProfiles.handle,
  bio: socialProfiles.bio,
  avatarUrl: socialProfiles.avatarUrl,
  role: socialProfiles.role,
  createdAt: socialProfiles.createdAt,
  followers: followersCount,
  following: followingCount,
  posts: postsCount,
  isFollowing: isFollowedBy(meId),
});

async function people(where: SQL | undefined, meId: number | null, limit = 30) {
  const rows = await db
    .select(profileFields(meId))
    .from(socialProfiles)
    .where(where)
    .orderBy(desc(followersCount), desc(socialProfiles.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

// ---------------------------------------------------------------------------
// Ranking "Em alta" (alcance orgânico, sem anúncio pago)
// Toda publicação nova ganha um impulso de largada nas primeiras 24 horas, e
// quem está começando (até 3 posts) ganha um empurrão extra. Curtidas,
// comentários, compartilhamentos e visualizações somam pontos, e o tempo vai
// baixando a pontuação aos poucos, para o feed sempre girar e dar vez a todos.
// ---------------------------------------------------------------------------
const likesOf = sql<number>`(select count(*)::int from social_likes l where l.post_id = ${POST_ID})`;
const commentsOf = sql<number>`(select count(*)::int from social_comments c where c.post_id = ${POST_ID})`;
const ageHours = sql`(extract(epoch from (now() - "social_posts"."created_at")) / 3600.0)`;
const authorPosts = sql`(select count(*) from social_posts p3 where p3.profile_id = "social_posts"."profile_id")`;
const trendingScore = sql`(
  (${likesOf} * 3 + ${commentsOf} * 4 + "social_posts"."shares" * 6 + "social_posts"."views" * 0.15 + 2
   + case when ${ageHours} < 24 then 10 else 0 end
   + case when ${authorPosts} <= 3 then 4 else 0 end)
  / power(${ageHours} + 2, 1.4)
)`;

export type FeedOrder = "recent" | "trending";

async function posts(where: SQL | undefined, meId: number | null, limit = 50, order: FeedOrder = "recent") {
  const rows = await db
    .select({
      id: socialPosts.id,
      text: socialPosts.text,
      imageUrl: socialPosts.imageUrl,
      mediaType: socialPosts.mediaType,
      views: socialPosts.views,
      shares: socialPosts.shares,
      createdAt: socialPosts.createdAt,
      authorId: socialProfiles.id,
      authorName: socialProfiles.name,
      authorHandle: socialProfiles.handle,
      authorAvatar: socialProfiles.avatarUrl,
      authorRole: socialProfiles.role,
      likes: likesOf,
      comments: commentsOf,
      likedByMe: meId
        ? sql<boolean>`exists(select 1 from social_likes l where l.post_id = ${POST_ID} and l.profile_id = ${meId})`
        : sql<boolean>`false`,
    })
    .from(socialPosts)
    .innerJoin(socialProfiles, eq(socialPosts.profileId, socialProfiles.id))
    .where(where)
    .orderBy(...(order === "trending" ? [desc(trendingScore), desc(socialPosts.id)] : [desc(socialPosts.createdAt), desc(socialPosts.id)]))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    imageUrl: r.imageUrl,
    mediaType: r.mediaType === "video" ? "video" : "image",
    createdAt: r.createdAt.toISOString(),
    likes: r.likes,
    comments: r.comments,
    shares: r.shares,
    views: r.views,
    // Selo "Em alta": publicação das últimas 24 horas que já está engajando
    hot: Date.now() - r.createdAt.getTime() < 86_400_000 && r.likes + r.comments * 2 + r.shares * 3 + Math.floor(r.views / 20) >= 5,
    likedByMe: r.likedByMe,
    isMine: meId === r.authorId,
    author: { id: r.authorId, name: r.authorName, handle: r.authorHandle, avatarUrl: r.authorAvatar, role: r.authorRole },
  }));
}

async function profileSummary(id: number, meId: number | null) {
  const [p] = await people(eq(socialProfiles.id, id), meId, 1);
  return p ?? null;
}

const likeTerm = (q: string) => `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;

// ---------------------------------------------------------------------------
// Rotas da Rede
// ---------------------------------------------------------------------------
async function saveMe(req: Request) {
  const token = deviceToken(req);
  if (!token) throw new HttpError(400, "Aparelho não identificado. Atualize a página e tente de novo.");
  const b = await body(req);
  const name = str(b.name, 60);
  if (name.length < 2) throw new HttpError(400, "Informe seu nome (pelo menos 2 letras).");
  const handle = normalizeHandle(str(b.handle, 40), name);
  if (!handle) throw new HttpError(400, "Escolha um @ com pelo menos 3 letras ou números.");
  const bio = str(b.bio, 300);
  const avatarUrl = str(b.avatarUrl, 300);
  if (avatarUrl && !avatarUrl.startsWith(MEDIA_PREFIX) && !/^https:\/\//.test(avatarUrl)) {
    throw new HttpError(400, "Foto de perfil inválida.");
  }

  const { role, acc } = await allowedRole(b.role, token);
  if (CREATOR_HANDLES.includes(handle) && !acc?.isCreator) {
    throw new HttpError(409, "Este @ é reservado para a conta oficial do A PONTE.");
  }

  const tokenHash = sha256(token);
  const [taken] = await db.select({ tokenHash: socialProfiles.tokenHash }).from(socialProfiles).where(eq(socialProfiles.handle, handle)).limit(1);
  if (taken && taken.tokenHash !== tokenHash) throw new HttpError(409, `O ${handle} já está em uso. Escolha outro.`);

  const [saved] = await db
    .insert(socialProfiles)
    .values({ tokenHash, name, handle, bio, avatarUrl, role })
    .onConflictDoUpdate({ target: socialProfiles.tokenHash, set: { name, handle, bio, avatarUrl, role } })
    .returning();

  // Mantém o vínculo da conta com o perfil (selos na Rede e restauração em outro aparelho)
  if (acc && (acc.socialProfileId !== saved.id || acc.socialHandle !== saved.handle)) {
    await db.update(accounts).set({ socialProfileId: saved.id, socialHandle: saved.handle }).where(eq(accounts.id, acc.id));
  }
  return json(await profileSummary(saved.id, saved.id));
}

async function upload(req: Request) {
  const me = await requireProfile(req);
  const type = (req.headers.get("content-type") || "").split(";")[0].trim();
  const isVideo = type in VIDEO_TYPES;
  if (!isVideo && !(type in IMAGE_TYPES)) throw new HttpError(400, "Envie uma foto (JPG, PNG ou WebP) ou um vídeo (MP4, WebM ou MOV).");
  const max = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  const tooBig = isVideo ? "O vídeo é grande demais (máximo de 30 MB)." : "A imagem é grande demais (máximo de 5 MB).";
  if (Number(req.headers.get("content-length") || 0) > max) throw new HttpError(413, tooBig);
  const data = await req.arrayBuffer();
  if (!data.byteLength) throw new HttpError(400, "O arquivo chegou vazio. Tente de novo.");
  if (data.byteLength > max) throw new HttpError(413, tooBig);
  const ext = isVideo ? VIDEO_TYPES[type] : IMAGE_TYPES[type];
  const key = `${me.id}/${randomUUID()}.${ext}`;
  await mediaStore().set(key, data, { metadata: { contentType: type } });
  return json({ url: MEDIA_PREFIX + key, mediaType: isVideo ? "video" : "image" });
}

async function media(req: Request, key: string) {
  if (!/^\d+\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|webm|mov)$/.test(key)) return json({ error: "Mídia não encontrada." }, 404);
  const entry = await mediaStore().getWithMetadata(key, { type: "arrayBuffer" });
  if (!entry) return json({ error: "Mídia não encontrada." }, 404);
  const type = String(entry.metadata?.contentType || "image/jpeg");
  const headers: Record<string, string> = {
    "content-type": type,
    "cache-control": "public, max-age=31536000, immutable",
    "accept-ranges": "bytes",
  };
  // Vídeos: o Safari do iPhone só toca se o servidor responder a pedidos por partes (Range)
  const total = entry.data.byteLength;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start >= total || start > end) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    }
    return new Response(entry.data.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${total}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(entry.data, { headers: { ...headers, "content-length": String(total) } });
}

async function createPost(req: Request) {
  const me = await requireProfile(req);
  const b = await body(req);
  const text = str(b.text, 2000);
  if (!text) throw new HttpError(400, "Escreva algo para publicar.");
  let imageUrl: string | null = str(b.imageUrl, 300) || null;
  if (imageUrl && !imageUrl.startsWith(MEDIA_PREFIX + me.id + "/")) throw new HttpError(400, "Mídia inválida. Envie a foto ou o vídeo de novo.");
  const mediaType = imageUrl && VIDEO_EXT.test(imageUrl) ? "video" : "image";
  const [post] = await db.insert(socialPosts).values({ profileId: me.id, text, imageUrl, mediaType }).returning({ id: socialPosts.id });
  const [created] = await posts(eq(socialPosts.id, post.id), me.id, 1);
  return json(created, 201);
}

async function deletePost(req: Request, id: number) {
  const me = await requireProfile(req);
  const [post] = await db.select().from(socialPosts).where(eq(socialPosts.id, id)).limit(1);
  if (!post) throw new HttpError(404, "Esta publicação não existe mais.");
  if (post.profileId !== me.id) throw new HttpError(403, "Só quem publicou pode apagar esta publicação.");
  await db.delete(socialPosts).where(eq(socialPosts.id, id));
  if (post.imageUrl?.startsWith(MEDIA_PREFIX)) {
    await mediaStore().delete(post.imageUrl.slice(MEDIA_PREFIX.length)).catch(() => {});
  }
  return json({ ok: true });
}

async function toggleLike(req: Request, id: number) {
  const me = await requireProfile(req);
  const [post] = await db.select({ id: socialPosts.id }).from(socialPosts).where(eq(socialPosts.id, id)).limit(1);
  if (!post) throw new HttpError(404, "Esta publicação não existe mais.");
  const removed = await db
    .delete(socialLikes)
    .where(and(eq(socialLikes.postId, id), eq(socialLikes.profileId, me.id)))
    .returning();
  if (!removed.length) await db.insert(socialLikes).values({ postId: id, profileId: me.id }).onConflictDoNothing();
  const [{ likes }] = await db.select({ likes: sql<number>`count(*)::int` }).from(socialLikes).where(eq(socialLikes.postId, id));
  return json({ liked: !removed.length, likes });
}

async function toggleFollow(req: Request, id: number) {
  const me = await requireProfile(req);
  if (id === me.id) throw new HttpError(400, "Você não pode seguir a si mesmo.");
  const [target] = await db.select({ id: socialProfiles.id }).from(socialProfiles).where(eq(socialProfiles.id, id)).limit(1);
  if (!target) throw new HttpError(404, "Este perfil não existe mais.");
  const removed = await db
    .delete(socialFollows)
    .where(and(eq(socialFollows.followerId, me.id), eq(socialFollows.followingId, id)))
    .returning();
  if (!removed.length) await db.insert(socialFollows).values({ followerId: me.id, followingId: id }).onConflictDoNothing();
  return json({ following: !removed.length });
}

async function feed(req: Request, url: URL) {
  const me = await currentProfile(req);
  if (url.searchParams.get("scope") === "following") {
    if (!me) return json([]);
    const followed = db.select({ id: socialFollows.followingId }).from(socialFollows).where(eq(socialFollows.followerId, me.id));
    return json(await posts(or(inArray(socialPosts.profileId, followed), eq(socialPosts.profileId, me.id)), me.id));
  }
  const order: FeedOrder = url.searchParams.get("scope") === "trending" ? "trending" : "recent";
  return json(await posts(undefined, me?.id ?? null, 50, order));
}

// ---------------------------------------------------------------------------
// Alcance: post avulso, comentários, compartilhamentos e visualizações
// ---------------------------------------------------------------------------
async function onePost(req: Request, id: number) {
  const me = await currentProfile(req);
  const [p] = await posts(eq(socialPosts.id, id), me?.id ?? null, 1);
  if (!p) throw new HttpError(404, "Esta publicação não existe mais.");
  return json(p);
}

async function postExists(id: number) {
  const [post] = await db.select({ id: socialPosts.id, profileId: socialPosts.profileId }).from(socialPosts).where(eq(socialPosts.id, id)).limit(1);
  if (!post) throw new HttpError(404, "Esta publicação não existe mais.");
  return post;
}

async function listComments(req: Request, id: number) {
  const me = await currentProfile(req);
  await postExists(id);
  const rows = await db
    .select({
      id: socialComments.id,
      text: socialComments.text,
      createdAt: socialComments.createdAt,
      authorId: socialProfiles.id,
      authorName: socialProfiles.name,
      authorHandle: socialProfiles.handle,
      authorAvatar: socialProfiles.avatarUrl,
    })
    .from(socialComments)
    .innerJoin(socialProfiles, eq(socialComments.profileId, socialProfiles.id))
    .where(eq(socialComments.postId, id))
    .orderBy(socialComments.createdAt, socialComments.id)
    .limit(200);
  return json(
    rows.map((r) => ({
      id: r.id,
      text: r.text,
      createdAt: r.createdAt.toISOString(),
      isMine: me?.id === r.authorId,
      author: { id: r.authorId, name: r.authorName, handle: r.authorHandle, avatarUrl: r.authorAvatar },
    }))
  );
}

async function addComment(req: Request, id: number) {
  const me = await requireProfile(req);
  await postExists(id);
  const text = str((await body(req)).text, 500);
  if (!text) throw new HttpError(400, "Escreva o comentário.");
  const [c] = await db.insert(socialComments).values({ postId: id, profileId: me.id, text }).returning();
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(socialComments).where(eq(socialComments.postId, id));
  return json(
    {
      comment: { id: c.id, text: c.text, createdAt: c.createdAt.toISOString(), isMine: true, author: { id: me.id, name: me.name, handle: me.handle, avatarUrl: me.avatarUrl } },
      comments: total,
    },
    201
  );
}

async function deleteComment(req: Request, postId: number, commentId: number) {
  const me = await requireProfile(req);
  const post = await postExists(postId);
  const [c] = await db.select().from(socialComments).where(and(eq(socialComments.id, commentId), eq(socialComments.postId, postId))).limit(1);
  if (!c) throw new HttpError(404, "Este comentário não existe mais.");
  // Quem comentou ou o dono da publicação podem apagar
  if (c.profileId !== me.id && post.profileId !== me.id) throw new HttpError(403, "Você não pode apagar este comentário.");
  await db.delete(socialComments).where(eq(socialComments.id, commentId));
  return json({ ok: true });
}

async function sharePost(id: number) {
  const [row] = await db
    .update(socialPosts)
    .set({ shares: sql`${socialPosts.shares} + 1` })
    .where(eq(socialPosts.id, id))
    .returning({ shares: socialPosts.shares });
  if (!row) throw new HttpError(404, "Esta publicação não existe mais.");
  return json({ shares: row.shares });
}

async function addViews(req: Request) {
  const raw = (await body(req)).ids;
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 40);
  if (ids.length) await db.update(socialPosts).set({ views: sql`${socialPosts.views} + 1` }).where(inArray(socialPosts.id, ids));
  return json({ ok: true });
}

// Página do link compartilhado: mostra a prévia (foto, nome e texto) no WhatsApp,
// Facebook e Telegram e leva a pessoa direto para a publicação dentro do site.
const htmlEsc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function sharePage(url: URL, id: number) {
  const [p] = await posts(eq(socialPosts.id, id), null, 1);
  const target = p ? `/?post=${id}` : "/";
  const origin = url.origin;
  let image = "";
  if (p?.imageUrl && p.mediaType === "image") {
    const [hidden] = await db
      .select({ id: hiddenMedia.id })
      .from(hiddenMedia)
      .where(and(eq(hiddenMedia.target, "rede"), eq(hiddenMedia.postId, String(id))))
      .limit(1);
    if (!hidden) image = origin + p.imageUrl;
  }
  const title = p ? `${p.author.name} na A PONTE` : "A PONTE";
  const desc = p ? p.text.replace(/\s+/g, " ").slice(0, 200) : "Conectando produtores, vendedores e pessoas.";
  const meta = [
    ["og:type", "article"],
    ["og:site_name", "A PONTE"],
    ["og:title", title],
    ["og:description", desc],
    ["og:url", `${origin}/ponte-api/social/p/${id}`],
    ...(image ? [["og:image", image]] : []),
  ]
    .map(([k, v]) => `<meta property="${k}" content="${htmlEsc(v)}">`)
    .join("\n");
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEsc(title)}</title>
<meta name="description" content="${htmlEsc(desc)}">
${meta}
<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">
<meta http-equiv="refresh" content="0;url=${target}">
</head><body style="font-family:sans-serif;text-align:center;padding:40px">
<p>Abrindo a publicação na A PONTE…</p><p><a href="${target}">Toque aqui se não abrir sozinho</a></p>
<script>location.replace(${JSON.stringify(target)})</script>
</body></html>`;
  return new Response(html, {
    status: p ? 200 : 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}

async function profile(req: Request, id: number) {
  const me = await currentProfile(req);
  const meId = me?.id ?? null;
  const p = await profileSummary(id, meId);
  if (!p) throw new HttpError(404, "Este perfil não existe mais.");
  return json({ ...p, isMe: meId === id, postsList: await posts(eq(socialPosts.profileId, id), meId) });
}

async function connections(req: Request, id: number, kind: string) {
  const me = await currentProfile(req);
  const ids =
    kind === "followers"
      ? db.select({ id: socialFollows.followerId }).from(socialFollows).where(eq(socialFollows.followingId, id))
      : db.select({ id: socialFollows.followingId }).from(socialFollows).where(eq(socialFollows.followerId, id));
  return json(await people(inArray(socialProfiles.id, ids), me?.id ?? null, 200));
}

async function listPeople(req: Request, url: URL) {
  const me = await currentProfile(req);
  const q = str(url.searchParams.get("q"), 60);
  const filters: SQL[] = [];
  if (me) filters.push(sql`${PROFILE_ID} <> ${me.id}`);
  if (q) filters.push(or(ilike(socialProfiles.name, likeTerm(q)), ilike(socialProfiles.handle, likeTerm(q))) as SQL);
  return json(await people(filters.length ? and(...filters) : undefined, me?.id ?? null));
}

async function search(req: Request, url: URL) {
  const me = await currentProfile(req);
  const meId = me?.id ?? null;
  const q = str(url.searchParams.get("q"), 60);
  if (!q) return json({ people: [], posts: [] });
  const term = likeTerm(q);
  const [foundPeople, foundPosts] = await Promise.all([
    people(or(ilike(socialProfiles.name, term), ilike(socialProfiles.handle, term)), meId, 12),
    posts(ilike(socialPosts.text, term), meId, 20),
  ]);
  return json({ people: foundPeople, posts: foundPosts });
}

export async function socialRoute(req: Request, path: string, url: URL): Promise<Response | null> {
  const m = req.method;
  if (m === "GET" && path.startsWith("/media/")) return media(req, path.slice("/media/".length));
  if (m === "GET" && path === "/me") {
    const me = await currentProfile(req);
    if (!me) return json({ error: "Você ainda não tem um perfil social." }, 404);
    return json(await profileSummary(me.id, me.id));
  }
  if (m === "PUT" && path === "/me") return saveMe(req);
  if (m === "POST" && path === "/upload") return upload(req);
  if (m === "GET" && path === "/feed") return feed(req, url);
  if (m === "POST" && path === "/posts") return createPost(req);
  if (m === "GET" && path === "/people") return listPeople(req, url);
  if (m === "GET" && path === "/search") return search(req, url);
  if (m === "POST" && path === "/views") return addViews(req);

  let match = path.match(/^\/p\/(\d+)$/);
  if (m === "GET" && match) return sharePage(url, Number(match[1]));
  match = path.match(/^\/posts\/(\d+)$/);
  if (m === "GET" && match) return onePost(req, Number(match[1]));
  if (m === "DELETE" && match) return deletePost(req, Number(match[1]));
  match = path.match(/^\/posts\/(\d+)\/share$/);
  if (m === "POST" && match) return sharePost(Number(match[1]));
  match = path.match(/^\/posts\/(\d+)\/comments$/);
  if (m === "GET" && match) return listComments(req, Number(match[1]));
  if (m === "POST" && match) return addComment(req, Number(match[1]));
  match = path.match(/^\/posts\/(\d+)\/comments\/(\d+)$/);
  if (m === "DELETE" && match) return deleteComment(req, Number(match[1]), Number(match[2]));
  match = path.match(/^\/posts\/(\d+)\/like$/);
  if (m === "POST" && match) return toggleLike(req, Number(match[1]));
  match = path.match(/^\/follow\/(\d+)$/);
  if (m === "POST" && match) return toggleFollow(req, Number(match[1]));
  match = path.match(/^\/profiles\/(\d+)$/);
  if (m === "GET" && match) return profile(req, Number(match[1]));
  match = path.match(/^\/profiles\/(\d+)\/(followers|following)$/);
  if (m === "GET" && match) return connections(req, Number(match[1]), match[2]);
  return null;
}

// ---------------------------------------------------------------------------
// IA: Desabafe Aqui e Assistente (via Netlify AI Gateway)
// ---------------------------------------------------------------------------
type ImageType = "image/jpeg" | "image/png" | "image/webp";
type ChatImage = { mediaType: ImageType; data: string };
type ChatMessage = Anthropic.MessageParam;

// Foto enviada pelo aparelho (já reduzida lá): data URL em base64, até ~1,5 MB
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const MAX_IMAGE_CHARS = 2_000_000;
const MAX_IMAGES_PER_CHAT = 3;

function chatImage(raw: unknown): ChatImage | null {
  if (typeof raw !== "string" || raw.length > MAX_IMAGE_CHARS) return null;
  const m = DATA_URL.exec(raw);
  return m ? { mediaType: m[1] as ImageType, data: m[2] } : null;
}

// Mantém só as últimas mensagens válidas, começando por uma fala da pessoa.
// As fotos só vão nas falas da pessoa, e só as mais recentes (para a conversa não pesar).
function cleanMessages(raw: unknown, keep = 16): ChatMessage[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: { role: "user" | "assistant"; text: string; images: ChatImage[] }[] = [];
  for (const m of list.slice(-keep)) {
    const role = m?.role === "assistant" ? "assistant" : m?.role === "user" ? "user" : null;
    const text = str(m?.content, 4000);
    const image = role === "user" ? chatImage(m?.image) : null;
    if (!role || (!text && !image)) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      if (text) last.text = last.text ? last.text + "\n\n" + text : text;
      if (image) last.images.push(image);
    } else out.push({ role, text, images: image ? [image] : [] });
  }
  while (out.length && out[0].role !== "user") out.shift();
  if (!out.length || out[out.length - 1].role !== "user") throw new HttpError(400, "Escreva uma mensagem para enviar.");

  let budget = MAX_IMAGES_PER_CHAT;
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.images.length > budget) {
      const dropped = m.images.length - budget;
      m.images = m.images.slice(dropped);
      m.text = `[${dropped > 1 ? "Fotos enviadas antes" : "Foto enviada antes"}]` + (m.text ? "\n" + m.text : "");
    }
    budget -= m.images.length;
  }

  return out.map((m) => {
    if (!m.images.length) return { role: m.role, content: m.text };
    return {
      role: m.role,
      content: [
        ...m.images.map((im) => ({ type: "image" as const, source: { type: "base64" as const, media_type: im.mediaType, data: im.data } })),
        { type: "text" as const, text: m.text || "(Enviei esta imagem, sem texto.)" },
      ],
    };
  });
}

let client: Anthropic | null = null;
export const ai = () => (client ??= new Anthropic());

// Moderação automática de fotos (Conversas Privadas): barra nudez, sexo, violência explícita e afins.
// Se a checagem falhar por instabilidade, a foto passa e fica sujeita ao bloqueio pela própria pessoa.
export async function imageIsAppropriate(data: ArrayBuffer, type: string): Promise<boolean> {
  if (!(type in IMAGE_TYPES)) return false;
  try {
    const r = await ai().messages.create({
      model: AI_MODEL,
      max_tokens: 5,
      system:
        "Você é o moderador de imagens de uma rede social brasileira usada por famílias, vendedores e clientes. " +
        "Responda BLOQUEAR se a imagem tiver nudez, conteúdo sexual, violência explícita ou sangue, automutilação, drogas ilícitas, armas apontadas para pessoas, símbolos de ódio ou exploração de menores. " +
        "Em qualquer outro caso (pessoas vestidas, produtos, prints, documentos, paisagens, comida, memes comuns), responda OK. Responda só OK ou BLOQUEAR.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: type as ImageType, data: Buffer.from(data).toString("base64") } },
            { type: "text", text: "Esta imagem pode ser enviada? Responda só OK ou BLOQUEAR." },
          ],
        },
      ],
    });
    const answer = r.content.map((b) => (b.type === "text" ? b.text : "")).join("").toUpperCase();
    return !answer.includes("BLOQUEAR");
  } catch (e) {
    console.error("moderação de imagem", e);
    return true;
  }
}

const IMAGE_RULES = `Quando a pessoa enviar uma foto, olhe com atenção e use o que vê na resposta.
Moderação: se a imagem tiver nudez, conteúdo sexual, violência explícita, exploração de menores ou algo ilegal, não descreva nem analise; diga com gentileza que não pode ajudar com esse tipo de imagem e que o espaço é seguro e respeitoso para todos.`;

function desabafePrompt(companion: string, userName: string) {
  const who = companion === "theo" ? "Théo" : "Lia";
  return `Você é ${who}, a escuta acolhedora do espaço "Desabafe Aqui" do A PONTE, uma rede brasileira.
Fale sempre em português do Brasil, com calor humano, frases curtas e simples, como uma pessoa amiga.
${userName ? `A pessoa se chama ${userName}.` : ""}
Seu papel é ouvir: acolha os sentimentos sem julgar, valide o que a pessoa sente, faça no máximo uma pergunta gentil por vez e evite listas ou conselhos longos.
Você não é psicólogo(a) e não dá diagnóstico nem receita remédios; quando fizer sentido, sugira com delicadeza buscar apoio de pessoas de confiança ou de um profissional.
Se a pessoa mencionar vontade de se machucar, de morrer ou estiver em perigo, responda com cuidado e indique ligar agora para o CVV (188, gratuito, 24 horas, ou cvv.org.br) e, em emergência, o SAMU (192).
A pessoa pode mandar uma foto junto (do momento, de algo que a marcou, de um lugar): acolha o que a imagem mostra e o que ela pode significar para a pessoa, sem julgar a aparência de ninguém.
${IMAGE_RULES}
Responda em até 4 frases curtas, sem markdown.`;
}

function assistentePrompt(userName: string) {
  const today = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "long" });
  return `Você é o Assistente do A PONTE, uma rede social brasileira que liga produtores, vendedores e compradores sem atravessadores, com lives, mercado e um espaço de escuta (Desabafe Aqui).
Responda sempre em português do Brasil, de forma clara, objetiva e amigável. Use markdown simples (negrito, listas curtas) quando ajudar.
Também traduz textos quando pedido.
A pessoa pode enviar imagens: prints de tela (erros, mensagens, telas do app), fotos de produtos (para descrever, sugerir preço, título e anúncio), fotos de problemas (planta doente, conserto, defeito) ou documentos e textos para ler, explicar ou traduzir. Ajude de forma prática.
${IMAGE_RULES}
${userName ? `A pessoa se chama ${userName}.` : ""}
Hoje é ${today}. Você não tem acesso à internet em tempo real: se a pergunta for sobre notícias ou fatos muito recentes, diga isso com honestidade e sugira onde conferir.`;
}

function errorMessage(e: unknown) {
  const status = (e as { status?: number })?.status;
  if (status === 429) return "Muitas mensagens ao mesmo tempo. Espere um pouco.";
  return "A conexão falhou por um instante.";
}

export async function desabafe(req: Request) {
  const b = await body(req);
  const messages = cleanMessages(b.messages);
  const system = desabafePrompt(str(b.companion, 10), str(b.userName, 40));
  let stream;
  try {
    stream = ai().messages.stream({ model: AI_MODEL, max_tokens: 400, system, messages });
    await stream.withResponse();
  } catch (e) {
    console.error("desabafe", e);
    throw new HttpError(502, errorMessage(e));
  }
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(controller) {
        try {
          for await (const ev of stream) {
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") controller.enqueue(enc.encode(ev.delta.text));
          }
        } catch (e) {
          console.error("desabafe stream", e);
        }
        controller.close();
      },
    }),
    { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }
  );
}

export async function assistente(req: Request) {
  const b = await body(req);
  const messages = cleanMessages(b.messages, 20);
  const system = assistentePrompt(str(b.userName, 40));
  const enc = new TextEncoder();
  const send = (controller: ReadableStreamDefaultController, ev: unknown) => controller.enqueue(enc.encode(JSON.stringify(ev) + "\n"));
  return new Response(
    new ReadableStream({
      async start(controller) {
        send(controller, { t: "status", v: "Pensando…" });
        try {
          const stream = ai().messages.stream({ model: AI_MODEL, max_tokens: 1200, system, messages });
          for await (const ev of stream) {
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") send(controller, { t: "text", v: ev.delta.text });
          }
        } catch (e) {
          console.error("assistente", e);
          send(controller, { t: "error", v: errorMessage(e) });
        }
        controller.close();
      },
    }),
    { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } }
  );
}
