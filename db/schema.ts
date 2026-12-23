import { sql } from "drizzle-orm";
import { pgTable, serial, text, timestamp, integer, boolean, uniqueIndex, index, primaryKey } from "drizzle-orm/pg-core";

// Contas de acesso (cadastro → entrar → plataforma)
export const accounts = pgTable("accounts", {
  id: serial().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  // Nível real da conta: 'admin' | 'user'. O selo de vendedor vem da verificação.
  role: text().notNull().default("user"),
  isCreator: boolean("is_creator").notNull().default(false),
  // Vínculo com o perfil social da Rede (mesmo aparelho/token)
  socialProfileId: integer("social_profile_id"),
  socialHandle: text("social_handle"),
  socialToken: text("social_token"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Sessões de login (o token fica no aparelho; aqui guardamos só o hash)
export const sessions = pgTable("sessions", {
  id: serial().primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// Pedidos de verificação: 'seller' (obrigatória para vender) ou 'user' (opcional)
export const verifications = pgTable(
  "verifications",
  {
    id: serial().primaryKey(),
    accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    fullName: text("full_name").notNull(),
    phone: text().notNull().default(""),
    emailConfirmed: boolean("email_confirmed").notNull().default(false),
    paymentMethod: text("payment_method").notNull().default("pix"),
    paymentReference: text("payment_reference").notNull().default(""),
    amountCents: integer("amount_cents").notNull().default(1990),
    // kind: seller | user (R$ 19,90 • 40 dias), vip = Plano VIP (R$ 29,90 • 30 dias),
    // premio = VIP Prêmio (R$ 35,00 • 40 dias: VIP + Vendedor Verificado)
    // 'pending' | 'approved' | 'rejected'
    status: text().notNull().default("pending"),
    adminNote: text("admin_note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [index("verifications_account_idx").on(t.accountId), index("verifications_status_idx").on(t.status)]
);

// Moderação sem exclusão: a mídia fica oculta para o público e visível só para quem postou
export const hiddenMedia = pgTable(
  "hidden_media",
  {
    id: serial().primaryKey(),
    // 'feed' (Feed principal) | 'rede' (Rede social)
    target: text().notNull(),
    postId: text("post_id").notNull(),
    reason: text().notNull().default(""),
    hiddenBy: integer("hidden_by").references(() => accounts.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("hidden_media_target_post_idx").on(t.target, t.postId)]
);

// ---------------------------------------------------------------------------
// Rede social pessoal (perfil ligado ao token do aparelho: x-ponte-token)
// ---------------------------------------------------------------------------
export const socialProfiles = pgTable("social_profiles", {
  id: serial().primaryKey(),
  // Só o hash do token do aparelho fica guardado
  tokenHash: text("token_hash").notNull().unique(),
  name: text().notNull(),
  // Sempre minúsculo e com "@" na frente (ex.: @maria.silva)
  handle: text().notNull().unique(),
  bio: text().notNull().default(""),
  avatarUrl: text("avatar_url").notNull().default(""),
  // 'admin' | 'verified' | 'user' (conferido no servidor)
  role: text().notNull().default("user"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const socialPosts = pgTable(
  "social_posts",
  {
    id: serial().primaryKey(),
    profileId: integer("profile_id").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
    text: text().notNull(),
    imageUrl: text("image_url"),
    // "image" ou "video" (a mídia fica no Blobs store rede-media)
    mediaType: text("media_type").notNull().default("image"),
    // Alcance orgânico: visualizações e compartilhamentos entram no ranking "Em alta"
    views: integer().notNull().default(0),
    shares: integer().notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("social_posts_profile_idx").on(t.profileId), index("social_posts_created_idx").on(t.createdAt)]
);

export const socialComments = pgTable(
  "social_comments",
  {
    id: serial().primaryKey(),
    postId: integer("post_id").notNull().references(() => socialPosts.id, { onDelete: "cascade" }),
    profileId: integer("profile_id").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
    text: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("social_comments_post_idx").on(t.postId, t.createdAt)]
);

export const socialLikes = pgTable(
  "social_likes",
  {
    postId: integer("post_id").notNull().references(() => socialPosts.id, { onDelete: "cascade" }),
    profileId: integer("profile_id").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.postId, t.profileId] })]
);

export const socialFollows = pgTable(
  "social_follows",
  {
    followerId: integer("follower_id").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
    followingId: integer("following_id").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.followerId, t.followingId] }), index("social_follows_following_idx").on(t.followingId)]
);

// ---------------------------------------------------------------------------
// Conversas Privadas (mensagens diretas entre perfis da Rede)
// Cada par de perfis tem uma única conversa: profile_a é sempre o menor id.
// ---------------------------------------------------------------------------
export const dmConversations = pgTable(
  "dm_conversations",
  {
    id: serial().primaryKey(),
    profileA: integer("profile_a").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
    profileB: integer("profile_b").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
    // Até quando cada lado já leu (mensagens não lidas e o "Visto")
    aReadAt: timestamp("a_read_at", { withTimezone: true }),
    bReadAt: timestamp("b_read_at", { withTimezone: true }),
    // Perfil que bloqueou a conversa (ninguém envia enquanto estiver bloqueada)
    blockedBy: integer("blocked_by"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dm_conversations_pair_idx").on(t.profileA, t.profileB),
    index("dm_conversations_b_idx").on(t.profileB),
  ]
);

export const dmMessages = pgTable(
  "dm_messages",
  {
    id: serial().primaryKey(),
    conversationId: integer("conversation_id").notNull().references(() => dmConversations.id, { onDelete: "cascade" }),
    senderId: integer("sender_id").notNull().references(() => socialProfiles.id, { onDelete: "cascade" }),
    text: text().notNull().default(""),
    // Foto opcional (Blobs store rede-media, chave com UUID)
    imageUrl: text("image_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dm_messages_conversation_idx").on(t.conversationId, t.id), index("dm_messages_sender_idx").on(t.senderId, t.createdAt)]
);

// ---------------------------------------------------------------------------
// Agenda do criador (clientes marcam horários; o criador assina o feed .ics)
// ---------------------------------------------------------------------------
export const agendaSettings = pgTable("agenda_settings", {
  // Linha única (id = 1)
  id: integer().primaryKey(),
  // Dias de atendimento: 0 = domingo ... 6 = sábado
  workDays: text("work_days").notNull().default("1,2,3,4,5"),
  startTime: text("start_time").notNull().default("09:00"),
  endTime: text("end_time").notNull().default("18:00"),
  slotMinutes: integer("slot_minutes").notNull().default(60),
  daysAhead: integer("days_ahead").notNull().default(30),
  // Token secreto do link de sincronização com o calendário (Google, iPhone, Outlook)
  feedToken: text("feed_token"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const appointments = pgTable(
  "appointments",
  {
    id: serial().primaryKey(),
    // Nulo nos horários bloqueados pelo criador
    accountId: integer("account_id").references(() => accounts.id, { onDelete: "set null" }),
    clientName: text("client_name").notNull().default(""),
    clientEmail: text("client_email").notNull().default(""),
    clientPhone: text("client_phone").notNull().default(""),
    topic: text().notNull().default(""),
    note: text().notNull().default(""),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    // 'booked' | 'cancelled' | 'blocked'
    status: text().notNull().default("booked"),
    // 'client' | 'admin'
    cancelledBy: text("cancelled_by"),
    cancelReason: text("cancel_reason").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Um horário só pode ter um agendamento ativo (evita marcação dupla)
    uniqueIndex("appointments_active_slot_idx").on(t.startsAt).where(sql`status <> 'cancelled'`),
    index("appointments_account_idx").on(t.accountId),
    index("appointments_starts_idx").on(t.startsAt),
  ]
);

// Avisos dentro da plataforma (agendamentos, cancelamentos, Plano VIP)
export const notifications = pgTable(
  "notifications",
  {
    id: serial().primaryKey(),
    accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    kind: text().notNull().default("info"),
    title: text().notNull(),
    body: text().notNull().default(""),
    link: text().notNull().default(""),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_account_idx").on(t.accountId)]
);

// Atendimento dentro do app: chamados por conta e mensagens da equipe de suporte.
export const supportTickets = pgTable(
  "support_tickets",
  {
    id: serial().primaryKey(),
    accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    subject: text().notNull(),
    status: text().notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_tickets_account_updated_idx").on(t.accountId, t.updatedAt), index("support_tickets_status_updated_idx").on(t.status, t.updatedAt)]
);

export const supportMessages = pgTable(
  "support_messages",
  {
    id: serial().primaryKey(),
    ticketId: integer("ticket_id").notNull().references(() => supportTickets.id, { onDelete: "cascade" }),
    authorId: integer("author_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    authorRole: text("author_role").notNull().default("user"),
    message: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_messages_ticket_idx").on(t.ticketId, t.id)]
);

// ---------------------------------------------------------------------------
// Meus Arquivos (conteúdo no Netlify Blobs, store "ponte-arquivos")
// ---------------------------------------------------------------------------
export const storedFiles = pgTable(
  "stored_files",
  {
    id: serial().primaryKey(),
    accountId: integer("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
    // 'perfil' | 'verificacao' | 'produtos' | 'lives' | 'outros'
    category: text().notNull(),
    name: text().notNull(),
    mimeType: text("mime_type").notNull().default("application/octet-stream"),
    size: integer().notNull().default(0),
    blobKey: text("blob_key").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Lixeira (backup do Plano VIP): restaurável por 30 dias
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("stored_files_account_idx").on(t.accountId, t.category)]
);

// Links de compartilhamento (temporários ou permanentes, revogáveis)
export const fileShares = pgTable(
  "file_shares",
  {
    id: serial().primaryKey(),
    fileId: integer("file_id").notNull().references(() => storedFiles.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("file_shares_file_idx").on(t.fileId)]
);
