/* ==========================================================================
   A PONTE — Conversas Privadas
   Mensagens diretas entre perfis da Rede: amigos conversam entre si e
   vendedores atendem seus clientes. Usa /ponte-api/social/dm/* e as
   ferramentas do rede.js (window.PonteRede). Carregado depois de jarvis.js;
   expõe window.PonteConversas.
   ========================================================================== */
(function () {
  'use strict';

  const R = window.PonteRede;
  if (!R || !R.api) return;

  const $ = id => document.getElementById(id);
  const esc = R.esc;
  const POLL_THREAD_MS = 3500;
  const POLL_UNREAD_MS = 30000;

  const dm = {
    open: false,
    screen: 'list',     // 'list' | 'thread'
    list: [],
    conv: null,         // conversa aberta (id, other, blocked, otherReadAt)
    messages: [],
    lastId: 0,
    pendingImage: null, // { blob, preview }
    sending: false,
    unread: 0,
    threadTimer: null,
    searchTimer: null
  };

  // ------------------------------------------------------------------------
  // Símbolo das Conversas Privadas: um balão de conversa com A PONTE dentro
  // (o arco dourado liga as duas pessoas) e um cadeado de privacidade.
  // ------------------------------------------------------------------------
  let iconSeq = 0;
  function iconHtml(size = 44) {
    const g = 'dmg' + (++iconSeq);
    return `
      <span class="relative inline-flex shrink-0" style="width:${size}px;height:${size}px" aria-hidden="true">
        <svg viewBox="0 0 48 48" width="${size}" height="${size}" class="drop-shadow-sm">
          <defs>
            <linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#40916C"/><stop offset="1" stop-color="#1B4332"/>
            </linearGradient>
          </defs>
          <path d="M9 6h30a7 7 0 0 1 7 7v17a7 7 0 0 1-7 7H23l-9.5 7.5V37H9a7 7 0 0 1-7-7V13a7 7 0 0 1 7-7z" fill="url(#${g})"/>
          <path d="M9 28 Q24 9 39 28" fill="none" stroke="#E9C46A" stroke-width="3" stroke-linecap="round"/>
          <path d="M7.5 28.5h33" stroke="#D4AF37" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M16.5 20.2v8M24 16.6v11.9M31.5 20.2v8" stroke="#E9C46A" stroke-width="1.6" stroke-linecap="round" opacity=".9"/>
          <circle cx="9" cy="22" r="2.6" fill="#FFF7E0"/><circle cx="39" cy="22" r="2.6" fill="#FFF7E0"/>
        </svg>
        <span class="absolute -bottom-0.5 -right-0.5 rounded-full bg-gold-400 text-forest-900 border-2 border-white dark:border-[#111F19] flex items-center justify-center" style="width:${Math.round(size * 0.42)}px;height:${Math.round(size * 0.42)}px">
          <svg viewBox="0 0 24 24" width="${Math.round(size * 0.24)}" height="${Math.round(size * 0.24)}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
        </span>
      </span>`;
  }

  // ------------------------------------------------------------------------
  // Estrutura da tela (criada uma vez)
  // ------------------------------------------------------------------------
  function mount() {
    if ($('dm-overlay')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div id="dm-overlay" class="hidden fixed inset-0 z-[56] bg-black/60 flex items-stretch sm:items-center justify-center sm:p-4">
        <div class="w-full sm:max-w-lg h-full sm:h-[86vh] bg-[#F7F5EE] dark:bg-[#0B1410] sm:rounded-3xl overflow-hidden flex flex-col shadow-2xl">

          <!-- Lista de conversas -->
          <div id="dm-screen-list" class="flex-1 min-h-0 flex flex-col">
            <div class="px-4 pt-4 pb-3 bg-gradient-to-br from-forest-800 to-forest-700 text-white">
              <div class="flex items-center gap-3">
                ${iconHtml(44)}
                <div class="flex-1 min-w-0">
                  <h2 class="font-extrabold text-base text-gold-300 leading-tight">Conversas Privadas</h2>
                  <p class="text-[11px] text-emerald-100/80">Amigos, clientes e vendedores, de pessoa para pessoa.</p>
                </div>
                <button onclick="PonteConversas.close()" title="Fechar" class="p-2 rounded-xl bg-white/10 text-white"><i data-lucide="x" class="w-5 h-5"></i></button>
              </div>
              <form onsubmit="event.preventDefault()" class="mt-3 relative">
                <i data-lucide="search" class="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-emerald-100/60"></i>
                <input id="dm-search" oninput="PonteConversas.search(this.value)" maxlength="60" autocomplete="off" placeholder="Buscar pessoa ou vendedor para conversar..."
                  class="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white/10 border border-white/15 text-sm text-white placeholder:text-emerald-100/50 focus:outline-none focus:border-gold-400/60">
              </form>
            </div>
            <div id="dm-search-results" class="hidden px-3 pt-3 space-y-1.5"></div>
            <div id="dm-list" class="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5"></div>
            <p class="px-4 py-2.5 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-emerald-950 flex items-start gap-1.5">
              <span>💚</span><span>Só você e a outra pessoa leem a conversa. Fotos passam por uma checagem automática, e você pode bloquear quem incomodar. Respeito sempre.</span>
            </p>
          </div>

          <!-- Conversa aberta -->
          <div id="dm-screen-thread" class="hidden flex-1 min-h-0 flex flex-col">
            <div id="dm-thread-head" class="px-3 py-2.5 bg-gradient-to-br from-forest-800 to-forest-700 text-white flex items-center gap-2"></div>
            <div id="dm-thread-messages" class="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-1.5"></div>
            <div id="dm-blocked-note" class="hidden px-4 py-3 text-center text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-[#111F19] border-t border-slate-200 dark:border-emerald-950"></div>
            <div id="dm-composer" class="border-t border-slate-200 dark:border-emerald-950 bg-white dark:bg-[#111F19]">
              <div id="dm-attach-preview" class="hidden px-3 pt-2.5"></div>
              <form onsubmit="PonteConversas.send(event)" class="p-2.5 flex items-end gap-1.5">
                <button type="button" onclick="PonteConversas.pick('camera')" title="Tirar foto agora" class="shrink-0 w-10 h-10 rounded-full bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400 flex items-center justify-center"><i data-lucide="camera" class="w-[18px] h-[18px]"></i></button>
                <button type="button" onclick="PonteConversas.pick('gallery')" title="Escolher da galeria" class="shrink-0 w-10 h-10 rounded-full bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400 flex items-center justify-center"><i data-lucide="image" class="w-[18px] h-[18px]"></i></button>
                <textarea id="dm-input" rows="1" maxlength="2000" placeholder="Escreva sua mensagem..."
                  onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();this.form.requestSubmit();}"
                  oninput="this.style.height='auto';this.style.height=Math.min(this.scrollHeight,128)+'px'"
                  class="flex-1 min-w-0 max-h-32 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 text-sm focus:outline-none focus:border-forest-600 dark:focus:border-gold-400/60 resize-none"></textarea>
                <button id="dm-send" type="submit" title="Enviar" class="shrink-0 w-10 h-10 rounded-full bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 flex items-center justify-center disabled:opacity-50"><i data-lucide="send-horizontal" class="w-4 h-4"></i></button>
              </form>
              <input id="dm-file-camera" type="file" accept="image/*" capture="environment" class="hidden" onchange="PonteConversas.picked(event)">
              <input id="dm-file-gallery" type="file" accept="image/*" class="hidden" onchange="PonteConversas.picked(event)">
            </div>
          </div>
        </div>
      </div>
      <div id="dm-lightbox" class="hidden fixed inset-0 z-[75] bg-black/90 flex items-center justify-center p-3" onclick="this.classList.add('hidden')">
        <img id="dm-lightbox-img" alt="Foto da conversa" class="max-w-full max-h-full rounded-xl object-contain">
      </div>`);
    R.icons();
  }

  // ------------------------------------------------------------------------
  // Abrir / fechar
  // ------------------------------------------------------------------------
  async function open(otherId) {
    if (window.appState && appState.features && appState.features.socialNetwork === false) {
      return showToast('A Rede está temporariamente desligada no Painel de Controle.', 'error');
    }
    mount();
    try { await R.ensureProfile(); } catch (e) { return showToast(e.message, 'error'); }
    $('dm-overlay').classList.remove('hidden');
    document.documentElement.classList.add('overflow-hidden');
    dm.open = true;
    if (otherId) return openWith(otherId);
    showList();
  }

  function close() {
    stopThreadPolling();
    dm.open = false;
    dm.conv = null;
    const o = $('dm-overlay');
    if (o) o.classList.add('hidden');
    document.documentElement.classList.remove('overflow-hidden');
    refreshUnread();
  }

  // ------------------------------------------------------------------------
  // Lista
  // ------------------------------------------------------------------------
  function showList() {
    stopThreadPolling();
    dm.screen = 'list';
    dm.conv = null;
    $('dm-screen-thread').classList.add('hidden');
    $('dm-screen-list').classList.remove('hidden');
    loadList();
  }

  function preview(c) {
    const who = c.last.mine ? 'Você: ' : '';
    if (c.last.hasImage && !c.last.text) return who + '📷 Foto';
    return who + (c.last.hasImage ? '📷 ' : '') + c.last.text;
  }

  function sellerTag(p) {
    return p.role === 'verified' || p.role === 'admin'
      ? '<span class="px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 text-[9px] font-bold shrink-0">Vendedor</span>'
      : '';
  }

  function convRow(c) {
    const unread = c.unread > 0;
    return `
      <button onclick="PonteConversas.openConversation(${c.id})" class="w-full text-left flex items-center gap-3 p-2.5 rounded-2xl ${unread ? 'bg-white dark:bg-[#111F19] border border-gold-300 dark:border-gold-400/40' : 'hover:bg-white dark:hover:bg-[#111F19] border border-transparent'}">
        <img src="${R.avatarOf(c.other.avatarUrl)}" alt="" class="w-12 h-12 rounded-full object-cover border-2 ${unread ? 'border-gold-400' : 'border-slate-200 dark:border-emerald-900'} shrink-0">
        <span class="flex-1 min-w-0">
          <span class="flex items-center gap-1.5 min-w-0">
            <span class="font-bold text-sm truncate">${esc(c.other.name)}</span>${R.seal(c.other.id, c.other.handle)}${sellerTag(c.other)}
            <span class="ml-auto text-[10px] ${unread ? 'text-gold-600 dark:text-gold-300 font-bold' : 'text-slate-400'} shrink-0">${R.timeAgo(c.lastAt)}</span>
          </span>
          <span class="flex items-center gap-2">
            <span class="flex-1 min-w-0 text-xs truncate ${unread ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}">${c.blocked ? '🚫 Conversa bloqueada' : esc(preview(c))}</span>
            ${unread ? `<span class="min-w-5 h-5 px-1.5 rounded-full bg-gold-400 text-forest-900 text-[10px] font-extrabold flex items-center justify-center shrink-0">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}
          </span>
        </span>
      </button>`;
  }

  async function loadList() {
    const box = $('dm-list');
    if (!dm.list.length) box.innerHTML = '<p class="text-center text-xs text-slate-400 py-8">Carregando conversas...</p>';
    try {
      dm.list = await R.api('/social/dm');
      box.innerHTML = dm.list.length ? dm.list.map(convRow).join('') : `
        <div class="text-center px-6 py-10 space-y-3">
          <div class="flex justify-center">${iconHtml(64)}</div>
          <p class="font-bold text-sm text-forest-700 dark:text-gold-400">Nenhuma conversa ainda</p>
          <p class="text-xs text-slate-500">Busque um amigo ou vendedor aqui em cima, ou toque em <strong>Mensagem</strong> no perfil de alguém na Rede.</p>
        </div>`;
      setUnread(dm.list.reduce((n, c) => n + (c.unread || 0), 0));
    } catch (e) {
      box.innerHTML = `<p class="text-center text-xs text-slate-400 py-8">${esc(e.message)}</p>`;
    }
    R.icons();
  }

  function search(q) {
    clearTimeout(dm.searchTimer);
    const box = $('dm-search-results');
    q = String(q || '').trim();
    if (q.length < 2) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    dm.searchTimer = setTimeout(async () => {
      try {
        const people = await R.api('/social/people?q=' + encodeURIComponent(q));
        box.classList.remove('hidden');
        box.innerHTML = `<p class="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Começar conversa</p>` + (people.length ? people.slice(0, 8).map(p => `
          <button onclick="PonteConversas.openWith(${p.id})" class="w-full text-left flex items-center gap-2.5 p-2 rounded-xl bg-white dark:bg-[#111F19] border border-slate-200 dark:border-emerald-950">
            <img src="${R.avatarOf(p.avatarUrl)}" alt="" class="w-9 h-9 rounded-full object-cover shrink-0">
            <span class="flex-1 min-w-0"><span class="flex items-center gap-1.5"><span class="font-bold text-xs truncate">${esc(p.name)}</span>${R.seal(p.id, p.handle)}${sellerTag(p)}</span><span class="block text-[10px] text-slate-400 truncate">${esc(p.handle)}</span></span>
            <i data-lucide="message-circle-plus" class="w-4 h-4 text-forest-700 dark:text-gold-400 shrink-0"></i>
          </button>`).join('') : '<p class="px-1 pb-2 text-xs text-slate-400">Ninguém encontrado com esse nome.</p>');
        R.icons();
      } catch (e) { /* busca silenciosa */ }
    }, 300);
  }

  // ------------------------------------------------------------------------
  // Conversa
  // ------------------------------------------------------------------------
  async function openWith(otherId) {
    if (!dm.open) return open(otherId);
    try {
      const conv = await R.api('/social/dm/with/' + otherId, { method: 'POST' });
      showThread(conv);
    } catch (e) { showToast(e.message, 'error'); }
  }

  function openConversation(id) {
    const c = dm.list.find(x => x.id === id);
    showThread(c ? { id, other: c.other, blocked: c.blocked, otherReadAt: null } : { id, other: null });
  }

  function showThread(conv) {
    $('dm-search').value = '';
    search('');
    dm.screen = 'thread';
    dm.conv = conv;
    dm.messages = [];
    dm.lastId = 0;
    clearImage();
    $('dm-input').value = '';
    $('dm-screen-list').classList.add('hidden');
    $('dm-screen-thread').classList.remove('hidden');
    renderHead();
    $('dm-thread-messages').innerHTML = '<p class="text-center text-xs text-slate-400 py-8">Carregando...</p>';
    fetchMessages(true);
    startThreadPolling();
  }

  function renderHead() {
    const c = dm.conv;
    const p = c.other || { name: 'Conversa', handle: '', avatarUrl: '' };
    $('dm-thread-head').innerHTML = `
      <button onclick="PonteConversas.back()" title="Voltar" class="p-2 rounded-xl bg-white/10 shrink-0"><i data-lucide="arrow-left" class="w-5 h-5"></i></button>
      <button onclick="PonteConversas.viewProfile()" class="flex-1 min-w-0 flex items-center gap-2.5 text-left">
        <img src="${R.avatarOf(p.avatarUrl)}" alt="" class="w-10 h-10 rounded-full object-cover border-2 border-gold-400 shrink-0">
        <span class="min-w-0">
          <span class="flex items-center gap-1.5"><span class="font-bold text-sm truncate">${esc(p.name)}</span>${p.id ? R.seal(p.id, p.handle) : ''}</span>
          <span class="block text-[10px] text-emerald-100/80 truncate">${esc(p.handle)}${p.role === 'verified' || p.role === 'admin' ? ' • Produtor / Vendedor' : ''} • 🔒 Privada</span>
        </span>
      </button>
      <button onclick="PonteConversas.toggleBlock()" title="${c.blocked === 'me' ? 'Desbloquear' : 'Bloquear esta pessoa'}" class="p-2 rounded-xl bg-white/10 shrink-0 ${c.blocked === 'me' ? 'text-rose-300' : ''}"><i data-lucide="${c.blocked === 'me' ? 'shield-off' : 'shield-ban'}" class="w-5 h-5"></i></button>`;
    const note = $('dm-blocked-note');
    const blocked = !!c.blocked;
    note.classList.toggle('hidden', !blocked);
    $('dm-composer').classList.toggle('hidden', blocked);
    if (blocked) {
      note.innerHTML = c.blocked === 'me'
        ? `Você bloqueou esta conversa. <button onclick="PonteConversas.toggleBlock()" class="font-bold text-forest-700 dark:text-gold-400 underline">Desbloquear</button>`
        : 'Esta pessoa não está recebendo mensagens suas no momento.';
    }
    R.icons();
  }

  const hhmm = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function dayLabel(iso) {
    const d = new Date(iso);
    const today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Hoje';
    if (d.toDateString() === y.toDateString()) return 'Ontem';
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
  }

  function bubble(m, isLastMine) {
    const mine = m.mine;
    const img = m.imageUrl
      ? `<img src="${esc(m.imageUrl)}" alt="Foto" loading="lazy" onclick="event.stopPropagation();PonteConversas.zoom(this.src)" class="block w-full max-w-[240px] max-h-72 object-cover rounded-xl ${m.text ? 'mb-1.5' : ''} cursor-zoom-in bg-black/10">`
      : (m.localPreview ? `<img src="${esc(m.localPreview)}" alt="" class="block w-full max-w-[240px] max-h-72 object-cover rounded-xl ${m.text ? 'mb-1.5' : ''} opacity-70">` : '');
    const seen = isLastMine && dm.conv && dm.conv.otherReadAt && new Date(dm.conv.otherReadAt) >= new Date(m.createdAt);
    const status = m.sending ? 'Enviando…' : isLastMine ? (seen ? '✓✓ Visto' : '✓ Enviado') : '';
    return `
      <div class="flex ${mine ? 'justify-end' : 'justify-start'}" data-dm-msg="${m.id || ''}">
        <div class="max-w-[82%] min-w-0">
          <div ${mine && m.id ? `onclick="PonteConversas.select(${m.id})"` : ''} class="px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-line ${mine
            ? 'rounded-2xl rounded-br-md bg-forest-700 text-white dark:bg-gold-400 dark:text-forest-900 cursor-pointer'
            : 'rounded-2xl rounded-bl-md bg-white dark:bg-[#111F19] border border-slate-200 dark:border-emerald-950'}">
            ${img}${m.text ? esc(m.text) : ''}
            <span class="block text-[9px] mt-0.5 text-right ${mine ? 'text-white/70 dark:text-forest-900/70' : 'text-slate-400'}">${m.createdAt ? hhmm(m.createdAt) : ''}</span>
          </div>
          ${status ? `<p class="text-[9px] text-right mt-0.5 ${seen ? 'text-forest-700 dark:text-gold-400 font-bold' : 'text-slate-400'}">${status}</p>` : ''}
          ${mine && m.id ? `<div data-dm-actions="${m.id}" class="hidden text-right mt-0.5"><button onclick="PonteConversas.remove(${m.id})" class="text-[10px] font-bold text-rose-600 px-2 py-0.5 rounded-lg border border-rose-200 dark:border-rose-900">Apagar mensagem</button></div>` : ''}
        </div>
      </div>`;
  }

  function renderMessages(stickToBottom) {
    const box = $('dm-thread-messages');
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    if (!dm.messages.length) {
      const name = dm.conv.other ? dm.conv.other.name.split(' ')[0] : '';
      box.innerHTML = `
        <div class="text-center px-6 py-10 space-y-2">
          <div class="flex justify-center">${iconHtml(56)}</div>
          <p class="font-bold text-sm text-forest-700 dark:text-gold-400">Diga oi${name ? ' para ' + esc(name) : ''}! 👋</p>
          <p class="text-xs text-slate-500">Envie texto ou foto: pergunte de um produto, combine uma entrega ou só converse. Só vocês dois veem.</p>
        </div>`;
      return R.icons();
    }
    let lastMineIdx = -1;
    dm.messages.forEach((m, i) => { if (m.mine) lastMineIdx = i; });
    let html = '';
    let lastDay = '';
    dm.messages.forEach((m, i) => {
      const day = dayLabel(m.createdAt || new Date().toISOString());
      if (day !== lastDay) {
        html += `<div class="flex justify-center py-1.5"><span class="px-2.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-emerald-950 text-[10px] font-bold text-slate-600 dark:text-slate-300">${day}</span></div>`;
        lastDay = day;
      }
      html += bubble(m, i === lastMineIdx);
    });
    box.innerHTML = html;
    if (stickToBottom || nearBottom) box.scrollTop = box.scrollHeight;
    R.icons();
  }

  let fetching = false;
  async function fetchMessages(first) {
    if (!dm.conv || fetching) return;
    fetching = true;
    const convId = dm.conv.id;
    try {
      const data = await R.api(`/social/dm/${convId}/messages${dm.lastId ? '?after=' + dm.lastId : ''}`);
      if (!dm.conv || dm.conv.id !== convId) return;
      const changedHead = !dm.conv.other || dm.conv.blocked !== data.blocked;
      const seenChanged = dm.conv.otherReadAt !== data.otherReadAt;
      dm.conv = { ...dm.conv, other: data.other || dm.conv.other, blocked: data.blocked, otherReadAt: data.otherReadAt };
      if (changedHead) renderHead();
      const known = new Set(dm.messages.map(m => m.id));
      const fresh = data.messages.filter(m => !known.has(m.id));
      if (fresh.length) {
        dm.messages = dm.messages.filter(m => m.id).concat(fresh).sort((a, b) => a.id - b.id).concat(dm.messages.filter(m => !m.id));
        dm.lastId = Math.max(dm.lastId, ...fresh.map(m => m.id));
      }
      if (first || fresh.length || seenChanged) renderMessages(first);
    } catch (e) {
      if (first) $('dm-thread-messages').innerHTML = `<p class="text-center text-xs text-slate-400 py-8">${esc(e.message)}</p>`;
      if (e.status === 404) { stopThreadPolling(); }
    } finally {
      fetching = false;
    }
  }

  function startThreadPolling() {
    stopThreadPolling();
    dm.threadTimer = setInterval(() => { if (!document.hidden) fetchMessages(false); }, POLL_THREAD_MS);
  }
  function stopThreadPolling() { clearInterval(dm.threadTimer); dm.threadTimer = null; }

  // ------------------------------------------------------------------------
  // Foto: câmera na hora ou galeria
  // ------------------------------------------------------------------------
  function pick(mode) {
    const input = $(mode === 'camera' ? 'dm-file-camera' : 'dm-file-gallery');
    input.value = '';
    input.click();
  }

  async function picked(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) return showToast('Escolha uma foto (imagem).', 'error');
    try {
      const blob = await R.resizeImage(file, 1280, 0.82);
      if (dm.pendingImage) URL.revokeObjectURL(dm.pendingImage.preview);
      dm.pendingImage = { blob, preview: URL.createObjectURL(blob) };
      const box = $('dm-attach-preview');
      box.classList.remove('hidden');
      box.innerHTML = `
        <div class="relative inline-block">
          <img src="${dm.pendingImage.preview}" alt="Foto escolhida" class="h-20 rounded-xl object-cover border border-slate-200 dark:border-emerald-900">
          <button type="button" onclick="PonteConversas.clearImage()" title="Tirar a foto" class="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
        </div>
        <span class="ml-2 text-[10px] text-slate-500 align-top">Escreva algo junto, se quiser.</span>`;
      R.icons();
      $('dm-input').focus();
    } catch (e) { showToast(e.message, 'error'); }
  }

  function clearImage() {
    if (dm.pendingImage) URL.revokeObjectURL(dm.pendingImage.preview);
    dm.pendingImage = null;
    const box = $('dm-attach-preview');
    if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
  }

  // ------------------------------------------------------------------------
  // Enviar, apagar e bloquear
  // ------------------------------------------------------------------------
  async function send(event) {
    if (event) event.preventDefault();
    if (!dm.conv || dm.sending) return;
    const input = $('dm-input');
    const text = input.value.trim();
    const image = dm.pendingImage;
    if (!text && !image) return;
    dm.sending = true;
    $('dm-send').disabled = true;
    const temp = { id: 0, mine: true, text, sending: true, createdAt: new Date().toISOString(), localPreview: image ? image.preview : '' };
    dm.messages.push(temp);
    input.value = '';
    input.style.height = '';
    dm.pendingImage = null;
    $('dm-attach-preview').classList.add('hidden');
    renderMessages(true);
    try {
      let imageUrl = '';
      if (image) {
        const up = await R.api('/social/upload', { method: 'POST', raw: image.blob, contentType: 'image/jpeg' });
        imageUrl = up.url;
      }
      const msg = await R.api(`/social/dm/${dm.conv.id}/messages`, { method: 'POST', body: { text, imageUrl } });
      dm.messages = dm.messages.filter(m => m !== temp);
      if (!dm.messages.some(m => m.id === msg.id)) dm.messages.push(msg);
      dm.messages.sort((a, b) => (a.id || 1e15) - (b.id || 1e15));
      dm.lastId = Math.max(dm.lastId, msg.id);
      if (image) URL.revokeObjectURL(image.preview);
    } catch (e) {
      dm.messages = dm.messages.filter(m => m !== temp);
      // Devolve o que a pessoa escreveu para tentar de novo
      input.value = text;
      if (image && e.status !== 422) { dm.pendingImage = image; restorePreview(); }
      else if (image) URL.revokeObjectURL(image.preview);
      showToast(e.message, 'error');
      if (e.status === 403) fetchMessages(false);
    } finally {
      dm.sending = false;
      $('dm-send').disabled = false;
      renderMessages(true);
    }
  }

  function restorePreview() {
    if (!dm.pendingImage) return;
    const box = $('dm-attach-preview');
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="relative inline-block">
        <img src="${dm.pendingImage.preview}" alt="Foto escolhida" class="h-20 rounded-xl object-cover border border-slate-200 dark:border-emerald-900">
        <button type="button" onclick="PonteConversas.clearImage()" title="Tirar a foto" class="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
      </div>`;
    R.icons();
  }

  function select(id) {
    document.querySelectorAll('[data-dm-actions]').forEach(el => {
      if (el.dataset.dmActions === String(id)) el.classList.toggle('hidden');
      else el.classList.add('hidden');
    });
  }

  async function remove(id) {
    const ok = window.PonteJarvis ? !!(await PonteJarvis.confirmDelete({ what: 'esta mensagem' })) : confirm('Apagar esta mensagem para os dois?');
    if (!ok || !dm.conv) return;
    try {
      await R.api(`/social/dm/${dm.conv.id}/messages/${id}`, { method: 'DELETE' });
      dm.messages = dm.messages.filter(m => m.id !== id);
      renderMessages(false);
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function toggleBlock() {
    const c = dm.conv;
    if (!c) return;
    if (c.blocked === 'them') return showToast('Esta pessoa bloqueou a conversa.', 'info');
    const name = c.other ? c.other.name.split(' ')[0] : 'esta pessoa';
    if (c.blocked !== 'me') {
      const text = `bloquear ${name}? Nenhum dos dois poderá enviar mensagens nesta conversa até você desbloquear.`;
      const ok = window.PonteJarvis
        ? await PonteJarvis.confirmSensitive({ title: 'Bloquear conversa', text: 'você vai ' + text, confirmLabel: 'Sim, bloquear', cancelLabel: 'Cancelar' })
        : confirm('Deseja ' + text);
      if (!ok) return;
    }
    try {
      const r = await R.api(`/social/dm/${c.id}/block`, { method: 'POST' });
      dm.conv = { ...dm.conv, blocked: r.blocked };
      renderHead();
      showToast(r.blocked ? `${name} foi bloqueado(a) nesta conversa.` : 'Conversa desbloqueada.', 'info');
    } catch (e) { showToast(e.message, 'error'); }
  }

  function viewProfile() {
    const p = dm.conv && dm.conv.other;
    if (!p) return;
    close();
    openSocialProfile(p.id);
  }

  function zoom(src) {
    $('dm-lightbox-img').src = src;
    $('dm-lightbox').classList.remove('hidden');
  }

  // ------------------------------------------------------------------------
  // Mensagens não lidas (selo nos atalhos e na barra de baixo)
  // ------------------------------------------------------------------------
  function setUnread(n) {
    const before = dm.unread;
    dm.unread = n;
    document.querySelectorAll('[data-dm-badge]').forEach(el => {
      el.textContent = n > 99 ? '99+' : String(n);
      el.classList.toggle('hidden', !n);
    });
    let navBadge = $('dm-nav-badge');
    const navBtn = document.querySelector('.nav-btn[data-tab="rede"]');
    if (!navBadge && navBtn) {
      navBtn.classList.add('relative');
      navBtn.insertAdjacentHTML('beforeend', '<span id="dm-nav-badge" class="hidden absolute top-0.5 right-1/2 translate-x-4 min-w-4 h-4 px-1 rounded-full bg-gold-400 text-forest-900 text-[9px] font-extrabold flex items-center justify-center">0</span>');
      navBadge = $('dm-nav-badge');
    }
    if (navBadge) { navBadge.textContent = n > 99 ? '99+' : String(n); navBadge.classList.toggle('hidden', !n); }
    const sub = $('dm-profile-shortcut-sub');
    if (sub) sub.textContent = n ? `${n} mensage${n > 1 ? 'ns novas' : 'm nova'} esperando por você` : 'Fale com amigos, clientes e vendedores.';
    if (n > before && before >= 0 && dm.initialized && !(dm.open && dm.screen === 'thread')) {
      showToast(`💬 Você tem ${n} mensage${n > 1 ? 'ns' : 'm'} nova${n > 1 ? 's' : ''} nas Conversas Privadas.`, 'info');
    }
    dm.initialized = true;
  }

  async function refreshUnread() {
    if (document.hidden || !R.me()) return;
    try {
      const { unread } = await R.api('/social/dm/unread');
      setUnread(unread);
      if (dm.open && dm.screen === 'list') loadList();
    } catch (e) { /* tenta na próxima */ }
  }

  // Atalho na aba Perfil principal (logo abaixo do "Meu Perfil Social")
  function mountProfileShortcut() {
    const profile = $('tab-profile');
    if (!profile || $('dm-profile-shortcut')) return;
    const anchor = profile.querySelector('button[onclick="openRede(\'perfil\')"]');
    const html = `
      <button id="dm-profile-shortcut" onclick="PonteConversas.open()" class="w-full text-left bg-white dark:bg-[#111F19] clean-card border-gold-300 dark:border-gold-400/40 rounded-2xl p-3 flex items-center gap-3">
        ${iconHtml(40)}
        <span class="flex-1 min-w-0">
          <span class="block font-bold text-xs text-forest-700 dark:text-gold-400">Conversas Privadas <span class="ml-1 px-1.5 py-0.5 rounded-full bg-gold-100 dark:bg-gold-400/15 text-gold-700 dark:text-gold-300 text-[9px] font-extrabold align-middle">NOVO ✨</span></span>
          <span id="dm-profile-shortcut-sub" class="block text-[11px] text-slate-500 dark:text-slate-400">Fale com amigos, clientes e vendedores.</span>
        </span>
        <span data-dm-badge class="hidden min-w-5 h-5 px-1.5 rounded-full bg-gold-400 text-forest-900 text-[10px] font-extrabold flex items-center justify-center">0</span>
        <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i>
      </button>`;
    if (anchor) anchor.insertAdjacentHTML('afterend', html); else profile.insertAdjacentHTML('afterbegin', html);
    R.icons();
  }

  // Tecla Esc: fecha a foto ampliada, volta para a lista ou fecha as conversas
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !dm.open) return;
    if (!$('dm-lightbox').classList.contains('hidden')) return $('dm-lightbox').classList.add('hidden');
    if (dm.screen === 'thread') showList(); else close();
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshUnread(); if (dm.open && dm.screen === 'thread') fetchMessages(false); } });

  window.PonteConversas = {
    iconHtml,
    open: id => open(id),
    openWith: id => (dm.open ? openWith(id) : open(id)),
    openConversation,
    close,
    back: showList,
    search,
    send,
    pick,
    picked,
    clearImage,
    select,
    remove,
    toggleBlock,
    viewProfile,
    zoom,
    unread: () => dm.unread,
    refreshUnread
  };

  const prevRenderAll = renderAll;
  renderAll = function () {
    prevRenderAll.apply(this, arguments);
    mountProfileShortcut();
    setUnread(dm.unread);
  };

  window.addEventListener('DOMContentLoaded', () => {
    mountProfileShortcut();
    setTimeout(refreshUnread, 2500);
    setInterval(refreshUnread, POLL_UNREAD_MS);
  });
  if (document.readyState !== 'loading') { mountProfileShortcut(); setTimeout(refreshUnread, 2500); setInterval(refreshUnread, POLL_UNREAD_MS); }
})();
