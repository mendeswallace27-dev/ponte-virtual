/* ==========================================================================
   A PONTE — Rede Social pessoal, Vitrine (Lives + Produtos) e Desabafe Aqui
   Módulo adicional: não altera a lógica existente, apenas se conecta a ela
   (appState, checkUserPermission, switchTab, showToast, closeModal, renderAll).
   ========================================================================== */
(function () {
  'use strict';

  // ------------------------------------------------------------------------
  // Novos recursos no Painel de Controle (ligados por padrão)
  // ------------------------------------------------------------------------
  if (appState.features.socialNetwork === undefined) appState.features.socialNetwork = true;
  if (appState.features.desabafe === undefined) appState.features.desabafe = true;
  if (appState.features.aiAssistant === undefined) appState.features.aiAssistant = true;
  featureDefs.push(
    { key: 'socialNetwork', label: 'Rede social pessoal (perfis, feed e seguidores)', icon: 'users' },
    { key: 'desabafe', label: 'Desabafe Aqui (escuta acolhedora com IA)', icon: 'heart-handshake' },
    { key: 'aiAssistant', label: 'Assistente de IA da Rede (perguntas e busca na web)', icon: 'sparkles' }
  );

  const ROLE_LABELS = { admin: 'Administrador', verified: 'Produtor / Vendedor', user: 'Membro' };
  const ROLE_STYLES = {
    admin: 'bg-gold-100 text-gold-600 dark:bg-gold-400/15 dark:text-gold-300',
    verified: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200',
    user: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
  };
  const DEFAULT_AVATAR = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#1B4332"/><circle cx="32" cy="25" r="11" fill="#D4AF37"/><path d="M12 56c3-11 11-17 20-17s17 6 20 17" fill="#D4AF37"/></svg>'
  );

  // ------------------------------------------------------------------------
  // Utilidades
  // ------------------------------------------------------------------------
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const avatarOf = url => esc(url || DEFAULT_AVATAR);
  // Depois de cada pintura: ícones e contagem de visualizações dos posts que aparecem na tela
  const icons = () => { if (window.lucide) lucide.createIcons(); trackViews(); };
  const roleBadge = role => `<span class="px-1.5 py-0.5 rounded-full text-[9px] font-bold ${ROLE_STYLES[role] || ROLE_STYLES.user}">${ROLE_LABELS[role] || ROLE_LABELS.user}</span>`;
  // Selos de verificação (criador/fundador, vendedor verificado, usuário verificado) — ver /js/conta.js
  const seal = (id, handle, size) => (window.PonteConta ? PonteConta.sealHtml(id, handle, size) : '');
  const badgesOf = (person) => {
    const s = seal(person.id, person.handle);
    // O criador tem selo próprio, diferente dos demais
    return window.PonteConta && PonteConta.badgeFor(person.id, person.handle) === 'creator' ? s : roleBadge(person.role) + s;
  };

  function timeAgo(iso) {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return 'agora';
    if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
    if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
    if (diff < 86400 * 7) { const d = Math.floor(diff / 86400); return `há ${d} dia${d > 1 ? 's' : ''}`; }
    return new Date(iso).toLocaleDateString('pt-BR');
  }

  function deviceToken() {
    const KEY = 'a_ponte_social_token';
    let t = localStorage.getItem(KEY);
    if (!t) {
      const rnd = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
      t = rnd() + rnd();
      localStorage.setItem(KEY, t);
    }
    return t;
  }

  async function api(path, { method = 'GET', body, raw, contentType } = {}) {
    const headers = { 'x-ponte-token': deviceToken() };
    if (raw) headers['content-type'] = contentType;
    else if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch('/ponte-api' + path, { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error(data.error || 'Não foi possível concluir. Tente novamente.'); err.status = res.status; throw err; }
    return data;
  }

  // Reduz a foto no próprio aparelho antes de enviar (mais rápido e leve)
  function resizeImage(source, max = 1080, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const url = typeof source === 'string' ? source : URL.createObjectURL(source);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        if (typeof source !== 'string') URL.revokeObjectURL(url);
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Falha ao processar a imagem.'))), 'image/jpeg', quality);
      };
      img.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
      img.src = url;
    });
  }

  async function uploadImage(source, max) {
    const blob = await resizeImage(source, max);
    const { url } = await api('/social/upload', { method: 'POST', raw: blob, contentType: 'image/jpeg' });
    return url;
  }

  // ------------------------------------------------------------------------
  // Estado do módulo
  // ------------------------------------------------------------------------
  const rede = {
    view: 'feed',
    me: null,          // perfil social do aparelho
    meLoaded: false,
    viewingId: null,   // perfil aberto na aba Perfil (null = meu)
    scope: 'trending',
    pendingImage: null,
    avatarDraft: null,
    posting: false,
    postCache: new Map() // posts já mostrados (compartilhar e comentar)
  };

  // ------------------------------------------------------------------------
  // Navegação
  // ------------------------------------------------------------------------
  window.openRede = function (view) {
    switchTab('rede');
    showRedeView(view || rede.view || 'feed');
  };

  window.showRedeView = function (view, opts = {}) {
    rede.view = view;
    hideRedeSearchPanel();
    if (view === 'perfil' && !opts.keepViewing) rede.viewingId = null;
    document.querySelectorAll('.rede-view').forEach(el => el.classList.toggle('hidden', el.id !== `rede-view-${view}`));
    document.querySelectorAll('.rede-view-btn').forEach(btn => {
      const on = btn.dataset.redeView === view;
      btn.className = 'rede-view-btn py-1.5 rounded-lg flex flex-col items-center gap-0.5 ' +
        (on ? 'bg-white dark:bg-[#111F19] text-forest-700 dark:text-gold-400 shadow-sm' : 'text-slate-500 dark:text-slate-400');
    });
    if (view !== 'vitrine') stopVitrine();
    applyRedeFeatureState();
    if (!appState.features.socialNetwork && view !== 'desabafe' && view !== 'vitrine' && view !== 'assistente') return;

    if (view === 'feed') { renderComposer(); loadSocialFeed(); loadPeople(); }
    if (view === 'perfil') loadSocialProfile();
    if (view === 'desabafe') renderDesabafe();
    if (view === 'vitrine') startVitrine();
    if (view === 'assistente') renderAssistant();
  };

  window.openSocialProfile = function (id) {
    switchTab('rede');
    rede.viewingId = rede.me && id === rede.me.id ? null : id;
    showRedeView('perfil', { keepViewing: true });
  };

  document.addEventListener('ponte:tab', e => {
    if (e.detail !== 'rede') { stopVitrine(); stopDesabafeAudio(); }
  });

  function applyRedeFeatureState() {
    const socialOn = appState.features.socialNetwork;
    const needsSocial = rede.view === 'feed' || rede.view === 'perfil';
    $('rede-disabled-banner').classList.toggle('hidden', !(needsSocial && !socialOn));
    if (needsSocial && !socialOn) document.querySelectorAll('.rede-view').forEach(el => el.classList.add('hidden'));
    $('rede-role-badge').textContent = ROLE_LABELS[appState.currentUser.role] || 'Membro';
  }

  // ------------------------------------------------------------------------
  // Meu perfil social
  // ------------------------------------------------------------------------
  async function loadMe() {
    try {
      rede.me = await api('/social/me');
    } catch (e) {
      rede.me = null;
    }
    rede.meLoaded = true;
    syncHeaderAvatar();
    syncRoleWithAccount();
    if (window.PonteConta) PonteConta.linkSocial(rede.me);
    return rede.me;
  }

  function syncHeaderAvatar() {
    const img = $('header-social-avatar');
    if (img) img.src = (rede.me && rede.me.avatarUrl) || appState.currentUser.avatar || DEFAULT_AVATAR;
  }

  // Mantém o selo do perfil igual ao nível de acesso atual da conta
  let roleSyncing = false;
  async function syncRoleWithAccount() {
    const me = rede.me;
    if (!me || roleSyncing || me.role === appState.currentUser.role) return;
    roleSyncing = true;
    try {
      rede.me = await api('/social/me', { method: 'PUT', body: { name: me.name, handle: me.handle, bio: me.bio, avatarUrl: me.avatarUrl, role: appState.currentUser.role } });
    } catch (e) { /* mantém o selo anterior */ }
    roleSyncing = false;
  }

  window.openSocialProfileEditor = function () {
    if (!appState.features.socialNetwork) return showToast('Rede social desligada no Painel de Controle.', 'error');
    const me = rede.me;
    const acc = appState.currentUser;
    $('sp-name').value = me ? me.name : acc.name || '';
    $('sp-handle').value = me ? me.handle : (acc.username || '');
    $('sp-bio').value = me ? me.bio : (acc.bio || '');
    rede.avatarDraft = me ? me.avatarUrl : (acc.avatar || '');
    $('sp-avatar-preview').src = rede.avatarDraft || DEFAULT_AVATAR;
    $('modal-social-profile').classList.remove('hidden');
    icons();
  };

  window.handleSocialAvatar = function (event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return showToast('Escolha um arquivo de imagem.', 'error');
    rede.avatarDraft = file;
    $('sp-avatar-preview').src = URL.createObjectURL(file);
  };

  window.saveSocialProfile = async function (event) {
    event.preventDefault();
    const btn = $('sp-save-btn');
    btn.disabled = true; btn.textContent = 'Salvando...';
    try {
      let avatarUrl = rede.avatarDraft || '';
      // Foto nova (arquivo) ou foto antiga do cadastro salva como data URL: envia para o armazenamento
      if (avatarUrl instanceof Blob || (typeof avatarUrl === 'string' && avatarUrl.startsWith('data:'))) {
        if (!rede.me) await api('/social/me', { method: 'PUT', body: { name: $('sp-name').value, handle: $('sp-handle').value, bio: $('sp-bio').value, role: appState.currentUser.role } });
        avatarUrl = await uploadImage(avatarUrl, 512);
      }
      rede.me = await api('/social/me', {
        method: 'PUT',
        body: { name: $('sp-name').value, handle: $('sp-handle').value, bio: $('sp-bio').value, avatarUrl, role: appState.currentUser.role }
      });
      closeModal('modal-social-profile');
      syncHeaderAvatar();
      if (window.PonteConta) PonteConta.linkSocial(rede.me);
      showToast('Perfil social salvo!', 'success');
      if (rede.view === 'feed') { renderComposer(); loadSocialFeed(); }
      if (rede.view === 'perfil') loadSocialProfile();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      btn.disabled = false; btn.textContent = 'Salvar Perfil Social';
    }
  };

  // ------------------------------------------------------------------------
  // Feed pessoal
  // ------------------------------------------------------------------------
  function renderComposer() {
    const hasProfile = !!rede.me;
    const perm = checkUserPermission('publish');
    $('rede-onboarding').classList.toggle('hidden', !rede.meLoaded || hasProfile);
    $('rede-composer').classList.toggle('hidden', !hasProfile || !perm.allowed);
    const blocked = $('rede-publish-blocked');
    blocked.classList.toggle('hidden', !hasProfile || perm.allowed);
    blocked.textContent = perm.allowed ? '' : perm.reason;
    $('rede-photo-label').classList.toggle('hidden', !appState.features.mediaUpload);
    if (hasProfile) $('rede-composer-avatar').src = rede.me.avatarUrl || DEFAULT_AVATAR;
    document.querySelectorAll('.rede-scope-btn').forEach(b => {
      const on = b.dataset.feedScope === rede.scope;
      b.className = 'rede-scope-btn px-3 py-1 rounded-full border ' + (on
        ? 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 border-forest-700 dark:border-gold-400'
        : 'border-slate-200 dark:border-emerald-900 text-slate-500 dark:text-slate-400');
    });
  }

  window.setSocialFeedScope = function (scope) {
    if (scope === 'following' && !rede.me) return showToast('Crie seu perfil social para seguir pessoas.', 'info');
    rede.scope = scope;
    renderComposer();
    loadSocialFeed();
  };

  function postMedia(p) {
    if (!p.imageUrl) return '';
    const img = p.mediaType === 'video'
      ? `<video src="${esc(p.imageUrl)}" controls playsinline preload="metadata" class="w-full max-h-96 rounded-xl mt-3 bg-black"></video>`
      : `<img src="${esc(p.imageUrl)}" alt="Foto do post" loading="lazy" class="w-full max-h-96 object-cover rounded-xl mt-3 bg-slate-100 dark:bg-[#0B1410]">`;
    if (!(window.PonteConta && PonteConta.isHidden('rede', p.id))) return img;
    return PonteConta.hiddenMediaHtml(img, { isOwner: !!p.isMine, isAdmin: PonteConta.isRealAdmin(), target: 'rede', postId: p.id });
  }

  function postCard(p) {
    rede.postCache.set(p.id, p);
    const canDelete = p.isMine;
    const commentsOn = appState.features.commentsSystem !== false;
    const canHide = !!(p.imageUrl && window.PonteConta && PonteConta.isRealAdmin() && !PonteConta.isHidden('rede', p.id));
    return `
      <article class="bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl p-4" data-social-post="${p.id}" data-mine="${p.isMine ? 1 : 0}">
        ${p.hot ? `<div class="mb-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 text-[10px] font-bold">🔥 Em alta agora</div>` : ''}
        <div class="flex items-center justify-between gap-2">
          <button onclick="openSocialProfile(${p.author.id})" class="flex items-center gap-2.5 text-left min-w-0">
            <img src="${avatarOf(p.author.avatarUrl)}" alt="" class="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-emerald-800 shrink-0">
            <span class="min-w-0">
              <span class="flex items-center gap-1.5"><span class="font-bold text-xs truncate">${esc(p.author.name)}</span>${badgesOf(p.author)}</span>
              <span class="block text-[10px] text-slate-400 truncate">${esc(p.author.handle)} • ${timeAgo(p.createdAt)}</span>
            </span>
          </button>
          <span class="flex items-center">
            ${canHide ? `<button onclick="PonteConta.hideMedia('rede', '${p.id}')" title="Ocultar foto do público" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"><i data-lucide="eye-off" class="w-4 h-4"></i></button>` : ''}
            ${canDelete ? `<button onclick="deleteSocialPost(${p.id})" title="Apagar meu post" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ''}
          </span>
        </div>
        <p class="text-sm mt-2.5 leading-relaxed whitespace-pre-line break-words">${esc(p.text)}</p>
        ${postMedia(p)}
        <div class="flex items-center gap-4 mt-3 pt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <button onclick="toggleSocialLike(${p.id}, this)" class="flex items-center gap-1 ${p.likedByMe ? 'text-rose-600' : ''}">
            <i data-lucide="heart" class="w-4 h-4 ${p.likedByMe ? 'fill-current' : ''}"></i><span>${p.likes}</span>
          </button>
          ${commentsOn ? `<button onclick="toggleSocialComments(${p.id}, this)" title="Comentários" class="flex items-center gap-1">
            <i data-lucide="message-circle" class="w-4 h-4"></i><span class="js-comments-count">${fmtCount(p.comments)}</span>
          </button>` : ''}
          <button onclick="shareSocialPost(${p.id})" title="Compartilhar" class="flex items-center gap-1 text-forest-700 dark:text-gold-400">
            <i data-lucide="share-2" class="w-4 h-4"></i><span class="js-shares-count">${fmtCount(p.shares)}</span>
          </button>
          <span title="Visualizações" class="flex items-center gap-1 text-slate-400">
            <i data-lucide="eye" class="w-4 h-4"></i><span>${fmtCount(p.views)}</span>
          </span>
          ${!p.isMine ? `<button onclick="PonteConversas.openWith(${p.author.id})" title="Mensagem privada para ${esc(p.author.name.split(' ')[0])}" class="flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-forest-700 dark:hover:text-gold-400">
            <i data-lucide="send" class="w-4 h-4"></i><span class="hidden sm:inline">Mensagem</span>
          </button>` : ''}
          <button onclick="speakText(this.closest('article').querySelector('p').textContent)" title="Ouvir em voz alta" class="ml-auto flex items-center gap-1 text-slate-400 hover:text-forest-700 dark:hover:text-gold-400">
            <i data-lucide="volume-2" class="w-4 h-4"></i>
          </button>
        </div>
        <div data-comments-box class="hidden mt-3 pt-2.5 border-t border-slate-100 dark:border-emerald-950 space-y-2"></div>
      </article>`;
  }

  const emptyState = (title, text) => `
    <div class="bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl p-6 text-center text-xs text-slate-500">
      <i data-lucide="sprout" class="w-6 h-6 mx-auto mb-1.5 text-forest-600 dark:text-gold-400"></i>
      <p class="font-bold text-slate-700 dark:text-slate-200">${title}</p><p class="mt-0.5">${text}</p>
    </div>`;

  const loadingState = () => `<div class="text-center text-xs text-slate-400 py-6">Carregando...</div>`;

  let feedReq = 0;
  window.loadSocialFeed = async function () {
    const list = $('rede-feed-list');
    const req = ++feedReq;
    if (!list.children.length) list.innerHTML = loadingState();
    try {
      if (!rede.meLoaded) { await loadMe(); renderComposer(); }
      const posts = await api('/social/feed?scope=' + rede.scope);
      if (req !== feedReq) return;
      list.innerHTML = posts.length
        ? withOfficialCards(posts)
        : rede.scope === 'following'
          ? emptyState('Nada por aqui ainda', 'Siga pessoas na lista acima para ver os posts delas aqui.')
          : emptyState('A rede está começando', 'Seja a primeira pessoa a compartilhar um momento!');
    } catch (e) {
      if (req === feedReq) list.innerHTML = emptyState('Não foi possível carregar o feed', 'Verifique sua conexão e toque em atualizar.');
    }
    icons();
  };

  window.handleSocialPostImage = function (event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return showToast('Escolha uma imagem.', 'error');
    rede.pendingImage = file;
    $('rede-post-preview-img').src = URL.createObjectURL(file);
    $('rede-post-preview').classList.remove('hidden');
  };

  window.clearSocialPostImage = function () {
    rede.pendingImage = null;
    $('rede-post-preview').classList.add('hidden');
  };

  window.submitSocialPost = async function (event) {
    event.preventDefault();
    if (rede.posting) return;
    if (!appState.features.socialNetwork) return showToast('Rede social desligada no Painel de Controle.', 'error');
    const perm = checkUserPermission('publish');
    if (!perm.allowed) return showToast(perm.reason, 'error');
    const text = $('rede-post-text').value.trim();
    if (!text) return showToast('Escreva algo para publicar.', 'error');

    const btn = $('rede-post-submit');
    rede.posting = true; btn.disabled = true; btn.textContent = 'Publicando...';
    try {
      let imageUrl = null;
      if (rede.pendingImage && appState.features.mediaUpload) imageUrl = await uploadImage(rede.pendingImage, 1280);
      await api('/social/posts', { method: 'POST', body: { text, imageUrl } });
      $('rede-post-text').value = '';
      clearSocialPostImage();
      showToast('Publicado na sua rede!', 'success');
      loadSocialFeed();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      rede.posting = false; btn.disabled = false; btn.textContent = 'Publicar';
    }
  };

  window.deleteSocialPost = async function (id) {
    const ok = window.PonteJarvis ? !!(await PonteJarvis.confirmDelete({ what: 'esta publicação da Rede' })) : confirm('Apagar esta publicação?');
    if (!ok) return;
    try {
      await api('/social/posts/' + id, { method: 'DELETE' });
      document.querySelectorAll(`[data-social-post="${id}"]`).forEach(el => el.remove());
      showToast('Publicação apagada.', 'success');
      if (rede.view === 'perfil') loadSocialProfile();
    } catch (e) { showToast(e.message, 'error'); }
  };

  window.toggleSocialLike = async function (id, btn) {
    if (!rede.me) return showToast('Crie seu perfil social para curtir.', 'info');
    if (!appState.currentUser.active) return showToast('Reative sua conta no Perfil para interagir.', 'error');
    try {
      const r = await api(`/social/posts/${id}/like`, { method: 'POST' });
      btn.classList.toggle('text-rose-600', r.liked);
      btn.innerHTML = `<i data-lucide="heart" class="w-4 h-4 ${r.liked ? 'fill-current' : ''}"></i><span>${r.likes}</span>`;
      icons();
    } catch (e) { showToast(e.message, 'error'); }
  };

  // ------------------------------------------------------------------------
  // Pessoas / seguir
  // ------------------------------------------------------------------------
  function personChip(p) {
    return `
      <div class="shrink-0 w-28 bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl p-2.5 text-center">
        <button onclick="openSocialProfile(${p.id})" class="block w-full">
          <img src="${avatarOf(p.avatarUrl)}" alt="" class="w-12 h-12 rounded-full object-cover mx-auto border border-gold-400">
          <span class="flex items-center justify-center gap-1 mt-1.5"><span class="font-bold text-[11px] truncate">${esc(p.name)}</span>${seal(p.id, p.handle, 'xs')}</span>
          <span class="block text-[10px] text-slate-400 truncate">${p.followers} seguidor${p.followers === 1 ? '' : 'es'}</span>
        </button>
        <button onclick="toggleSocialFollow(${p.id})" class="mt-2 w-full py-1 rounded-lg text-[10px] font-bold ${p.isFollowing
          ? 'border border-slate-200 dark:border-emerald-900 text-slate-500'
          : 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900'}">${p.isFollowing ? 'Seguindo' : 'Seguir'}</button>
      </div>`;
  }

  async function loadPeople() {
    const box = $('rede-people-list');
    const q = ($('rede-people-search').value || '').trim();
    try {
      const people = await api('/social/people' + (q ? '?q=' + encodeURIComponent(q) : ''));
      box.innerHTML = people.length ? people.map(personChip).join('') : `<p class="text-[11px] text-slate-400 px-1 py-3">Ninguém encontrado.</p>`;
    } catch (e) {
      box.innerHTML = `<p class="text-[11px] text-slate-400 px-1 py-3">Não foi possível carregar as pessoas.</p>`;
    }
  }

  let peopleTimer;
  window.debouncedPeopleSearch = function () {
    clearTimeout(peopleTimer);
    peopleTimer = setTimeout(loadPeople, 300);
  };

  window.toggleSocialFollow = async function (id) {
    if (!rede.me) { showToast('Crie seu perfil social para seguir pessoas.', 'info'); return openSocialProfileEditor(); }
    if (!appState.currentUser.active) return showToast('Reative sua conta no Perfil para interagir.', 'error');
    try {
      const r = await api('/social/follow/' + id, { method: 'POST' });
      showToast(r.following ? 'Agora você segue esta pessoa.' : 'Você deixou de seguir.', 'success');
      loadPeople();
      if (rede.view === 'perfil') loadSocialProfile();
      if (rede.view === 'feed' && rede.scope === 'following') loadSocialFeed();
      rede.me = await api('/social/me').catch(() => rede.me);
    } catch (e) { showToast(e.message, 'error'); }
  };

  window.openSocialConnections = async function (id, kind) {
    $('social-connections-title').textContent = kind === 'followers' ? 'Seguidores' : 'Seguindo';
    const list = $('social-connections-list');
    list.innerHTML = loadingState();
    $('modal-social-connections').classList.remove('hidden');
    icons();
    try {
      const people = await api(`/social/profiles/${id}/${kind}`);
      list.innerHTML = people.length ? people.map(p => `
        <button onclick="closeModal('modal-social-connections'); openSocialProfile(${p.id})" class="w-full flex items-center gap-2.5 p-2 rounded-xl bg-slate-50 dark:bg-[#0B1410] text-left">
          <img src="${avatarOf(p.avatarUrl)}" alt="" class="w-9 h-9 rounded-full object-cover">
          <span class="flex-1 min-w-0"><span class="flex items-center gap-1"><span class="font-bold truncate">${esc(p.name)}</span>${seal(p.id, p.handle, 'xs')}</span><span class="block text-[10px] text-slate-400 truncate">${esc(p.handle)}</span></span>
          ${roleBadge(p.role)}
        </button>`).join('') : `<p class="text-center text-slate-400 py-4">Ninguém por aqui ainda.</p>`;
    } catch (e) {
      list.innerHTML = `<p class="text-center text-slate-400 py-4">${esc(e.message)}</p>`;
    }
  };

  // ------------------------------------------------------------------------
  // Perfil social (meu ou de outra pessoa)
  // ------------------------------------------------------------------------
  // Conversas Privadas logo abaixo de Publicações / Seguidores / Seguindo
  function dmEntry(p) {
    const icon = window.PonteConversas ? PonteConversas.iconHtml(40) : '<i data-lucide="messages-square" class="w-8 h-8 text-gold-300"></i>';
    if (p.isMe) {
      const n = window.PonteConversas ? PonteConversas.unread() : 0;
      return `
        <button onclick="PonteConversas.open()" class="mt-3 w-full text-left rounded-2xl p-3 flex items-center gap-3 bg-gradient-to-br from-forest-800 to-forest-700 text-white border border-gold-400/40 shadow-sm">
          ${icon}
          <span class="flex-1 min-w-0">
            <span class="flex items-center gap-1.5"><span class="font-extrabold text-sm text-gold-300">Conversas Privadas</span><span class="px-1.5 py-0.5 rounded-full bg-gold-400 text-forest-900 text-[9px] font-extrabold">NOVO ✨</span></span>
            <span class="block text-[11px] text-emerald-100/85 leading-snug">Mande mensagem para amigos e atenda seus clientes.</span>
          </span>
          <span data-dm-badge class="${n ? '' : 'hidden'} min-w-5 h-5 px-1.5 rounded-full bg-gold-400 text-forest-900 text-[10px] font-extrabold flex items-center justify-center">${n > 99 ? '99+' : n}</span>
          <i data-lucide="chevron-right" class="w-4 h-4 text-gold-300 shrink-0"></i>
        </button>`;
    }
    const first = esc(p.name.split(' ')[0]);
    const seller = p.role === 'verified' || p.role === 'admin';
    return `
      <button onclick="PonteConversas.openWith(${p.id})" class="mt-3 w-full text-left rounded-2xl p-3 flex items-center gap-3 bg-gradient-to-br from-forest-800 to-forest-700 text-white border border-gold-400/40 shadow-sm">
        ${icon}
        <span class="flex-1 min-w-0">
          <span class="block font-extrabold text-sm text-gold-300">${seller ? 'Falar com o vendedor' : `Mandar mensagem para ${first}`}</span>
          <span class="block text-[11px] text-emerald-100/85 leading-snug">${seller ? `Tire dúvidas, peça fotos e combine a compra com ${first}, em particular.` : 'Conversa privada: só vocês dois veem.'}</span>
        </span>
        <i data-lucide="send-horizontal" class="w-4 h-4 text-gold-300 shrink-0"></i>
      </button>`;
  }

  let profileReq = 0;
  window.loadSocialProfile = async function () {
    const card = $('social-profile-card');
    const postsBox = $('social-profile-posts');
    const req = ++profileReq;
    if (!rede.meLoaded) await loadMe();
    const id = rede.viewingId || (rede.me && rede.me.id);
    $('social-profile-desabafe-entry').classList.toggle('hidden', !!rede.viewingId || !appState.features.desabafe);

    if (!id) {
      card.innerHTML = `
        <div class="bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl p-5 text-center space-y-2.5">
          <img src="${avatarOf(appState.currentUser.avatar)}" alt="" class="w-20 h-20 rounded-full object-cover mx-auto border-2 border-gold-400">
          <h3 class="font-bold text-sm">Você ainda não tem um perfil social</h3>
          <p class="text-xs text-slate-500">Crie seu perfil pessoal para publicar, seguir pessoas e ter seguidores. Ele é separado da sua página de vendas.</p>
          <button onclick="openSocialProfileEditor()" class="w-full py-2.5 rounded-xl bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-xs">Criar meu perfil</button>
        </div>`;
      $('social-profile-posts-title').classList.add('hidden');
      postsBox.innerHTML = '';
      return icons();
    }

    if (!card.dataset.id || card.dataset.id !== String(id)) { card.innerHTML = loadingState(); postsBox.innerHTML = ''; }
    try {
      const p = await api('/social/profiles/' + id);
      if (req !== profileReq) return;
      card.dataset.id = String(id);
      if (p.isMe) { rede.me = { ...rede.me, ...p }; syncHeaderAvatar(); }
      const stat = (n, label, onclick) => `
        <button ${onclick ? `onclick="${onclick}"` : 'disabled'} class="flex-1 py-2 rounded-xl ${onclick ? 'hover:bg-slate-50 dark:hover:bg-[#0B1410]' : ''}">
          <span class="block font-extrabold text-base text-forest-700 dark:text-gold-400">${n}</span>
          <span class="block text-[10px] text-slate-500">${label}</span>
        </button>`;
      card.innerHTML = `
        <div class="bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl overflow-hidden">
          <div class="px-4 pt-3 flex items-center justify-between gap-2">
            ${rede.viewingId ? `<button onclick="openSocialProfile(null)" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#0B1410] text-slate-600 dark:text-slate-300 text-[10px] font-bold flex items-center gap-1"><i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> Meu perfil</button>` : '<span></span>'}
            <span class="px-2 py-0.5 rounded-full bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-300 text-[9px] font-bold uppercase tracking-wider">Perfil pessoal</span>
          </div>
          <div class="px-4 pb-4 pt-2">
            <div class="flex items-end justify-between gap-2">
              <img src="${avatarOf(p.avatarUrl)}" alt="Foto de ${esc(p.name)}" class="w-20 h-20 rounded-full object-cover border-2 border-gold-400 bg-slate-100">
              ${p.isMe
                ? `<button onclick="openSocialProfileEditor()" class="px-3.5 py-1.5 rounded-xl border border-forest-700 dark:border-gold-400 text-forest-700 dark:text-gold-400 font-bold text-xs flex items-center gap-1"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Editar perfil</button>`
                : `<span class="flex items-center gap-1.5">
                    <button onclick="PonteConversas.openWith(${p.id})" title="Mensagem privada" class="px-3 py-1.5 rounded-xl border border-forest-700 dark:border-gold-400 text-forest-700 dark:text-gold-400 font-bold text-xs flex items-center gap-1"><i data-lucide="message-circle" class="w-3.5 h-3.5"></i> Mensagem</button>
                    <button onclick="toggleSocialFollow(${p.id})" class="px-4 py-1.5 rounded-xl font-bold text-xs ${p.isFollowing ? 'border border-slate-300 dark:border-emerald-800 text-slate-600 dark:text-slate-300' : 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900'}">${p.isFollowing ? 'Seguindo ✓' : 'Seguir'}</button>
                  </span>`}
            </div>
            <div class="mt-2">
              <div class="flex items-center gap-1.5 flex-wrap"><h3 class="font-extrabold text-base">${esc(p.name)}</h3>${badgesOf(p)}</div>
              ${window.PonteConta ? PonteConta.officialLineHtml(p.id, p.handle) : ''}
              <p class="text-xs text-slate-500">${esc(p.handle)}</p>
              <p class="text-xs text-slate-700 dark:text-slate-300 mt-1.5 leading-relaxed whitespace-pre-line">${p.bio ? esc(p.bio) : '<span class="italic text-slate-400">Sem biografia ainda.</span>'}</p>
            </div>
            <div class="flex mt-3 pt-2 border-t border-slate-100 dark:border-emerald-950 text-center">
              ${stat(p.posts, 'Publicações')}
              ${stat(p.followers, 'Seguidores', `openSocialConnections(${p.id}, 'followers')`)}
              ${stat(p.following, 'Seguindo', `openSocialConnections(${p.id}, 'following')`)}
            </div>
            ${dmEntry(p)}
          </div>
        </div>`;
      $('social-profile-posts-title').classList.remove('hidden');
      $('social-profile-posts-title').textContent = p.isMe ? 'Minhas publicações' : `Publicações de ${p.name.split(' ')[0]}`;
      postsBox.innerHTML = p.postsList.length
        ? p.postsList.map(postCard).join('')
        : emptyState('Nenhuma publicação ainda', p.isMe ? 'Compartilhe seu primeiro momento no Feed da Rede.' : 'Esta pessoa ainda não publicou.');
    } catch (e) {
      if (req === profileReq) card.innerHTML = emptyState('Perfil indisponível', esc(e.message));
    }
    icons();
  };

  // ------------------------------------------------------------------------
  // Vitrine: Lives ativas + Produtos anunciados (atualiza periodicamente)
  // ------------------------------------------------------------------------
  let vitrineRefreshTimer = null;
  let vitrineRotateTimer = null;
  let spotlightIndex = 0;

  function startVitrine() {
    stopVitrine();
    renderVitrine();
    vitrineRefreshTimer = setInterval(renderVitrine, 15000);
    vitrineRotateTimer = setInterval(() => { spotlightIndex++; renderSpotlight(); }, 5000);
  }

  function stopVitrine() {
    clearInterval(vitrineRefreshTimer);
    clearInterval(vitrineRotateTimer);
    vitrineRefreshTimer = vitrineRotateTimer = null;
  }

  function money(v) { return 'R$ ' + Number(v).toFixed(2).replace('.', ','); }

  function renderVitrine() {
    const livesBox = $('vitrine-lives');
    const lives = appState.features.liveStreaming ? (appState.sampleLives || []) : [];
    livesBox.innerHTML = !appState.features.liveStreaming
      ? `<p class="text-[11px] text-slate-400 px-1 py-3">As transmissões ao vivo estão desligadas no Painel de Controle.</p>`
      : lives.length ? lives.map(l => `
        <button onclick="switchTab('lives')" class="shrink-0 w-56 text-left bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl overflow-hidden">
          <div class="relative aspect-video bg-black">
            <video src="${esc(l.videoUrl)}" autoplay loop muted playsinline class="w-full h-full object-cover pointer-events-none"></video>
            <span class="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-white animate-live"></span>AO VIVO</span>
            <span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px]">👁️ ${esc(l.viewers)}</span>
          </div>
          <div class="p-2.5">
            <p class="text-[10px] font-bold text-forest-700 dark:text-gold-400 truncate">${esc(l.streamer)}</p>
            <p class="text-[11px] font-semibold line-clamp-2">${esc(l.title)}</p>
          </div>
        </button>`).join('')
      : `<p class="text-[11px] text-slate-400 px-1 py-3">Nenhuma live ativa neste momento.</p>`;

    const grid = $('vitrine-products');
    if (!appState.features.directMarket) {
      $('vitrine-spotlight').innerHTML = `<p class="text-[11px] text-slate-400 px-1 py-3">O Mercado Direto está desligado no Painel de Controle.</p>`;
      grid.innerHTML = '';
    } else {
      const products = appState.products || [];
      grid.innerHTML = products.map(p => `
        <button onclick="switchTab('market')" class="text-left bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-xl overflow-hidden">
          <img src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy" class="w-full h-16 object-cover">
          <span class="block p-1.5">
            <span class="block text-[10px] font-semibold truncate">${esc(p.title)}</span>
            <span class="block text-[10px] font-extrabold text-forest-700 dark:text-gold-400">${money(p.price)}</span>
          </span>
        </button>`).join('');
      renderSpotlight();
    }
    $('vitrine-updated').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    icons();
  }

  function renderSpotlight() {
    const box = $('vitrine-spotlight');
    const products = appState.features.directMarket ? (appState.products || []) : [];
    if (!box || !appState.features.directMarket) return;
    if (!products.length) { box.innerHTML = `<p class="text-[11px] text-slate-400 px-1 py-3">Nenhum produto anunciado ainda.</p>`; return; }
    const i = spotlightIndex % products.length;
    const p = products[i];
    box.innerHTML = `
      <div class="bg-white dark:bg-[#111F19] clean-card border-gold-400/50 rounded-2xl overflow-hidden flex">
        <img src="${esc(p.image)}" alt="${esc(p.title)}" class="w-32 h-32 object-cover shrink-0">
        <div class="p-3 flex-1 min-w-0 flex flex-col justify-between">
          <div>
            <span class="text-[9px] font-bold uppercase tracking-wider text-gold-600 dark:text-gold-400">Em destaque • ${esc(p.category)}</span>
            <h4 class="font-bold text-sm leading-tight mt-0.5 line-clamp-2">${esc(p.title)}</h4>
            <p class="text-[10px] text-slate-400 mt-0.5 truncate">Vendido por ${esc(p.seller)}</p>
          </div>
          <div class="flex items-center justify-between gap-2 mt-2">
            <span class="font-extrabold text-sm text-forest-700 dark:text-gold-400">${money(p.price)}</span>
            <button onclick="addToCart('${esc(p.id)}')" class="px-2.5 py-1 rounded-lg bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-[11px]">+ Carrinho</button>
          </div>
        </div>
      </div>
      <div class="flex justify-center gap-1 mt-2">
        ${products.map((_, k) => `<span class="h-1.5 rounded-full transition-all ${k === i ? 'w-4 bg-forest-700 dark:bg-gold-400' : 'w-1.5 bg-slate-300 dark:bg-emerald-900'}"></span>`).join('')}
      </div>`;
  }

  // ------------------------------------------------------------------------
  // Fotos no Desabafe e no Assistente (câmera na hora ou galeria)
  // A miniatura fica salva no aparelho junto da conversa; a foto em boa
  // resolução fica só na memória desta visita e vai para a IA.
  // ------------------------------------------------------------------------
  const chatAttach = { desabafe: null, assistente: null }; // { full, thumb }
  const fullImages = new Map();
  const MAX_AI_IMAGES = 3;
  const blobToDataUrl = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
    r.readAsDataURL(blob);
  });

  window.pickChatImage = function (kind, mode) {
    const input = $(`${kind}-file-${mode}`);
    if (!input) return;
    input.value = '';
    input.click();
  };

  window.handleChatImage = async function (event, kind) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) return showToast('Escolha uma foto (imagem).', 'error');
    try {
      const [full, thumb] = await Promise.all([
        resizeImage(file, 1280, 0.8).then(blobToDataUrl),
        resizeImage(file, 420, 0.7).then(blobToDataUrl)
      ]);
      chatAttach[kind] = { full, thumb };
      renderChatAttach(kind);
      const input = $(kind + '-input');
      if (input) input.focus();
    } catch (e) { showToast(e.message, 'error'); }
  };

  window.clearChatImage = function (kind) {
    chatAttach[kind] = null;
    renderChatAttach(kind);
  };

  function renderChatAttach(kind) {
    const box = $(kind + '-attach-preview');
    if (!box) return;
    const a = chatAttach[kind];
    box.classList.toggle('hidden', !a);
    const hint = kind === 'desabafe' ? 'text-emerald-100/80' : 'text-slate-500 dark:text-slate-400';
    box.innerHTML = a ? `
      <div class="flex items-center gap-2.5">
        <div class="relative shrink-0">
          <img src="${esc(a.thumb)}" alt="Foto escolhida" class="h-16 w-16 rounded-xl object-cover border border-white/30">
          <button type="button" onclick="clearChatImage('${kind}')" title="Tirar a foto" class="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
        </div>
        <p class="text-[11px] leading-snug ${hint}">Foto pronta. ${kind === 'desabafe' ? 'Escreva junto o que está sentindo, se quiser.' : 'Diga o que quer saber sobre ela (ou envie assim mesmo).'}</p>
      </div>` : '';
    icons();
  }

  function withImage(msg, attach) {
    if (!attach) return msg;
    const imgId = 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    fullImages.set(imgId, attach.full);
    return { ...msg, thumb: attach.thumb, imgId };
  }

  // Só as últimas fotos vão para a IA; as mais antigas seguem só como texto
  function payloadMessages(list) {
    let budget = MAX_AI_IMAGES;
    const out = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      const item = { role: m.role, content: m.content || '' };
      const hasImage = m.role === 'user' && (m.thumb || m.imgId || m.hadImage);
      if (hasImage && budget > 0) {
        const img = (m.imgId && fullImages.get(m.imgId)) || m.thumb;
        if (img) { item.image = img; budget--; }
      }
      if (hasImage && !item.image && !item.content) item.content = '[Enviei uma foto]';
      out.unshift(item);
    }
    return out;
  }

  // O espaço do navegador é pequeno: guarda só as miniaturas mais recentes
  function trimThumbs(list, keep = 6) {
    let seen = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].thumb && ++seen > keep) { delete list[i].thumb; list[i].hadImage = true; }
    }
  }

  function chatImageHtml(m) {
    if (m.thumb) return `<img src="${esc(m.thumb)}" alt="Foto enviada" class="block w-full max-w-[220px] max-h-60 object-cover rounded-xl ${m.content ? 'mb-1.5' : ''}">`;
    if (m.hadImage) return `<span class="block text-[11px] opacity-80 ${m.content ? 'mb-1' : ''}">📷 Foto enviada</span>`;
    return '';
  }

  // ------------------------------------------------------------------------
  // Desabafe Aqui — escuta acolhedora
  // ------------------------------------------------------------------------
  const DESABAFE_KEY = 'a_ponte_desabafe_v1';
  const COMPANIONS = {
    lia: { name: 'Lia', subtitle: 'A Lia está aqui pra te ouvir. Fale no seu tempo.', pitch: 1.05 },
    theo: { name: 'Théo', subtitle: 'O Théo está aqui pra te ouvir. Fale no seu tempo.', pitch: 0.85 }
  };
  const desabafe = Object.assign(
    { companion: 'lia', voice: false, messages: [] },
    (() => { try { return JSON.parse(localStorage.getItem(DESABAFE_KEY)) || {}; } catch (e) { return {}; } })()
  );
  let desabafeBusy = false;

  function saveDesabafe() {
    desabafe.messages = desabafe.messages.slice(-60);
    trimThumbs(desabafe.messages);
    try { localStorage.setItem(DESABAFE_KEY, JSON.stringify(desabafe)); } catch (e) { /* armazenamento cheio */ }
  }

  function greeting() {
    const name = (rede.me && rede.me.name || appState.currentUser.name || '').split(' ')[0];
    return `Oi${name ? ', ' + name : ''}. Que bom que você veio. Aqui você pode falar o que quiser, do jeito que sair. Eu tô aqui, só pra te ouvir.`;
  }

  function bubble(m) {
    const mine = m.role === 'user';
    return `<div class="flex ${mine ? 'justify-end' : 'justify-start'}">
      <div class="max-w-[85%] px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line ${mine
        ? 'rounded-2xl rounded-br-md bg-gold-400/90 text-forest-900'
        : 'rounded-2xl rounded-bl-md bg-white/10 text-emerald-50 border border-white/10'}">${mine ? chatImageHtml(m) : ''}${esc(m.content)}</div>
    </div>`;
  }

  function renderDesabafe() {
    const on = appState.features.desabafe;
    $('desabafe-disabled').classList.toggle('hidden', on);
    $('desabafe-chat-area').classList.toggle('hidden', !on);
    const c = COMPANIONS[desabafe.companion];
    $('desabafe-subtitle').textContent = c.subtitle;
    document.querySelectorAll('.desabafe-companion').forEach(b => {
      const active = b.dataset.companion === desabafe.companion;
      b.className = 'desabafe-companion px-3 py-1 rounded-full border ' + (active ? 'bg-gold-400 text-forest-900 border-gold-400' : 'border-white/20 text-emerald-50');
    });
    const vb = $('desabafe-voice-btn');
    vb.className = 'px-3 py-1 rounded-full border flex items-center gap-1 ' + (desabafe.voice ? 'bg-white/20 border-gold-300 text-gold-100' : 'border-white/20 text-emerald-50');
    $('desabafe-voice-label').textContent = desabafe.voice ? 'Voz ligada' : 'Voz';
    $('desabafe-mic-btn').classList.toggle('hidden', !SpeechRec);

    const box = $('desabafe-messages');
    const msgs = desabafe.messages.length ? desabafe.messages : [{ role: 'assistant', content: greeting() }];
    box.innerHTML = msgs.map(bubble).join('');
    box.scrollTop = box.scrollHeight;
    icons();
  }

  window.setDesabafeCompanion = function (key) {
    if (!COMPANIONS[key] || key === desabafe.companion) return;
    desabafe.companion = key;
    saveDesabafe();
    renderDesabafe();
  };

  window.toggleDesabafeVoice = function () {
    if (!window.speechSynthesis) return showToast('Seu navegador não tem leitura em voz alta.', 'error');
    desabafe.voice = !desabafe.voice;
    if (!desabafe.voice) stopDesabafeAudio();
    saveDesabafe();
    renderDesabafe();
  };

  function stopDesabafeAudio() {
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }

  function pickVoice(companion) {
    const voices = (window.speechSynthesis && speechSynthesis.getVoices()) || [];
    const pt = voices.filter(v => /^pt(-|_)?BR/i.test(v.lang) || /portugu/i.test(v.name));
    const female = /luciana|francisca|maria|vit[oó]ria|fernanda|female|feminina|thalita|leila|helo/i;
    const male = /daniel|ant[oô]nio|felipe|ricardo|male|masculino|fabio|humberto|donato/i;
    const want = companion === 'theo' ? male : female;
    return pt.find(v => want.test(v.name)) || pt[0] || null;
  }

  function speakCalm(text) {
    if (!desabafe.voice || !window.speechSynthesis || !text) return;
    stopDesabafeAudio();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pt-BR';
    u.rate = 0.9;
    u.pitch = COMPANIONS[desabafe.companion].pitch;
    const v = pickVoice(desabafe.companion);
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  }

  window.sendDesabafe = async function (event) {
    event.preventDefault();
    if (desabafeBusy) return;
    if (!appState.features.desabafe) return showToast('Desabafe Aqui desligado no Painel de Controle.', 'error');
    const input = $('desabafe-input');
    const text = input.value.trim();
    const attach = chatAttach.desabafe;
    if (!text && !attach) return;
    input.value = '';
    input.style.height = '';
    chatAttach.desabafe = null;
    renderChatAttach('desabafe');
    stopDesabafeAudio();

    if (!desabafe.messages.length) desabafe.messages.push({ role: 'assistant', content: greeting() });
    desabafe.messages.push(withImage({ role: 'user', content: text }, attach));
    saveDesabafe();

    const box = $('desabafe-messages');
    box.innerHTML = desabafe.messages.map(bubble).join('') +
      `<div id="desabafe-pending" class="flex justify-start"><div class="max-w-[85%] px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line rounded-2xl rounded-bl-md bg-white/10 text-emerald-50 border border-white/10"><span class="desabafe-typing"><span></span><span></span><span></span></span></div></div>`;
    box.scrollTop = box.scrollHeight;

    desabafeBusy = true;
    $('desabafe-send').disabled = true;
    let reply = '';
    try {
      const res = await fetch('/ponte-api/desabafe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          companion: desabafe.companion,
          userName: (rede.me && rede.me.name || appState.currentUser.name || '').split(' ')[0],
          messages: payloadMessages(desabafe.messages)
        })
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'A conexão falhou por um instante.');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const target = $('desabafe-pending').firstElementChild;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        target.textContent = reply;
        box.scrollTop = box.scrollHeight;
      }
      reply = reply.trim() || 'Tô aqui com você.';
      desabafe.messages.push({ role: 'assistant', content: reply });
      saveDesabafe();
      speakCalm(reply);
    } catch (e) {
      // Mensagem não respondida: devolve o texto para a pessoa poder reenviar
      desabafe.messages.pop();
      saveDesabafe();
      input.value = text;
      if (attach) { chatAttach.desabafe = attach; renderChatAttach('desabafe'); }
      showToast(e.message + ' Tente enviar de novo.', 'error');
    } finally {
      desabafeBusy = false;
      $('desabafe-send').disabled = false;
      renderDesabafe();
    }
  };

  window.clearDesabafe = function () {
    if (!desabafe.messages.length) return;
    if (!confirm('Apagar toda esta conversa deste aparelho?')) return;
    stopDesabafeAudio();
    desabafe.messages = [];
    saveDesabafe();
    renderDesabafe();
    showToast('Conversa apagada.', 'info');
  };

  // Entrada por voz (quando o navegador suporta)
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognizer = null;
  window.toggleDesabafeMic = function () {
    if (!SpeechRec) return;
    const btn = $('desabafe-mic-btn');
    if (recognizer) { recognizer.stop(); return; }
    recognizer = new SpeechRec();
    recognizer.lang = 'pt-BR';
    recognizer.interimResults = true;
    recognizer.continuous = false;
    const input = $('desabafe-input');
    const base = input.value ? input.value.trim() + ' ' : '';
    recognizer.onresult = e => {
      input.value = base + Array.from(e.results).map(r => r[0].transcript).join('');
    };
    recognizer.onerror = () => showToast('Não consegui ouvir o microfone.', 'error');
    recognizer.onend = () => { recognizer = null; btn.classList.remove('bg-rose-600', 'animate-live'); };
    btn.classList.add('bg-rose-600', 'animate-live');
    stopDesabafeAudio();
    recognizer.start();
  };

  // Ajusta a altura do campo do desabafo ao digitar
  document.addEventListener('input', e => {
    if (e.target && (e.target.id === 'desabafe-input' || e.target.id === 'assistente-input')) {
      e.target.style.height = 'auto';
      e.target.style.height = Math.min(e.target.scrollHeight, 128) + 'px';
    }
  });

  // ------------------------------------------------------------------------
  // Cards oficiais no feed (lives ativas e produtos do Mercado), ocasionais
  // Aparecem depois do 3º post e depois a cada 6, sempre entre posts, nunca
  // por cima deles. Leem só os dados locais do app (appState).
  // ------------------------------------------------------------------------
  let promoSeed = Math.floor(Math.random() * 100);

  function officialPool() {
    const lives = appState.features.liveStreaming ? (appState.sampleLives || []) : [];
    const products = appState.features.directMarket ? (appState.products || []) : [];
    return { lives, products };
  }

  function officialLiveCard(l) {
    return `
      <aside class="official-card bg-white dark:bg-[#111F19] clean-card border-rose-200 dark:border-rose-900/60 rounded-2xl p-3" aria-label="Live ativa do A PONTE">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-[9px] font-bold uppercase tracking-wider text-rose-600 flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-rose-600 animate-live"></span>Ao vivo no A PONTE</span>
          <button onclick="this.closest('.official-card').remove()" title="Ocultar" class="p-1 -m-1 text-slate-400 hover:text-slate-600"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
        </div>
        <button onclick="switchTab('lives')" class="w-full flex gap-3 text-left">
          <span class="relative w-28 sm:w-36 aspect-video rounded-xl overflow-hidden bg-black shrink-0">
            <video src="${esc(l.videoUrl)}" autoplay loop muted playsinline preload="metadata" class="w-full h-full object-cover pointer-events-none"></video>
            <span class="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/65 text-white text-[9px]">👁️ ${esc(l.viewers)}</span>
          </span>
          <span class="flex-1 min-w-0 flex flex-col justify-between">
            <span>
              <span class="block text-[10px] font-bold text-forest-700 dark:text-gold-400 truncate">${esc(l.streamer)}</span>
              <span class="block text-xs font-semibold leading-snug line-clamp-2">${esc(l.title)}</span>
            </span>
            <span class="self-start mt-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold text-[10px]">Assistir agora</span>
          </span>
        </button>
      </aside>`;
  }

  function officialProductCard(p) {
    return `
      <aside class="official-card bg-white dark:bg-[#111F19] clean-card border-gold-400/50 rounded-2xl p-3" aria-label="Anúncio oficial do A PONTE">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-[9px] font-bold uppercase tracking-wider text-gold-600 dark:text-gold-400 flex items-center gap-1"><i data-lucide="badge-check" class="w-3 h-3"></i>Anúncio oficial A PONTE</span>
          <button onclick="this.closest('.official-card').remove()" title="Ocultar" class="p-1 -m-1 text-slate-400 hover:text-slate-600"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
        </div>
        <div class="flex gap-3">
          <button onclick="switchTab('market')" class="shrink-0"><img src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy" class="w-20 h-20 sm:w-24 sm:h-24 rounded-xl object-cover bg-slate-100"></button>
          <div class="flex-1 min-w-0 flex flex-col justify-between">
            <button onclick="switchTab('market')" class="text-left">
              <span class="block text-[10px] text-slate-400 truncate">${esc(p.category)} • ${esc(p.seller)}</span>
              <span class="block text-xs font-bold leading-snug line-clamp-2">${esc(p.title)}</span>
            </button>
            <div class="flex items-center justify-between gap-2 mt-1.5">
              <span class="font-extrabold text-sm text-forest-700 dark:text-gold-400">${money(p.price)}</span>
              <span class="flex gap-1.5">
                <button onclick="switchTab('market')" class="px-2 py-1 rounded-lg border border-slate-200 dark:border-emerald-900 text-[10px] font-bold text-slate-600 dark:text-slate-300">Ver</button>
                <button onclick="addToCart(${esc(JSON.stringify(String(p.id)))})" class="px-2 py-1 rounded-lg bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-[10px]">+ Carrinho</button>
              </span>
            </div>
          </div>
        </div>
      </aside>`;
  }

  function withOfficialCards(posts) {
    const { lives, products } = officialPool();
    const kinds = [];
    if (lives.length) kinds.push('live');
    if (products.length) kinds.push('product');
    if (!kinds.length) return posts.map(postCard).join('');
    promoSeed++;
    let slot = 0;
    const nextCard = () => {
      const kind = kinds[(slot + promoSeed) % kinds.length];
      const n = promoSeed + slot++;
      return kind === 'live' ? officialLiveCard(lives[n % lives.length]) : officialProductCard(products[n % products.length]);
    };
    let html = '';
    posts.forEach((p, i) => {
      html += postCard(p);
      if (i === 2 || (i > 2 && (i - 2) % 6 === 0)) html += nextCard();
    });
    if (posts.length < 3) html += nextCard();
    return html;
  }

  // ------------------------------------------------------------------------
  // Barra de pesquisa da Rede: pessoas, publicações e Assistente de IA
  // ------------------------------------------------------------------------
  let searchReq = 0;
  let searchTimer;

  function hideRedeSearchPanel() {
    const panel = $('rede-search-panel');
    if (panel) { panel.classList.add('hidden'); panel.innerHTML = ''; }
  }

  window.closeRedeSearch = function () {
    $('rede-search-input').value = '';
    $('rede-search-clear').classList.add('hidden');
    clearTimeout(searchTimer);
    searchReq++;
    showRedeView(rede.view || 'feed');
  };

  window.onRedeSearchInput = function () {
    const q = $('rede-search-input').value.trim();
    $('rede-search-clear').classList.toggle('hidden', !q);
    clearTimeout(searchTimer);
    if (!q) { if (!$('rede-search-panel').classList.contains('hidden')) closeRedeSearch(); return; }
    if (q.length >= 2) searchTimer = setTimeout(() => runRedeSearch(q), 400);
  };

  window.submitRedeSearch = function (event) {
    event.preventDefault();
    clearTimeout(searchTimer);
    const q = $('rede-search-input').value.trim();
    if (!q) return showToast('Digite o que você quer encontrar.', 'info');
    if (q.length < 2) return showToast('Digite pelo menos 2 letras.', 'info');
    runRedeSearch(q);
  };

  window.askAssistantFromSearch = function () {
    const q = $('rede-search-input').value.trim();
    if (!appState.features.aiAssistant) return showToast('Assistente de IA desligado no Painel de Controle.', 'error');
    $('rede-search-input').value = '';
    $('rede-search-clear').classList.add('hidden');
    showRedeView('assistente');
    if (q) askAssistant(q);
    else $('assistente-input').focus();
  };

  async function runRedeSearch(q) {
    const panel = $('rede-search-panel');
    const req = ++searchReq;
    stopVitrine();
    document.querySelectorAll('.rede-view').forEach(el => el.classList.add('hidden'));
    $('rede-disabled-banner').classList.add('hidden');
    panel.classList.remove('hidden');

    const aiOn = appState.features.aiAssistant;
    const socialOn = appState.features.socialNetwork;
    const head = `
      <div class="flex items-center justify-between gap-2 px-1">
        <p class="text-xs text-slate-500 truncate">Resultados para <strong class="text-slate-700 dark:text-slate-200">“${esc(q)}”</strong></p>
        <button onclick="closeRedeSearch()" class="shrink-0 text-[11px] font-bold text-forest-700 dark:text-gold-400 flex items-center gap-1"><i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>Voltar</button>
      </div>
      ${aiOn ? `
      <button onclick="askAssistantFromSearch()" class="w-full text-left bg-gradient-to-r from-forest-700 to-forest-600 text-white rounded-2xl p-3.5 flex items-center gap-3 border border-gold-400/40">
        <span class="w-9 h-9 rounded-full bg-gold-400/20 border border-gold-400/50 flex items-center justify-center shrink-0"><i data-lucide="sparkles" class="w-4 h-4 text-gold-300"></i></span>
        <span class="flex-1 min-w-0">
          <span class="block text-[10px] font-bold uppercase tracking-wider text-gold-300">Perguntar ao Assistente de IA</span>
          <span class="block text-sm font-semibold truncate">${esc(q)}</span>
          <span class="block text-[10px] text-emerald-100/80">Respostas claras, com notícias e informações atualizadas da web.</span>
        </span>
        <i data-lucide="chevron-right" class="w-4 h-4 text-gold-300 shrink-0"></i>
      </button>` : ''}`;

    if (!socialOn) {
      panel.innerHTML = head + emptyState('Busca na Rede desligada', 'A Rede social pessoal está desligada no Painel de Controle.');
      return icons();
    }
    panel.innerHTML = head + loadingState();
    icons();
    try {
      if (!rede.meLoaded) await loadMe();
      const r = await api('/social/search?q=' + encodeURIComponent(q.slice(0, 60)));
      if (req !== searchReq) return;
      const people = r.people.length ? `
        <div class="space-y-2">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">Pessoas</h3>
          <div class="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">${r.people.map(personChip).join('')}</div>
        </div>` : '';
      const posts = r.posts.length ? `
        <div class="space-y-3">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">Publicações</h3>
          <div class="space-y-4">${r.posts.map(postCard).join('')}</div>
        </div>` : '';
      panel.innerHTML = head + (people + posts || emptyState('Nada encontrado na Rede',
        aiOn ? 'Tente outras palavras ou toque acima para perguntar ao Assistente.' : 'Tente buscar com outras palavras.'));
    } catch (e) {
      if (req === searchReq) panel.innerHTML = head + emptyState('Não foi possível pesquisar agora', esc(e.message));
    }
    icons();
  }

  // ------------------------------------------------------------------------
  // Assistente A PONTE — perguntas gerais com busca na web
  // ------------------------------------------------------------------------
  const ASSIST_KEY = 'a_ponte_assistente_v1';
  const assistant = Object.assign(
    { messages: [] },
    (() => { try { return JSON.parse(localStorage.getItem(ASSIST_KEY)) || {}; } catch (e) { return {}; } })()
  );
  if (!Array.isArray(assistant.messages)) assistant.messages = [];
  let assistantBusy = false;
  const ASSIST_SUGGESTIONS = [
    { icon: 'newspaper', text: 'Quais são as principais notícias de hoje no Brasil?' },
    { icon: 'cloud-sun', text: 'Como está a previsão do tempo para esta semana em São Paulo?' },
    { icon: 'lightbulb', text: 'Explique de forma simples o que é inflação.' },
    { icon: 'apple', text: 'Como conservar frutas e verduras por mais tempo?' },
    { icon: 'circle-help', text: 'Como usar a Rede do A PONTE?' }
  ];

  function saveAssistant() {
    assistant.messages = assistant.messages.slice(-40);
    trimThumbs(assistant.messages);
    try { localStorage.setItem(ASSIST_KEY, JSON.stringify(assistant)); } catch (e) { /* armazenamento cheio */ }
  }

  // Markdown simples e seguro: escapa tudo primeiro e só depois aplica negrito, listas e links
  function inlineMd(line) {
    return line
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="underline text-forest-700 dark:text-gold-400">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer" class="underline break-all text-forest-700 dark:text-gold-400">$2</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  }

  function renderMd(text) {
    const lines = esc(text).split('\n');
    let html = '';
    let list = null;
    const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
    for (const raw of lines) {
      const line = raw.trim();
      const ul = line.match(/^[-*•]\s+(.*)$/);
      const ol = line.match(/^\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        const tag = ul ? 'ul' : 'ol';
        if (list !== tag) { closeList(); html += tag === 'ul' ? '<ul class="list-disc pl-5 space-y-1">' : '<ol class="list-decimal pl-5 space-y-1">'; list = tag; }
        html += `<li>${inlineMd((ul || ol)[1])}</li>`;
      } else if (!line) {
        closeList();
      } else {
        closeList();
        const heading = line.match(/^#{1,6}\s+(.*)$/);
        html += heading ? `<p class="font-bold">${inlineMd(heading[1])}</p>` : `<p>${inlineMd(line)}</p>`;
      }
    }
    closeList();
    return html;
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; }
  }

  function sourcesHtml(sources) {
    if (!Array.isArray(sources) || !sources.length) return '';
    return `
      <div class="mt-2.5 pt-2 border-t border-slate-100 dark:border-emerald-950">
        <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1"><i data-lucide="globe" class="w-3 h-3"></i>Fontes consultadas</p>
        <div class="flex flex-wrap gap-1.5">
          ${sources.filter(s => /^https?:\/\//.test(s.url)).map(s => `
            <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.title)}"
              class="max-w-full sm:max-w-[48%] px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 text-[10px] leading-tight hover:border-forest-600 dark:hover:border-gold-400/60">
              <span class="block font-semibold truncate text-slate-700 dark:text-slate-200">${esc(s.title)}</span>
              <span class="block truncate text-slate-400">${esc(hostOf(s.url))}</span>
            </a>`).join('')}
        </div>
      </div>`;
  }

  function assistantBubble(m, i) {
    if (m.role === 'user') {
      return `<div class="flex justify-end"><div class="max-w-[85%] px-3.5 py-2.5 rounded-2xl rounded-br-md bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 text-sm leading-relaxed whitespace-pre-line break-words">${chatImageHtml(m)}${esc(m.content)}</div></div>`;
    }
    return `
      <div class="flex justify-start gap-2">
        <span class="w-7 h-7 rounded-full bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400 flex items-center justify-center shrink-0 mt-0.5"><i data-lucide="sparkles" class="w-3.5 h-3.5"></i></span>
        <div class="max-w-[88%] min-w-0 px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 text-sm leading-relaxed">
          <div class="assist-md space-y-2 break-words">${renderMd(m.content)}</div>
          ${sourcesHtml(m.sources)}
          ${i !== undefined ? `<button onclick="speakText(this.parentElement.querySelector('.assist-md').textContent)" title="Ouvir em voz alta" class="mt-1.5 -mb-1 text-slate-400 hover:text-forest-700 dark:hover:text-gold-400 flex items-center gap-1 text-[10px]"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i>Ouvir</button>` : ''}
        </div>
      </div>`;
  }

  function assistantWelcome() {
    const name = (rede.me && rede.me.name || appState.currentUser.name || '').split(' ')[0];
    return `
      <div class="text-center px-2 pt-2 space-y-1">
        <p class="font-bold text-sm">Olá${name ? ', ' + esc(name) : ''}! Como posso ajudar? 💚</p>
        <p class="text-xs text-slate-500">Pergunte o que quiser. Agora você também pode me mandar uma foto: um print, um produto ou um problema. 📷</p>
      </div>
      <div class="grid sm:grid-cols-2 gap-2 pt-2">
        ${ASSIST_SUGGESTIONS.map(s => `
          <button onclick="askAssistant(${esc(JSON.stringify(s.text))})" class="text-left px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 text-xs flex items-center gap-2 hover:border-forest-600 dark:hover:border-gold-400/50">
            <i data-lucide="${s.icon}" class="w-4 h-4 text-forest-700 dark:text-gold-400 shrink-0"></i><span>${esc(s.text)}</span>
          </button>`).join('')}
      </div>`;
  }

  function renderAssistant() {
    const on = appState.features.aiAssistant;
    $('assistente-disabled').classList.toggle('hidden', on);
    $('assistente-chat-area').classList.toggle('hidden', !on);
    if (assistantBusy) return;
    const box = $('assistente-messages');
    box.innerHTML = assistant.messages.length ? assistant.messages.map(assistantBubble).join('') : assistantWelcome();
    box.scrollTop = box.scrollHeight;
    icons();
  }

  window.sendAssistant = function (event) {
    event.preventDefault();
    if (assistantBusy) return;
    const input = $('assistente-input');
    const text = input.value.trim();
    const attach = chatAttach.assistente;
    if (!text && !attach) return;
    input.value = '';
    input.style.height = '';
    chatAttach.assistente = null;
    renderChatAttach('assistente');
    askAssistant(text, attach);
  };

  window.askAssistant = async function (text, attach) {
    text = String(text || '').trim().slice(0, 2000);
    attach = attach && attach.full ? attach : null;
    if ((!text && !attach) || assistantBusy) return;
    if (!appState.features.aiAssistant) return showToast('Assistente de IA desligado no Painel de Controle.', 'error');
    if (rede.view !== 'assistente' || $('rede-view-assistente').classList.contains('hidden')) showRedeView('assistente');

    assistant.messages.push(withImage({ role: 'user', content: text }, attach));
    saveAssistant();
    const box = $('assistente-messages');
    box.innerHTML = assistant.messages.map(assistantBubble).join('') + `
      <div id="assistente-pending" class="flex justify-start gap-2">
        <span class="w-7 h-7 rounded-full bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400 flex items-center justify-center shrink-0 mt-0.5"><i data-lucide="sparkles" class="w-3.5 h-3.5"></i></span>
        <div class="max-w-[88%] min-w-0 px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 text-sm leading-relaxed">
          <div class="assist-status text-[11px] text-slate-500 flex items-center gap-1.5"><span class="desabafe-typing"><span></span><span></span><span></span></span><span class="assist-status-text">Pensando…</span></div>
          <div class="assist-md space-y-2 break-words"></div>
        </div>
      </div>`;
    box.scrollTop = box.scrollHeight;
    icons();

    assistantBusy = true;
    $('assistente-send').disabled = true;
    let reply = '';
    let sources = [];
    try {
      const res = await fetch('/ponte-api/assistente', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userName: (rede.me && rede.me.name || appState.currentUser.name || '').split(' ')[0],
          messages: payloadMessages(assistant.messages)
        })
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'A conexão falhou por um instante.');
      }
      const pending = $('assistente-pending');
      const status = pending.querySelector('.assist-status');
      const statusText = pending.querySelector('.assist-status-text');
      const md = pending.querySelector('.assist-md');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let failed = null;
      const handle = line => {
        if (!line.trim()) return;
        let ev;
        try { ev = JSON.parse(line); } catch (e) { return; }
        if (ev.t === 'status') { statusText.textContent = ev.v; status.classList.remove('hidden'); }
        if (ev.t === 'text') { reply += ev.v; status.classList.add('hidden'); md.innerHTML = renderMd(reply); }
        if (ev.t === 'reset') { reply = ''; md.innerHTML = ''; }
        if (ev.t === 'sources') sources = ev.v;
        if (ev.t === 'error') failed = ev.v;
        box.scrollTop = box.scrollHeight;
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop();
        parts.forEach(handle);
      }
      handle(buffer);
      reply = reply.trim();
      if (!reply) throw new Error(failed || 'Não recebi uma resposta.');
      if (failed) reply += '\n\n(' + failed + ')';
      assistant.messages.push({ role: 'assistant', content: reply, sources });
      saveAssistant();
    } catch (e) {
      // Pergunta sem resposta: devolve o texto para a pessoa tentar de novo
      assistant.messages.pop();
      saveAssistant();
      $('assistente-input').value = text;
      if (attach) { chatAttach.assistente = attach; renderChatAttach('assistente'); }
      showToast(e.message + ' Tente enviar de novo.', 'error');
    } finally {
      assistantBusy = false;
      $('assistente-send').disabled = false;
      renderAssistant();
    }
  };

  window.clearAssistant = function () {
    if (assistantBusy) return;
    if (!assistant.messages.length) return;
    if (!confirm('Começar uma nova conversa? A conversa atual será apagada deste aparelho.')) return;
    assistant.messages = [];
    saveAssistant();
    renderAssistant();
  };

  // ------------------------------------------------------------------------
  // Integração com o renderAll existente (mudança de nível, recursos, tema...)
  // ------------------------------------------------------------------------
  window.PonteRede = {
    me: () => rede.me,
    // Ferramentas usadas pelas Conversas Privadas (conversas.js)
    api, esc, avatarOf, seal, timeAgo, resizeImage, icons,
    ensureProfile: () => ensureProfile(),
    refresh() {
      // Moderação ou selos mudaram: repinta o Feed principal com os posts já carregados
      if (!$('tab-feed').classList.contains('hidden')) paintMainFeed();
      if ($('tab-rede').classList.contains('hidden')) return;
      if (!$('rede-search-panel').classList.contains('hidden')) return;
      if (rede.view === 'feed') { loadSocialFeed(); loadPeople(); }
      if (rede.view === 'perfil') loadSocialProfile();
    }
  };

  // ------------------------------------------------------------------------
  // Alcance orgânico: Feed principal compartilhado, "Em alta", comentários,
  // compartilhamento com prévia e contagem de visualizações.
  // Antes, o Feed principal guardava os posts só no próprio aparelho; agora
  // tudo vai para o servidor e aparece para todo mundo na hora.
  // ------------------------------------------------------------------------
  function fmtCount(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    return (n / 1000).toFixed(n < 10000 ? 1 : 0).replace('.', ',').replace(',0', '') + ' mil';
  }

  // Cria o perfil da Rede sozinho, com o nome e o @ da conta, para ninguém ficar sem publicar
  async function ensureProfile() {
    if (!rede.meLoaded) await loadMe();
    if (rede.me) return rede.me;
    const u = appState.currentUser || {};
    const avatar = /^https:\/\//.test(u.avatar || '') ? u.avatar : '';
    const base = String(u.username || u.name || '').replace(/^@/, '');
    const attempts = [base, base + Math.floor(100 + Math.random() * 900)];
    let lastErr;
    for (const handle of attempts) {
      try {
        rede.me = await api('/social/me', { method: 'PUT', body: { name: u.name || 'Membro', handle, bio: u.bio || '', avatarUrl: avatar, role: u.role } });
        rede.meLoaded = true;
        syncHeaderAvatar();
        if (window.PonteConta) PonteConta.linkSocial(rede.me);
        return rede.me;
      } catch (e) {
        lastErr = e;
        if (e.status !== 409) break;
      }
    }
    openSocialProfileEditor();
    throw new Error((lastErr && lastErr.message) || 'Crie seu perfil social para publicar.');
  }

  // Visualizações: conta uma vez por sessão quando o post aparece na tela (o próprio autor não conta)
  const SEEN_KEY = 'a_ponte_seen_posts';
  const seenPosts = new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]'));
  const viewQueue = new Set();
  let viewObserver = null;
  let viewTimer = null;

  function flushViews(beacon) {
    clearTimeout(viewTimer);
    if (!viewQueue.size) return;
    const ids = [...viewQueue];
    viewQueue.clear();
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seenPosts].slice(-500)));
    fetch('/ponte-api/social/views', {
      method: 'POST', keepalive: !!beacon,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids })
    }).catch(() => {});
  }

  function trackViews() {
    if (!('IntersectionObserver' in window)) return;
    if (!viewObserver) {
      viewObserver = new IntersectionObserver(entries => {
        entries.forEach(en => {
          if (!en.isIntersecting) return;
          const el = en.target;
          viewObserver.unobserve(el);
          const id = Number(el.dataset.socialPost);
          if (!id || el.dataset.mine === '1' || seenPosts.has(id)) return;
          seenPosts.add(id);
          viewQueue.add(id);
          clearTimeout(viewTimer);
          viewTimer = setTimeout(flushViews, 2500);
        });
      }, { threshold: 0.5 });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushViews(true); });
    }
    document.querySelectorAll('[data-social-post]:not([data-view-tracked])').forEach(el => {
      el.dataset.viewTracked = '1';
      viewObserver.observe(el);
    });
  }

  // --- Comentários ---------------------------------------------------------
  function commentItem(c, postId) {
    const post = rede.postCache.get(postId);
    const canDelete = c.isMine || (post && post.isMine);
    return `
      <div class="flex items-start gap-2 text-xs" data-comment="${c.id}">
        <button onclick="openSocialProfile(${c.author.id})" class="shrink-0"><img src="${avatarOf(c.author.avatarUrl)}" alt="" class="w-6 h-6 rounded-full object-cover"></button>
        <div class="flex-1 min-w-0 bg-slate-50 dark:bg-[#0B1410] px-3 py-1.5 rounded-xl">
          <strong class="text-forest-700 dark:text-gold-400">${esc(c.author.name)}</strong>
          <span class="text-[10px] text-slate-400"> • ${timeAgo(c.createdAt)}</span>
          <p class="whitespace-pre-line break-words">${esc(c.text)}</p>
        </div>
        ${canDelete ? `<button onclick="deleteSocialComment(${postId}, ${c.id}, this)" title="Apagar comentário" class="p-1 text-slate-400 hover:text-rose-600"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>` : ''}
      </div>`;
  }

  function setCount(postId, cls, value) {
    document.querySelectorAll(`[data-social-post="${postId}"] .${cls}`).forEach(el => { el.textContent = fmtCount(value); });
    const p = rede.postCache.get(postId);
    if (p) p[cls === 'js-comments-count' ? 'comments' : 'shares'] = value;
  }

  window.toggleSocialComments = async function (id, btn) {
    const box = btn.closest('article').querySelector('[data-comments-box]');
    if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = loadingState();
    try {
      const list = await api(`/social/posts/${id}/comments`);
      const perm = checkUserPermission('comment');
      box.innerHTML = `
        <div class="space-y-2" data-comments-list>${list.length ? list.map(c => commentItem(c, id)).join('') : '<p class="text-[11px] text-slate-400 italic" data-comments-empty>Seja a primeira pessoa a comentar.</p>'}</div>
        ${perm.allowed
          ? `<form onsubmit="submitSocialComment(event, ${id})" class="flex gap-1.5">
               <input type="text" maxlength="500" placeholder="Escreva um comentário..." required
                 class="flex-1 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 text-xs focus:outline-none">
               <button type="submit" class="px-3 py-1.5 rounded-xl bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-xs">Enviar</button>
             </form>`
          : `<p class="text-[11px] text-slate-400">${esc(perm.reason)}</p>`}`;
    } catch (e) {
      box.innerHTML = `<p class="text-[11px] text-rose-600">${esc(e.message)}</p>`;
    }
    icons();
  };

  window.submitSocialComment = async function (event, id) {
    event.preventDefault();
    const form = event.target;
    const input = form.querySelector('input');
    const text = input.value.trim();
    if (!text) return;
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      await ensureProfile();
      const r = await api(`/social/posts/${id}/comments`, { method: 'POST', body: { text } });
      input.value = '';
      const list = form.parentElement.querySelector('[data-comments-list]');
      const empty = list.querySelector('[data-comments-empty]');
      if (empty) empty.remove();
      list.insertAdjacentHTML('beforeend', commentItem(r.comment, id));
      setCount(id, 'js-comments-count', r.comments);
      icons();
    } catch (e) { showToast(e.message, 'error'); }
    finally { btn.disabled = false; }
  };

  window.deleteSocialComment = async function (postId, commentId, btn) {
    const ok = window.PonteJarvis ? !!(await PonteJarvis.confirmDelete({ what: 'este comentário' })) : confirm('Apagar este comentário?');
    if (!ok) return;
    try {
      await api(`/social/posts/${postId}/comments/${commentId}`, { method: 'DELETE' });
      btn.closest('[data-comment]').remove();
      const p = rede.postCache.get(postId);
      setCount(postId, 'js-comments-count', Math.max(0, ((p && p.comments) || 1) - 1));
    } catch (e) { showToast(e.message, 'error'); }
  };

  // --- Compartilhar --------------------------------------------------------
  const shareLink = id => location.origin + '/ponte-api/social/p/' + id;

  async function countShare(id) {
    try { const r = await api(`/social/posts/${id}/share`, { method: 'POST' }); setCount(id, 'js-shares-count', r.shares); } catch (e) { /* sem rede: só não conta */ }
  }

  function closeShareSheet() {
    const el = $('ponte-share-sheet');
    if (el) el.remove();
  }
  window.closeShareSheet = closeShareSheet;

  window.shareSocialTo = function (id, where) {
    const p = rede.postCache.get(id);
    const url = shareLink(id);
    const text = (p ? p.text.slice(0, 140) : 'Olha isso na A PONTE') + (p && p.text.length > 140 ? '…' : '');
    const e = encodeURIComponent;
    const links = {
      whatsapp: `https://wa.me/?text=${e(text + '\n' + url)}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${e(url)}`,
      telegram: `https://t.me/share/url?url=${e(url)}&text=${e(text)}`,
      x: `https://twitter.com/intent/tweet?url=${e(url)}&text=${e(text)}`
    };
    if (where === 'copy') {
      const done = () => showToast('Link copiado! Cole nos seus grupos, status e stories.', 'success');
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt('Copie o link:', url));
      else prompt('Copie o link:', url);
    } else if (where === 'native') {
      navigator.share({ title: 'A PONTE', text, url }).then(() => countShare(id)).catch(() => {});
      closeShareSheet();
      return;
    } else {
      window.open(links[where], '_blank', 'noopener');
    }
    countShare(id);
    closeShareSheet();
  };

  // Mostra as opções de compartilhamento. Depois de publicar, o título incentiva o primeiro empurrão.
  function openShareSheet(id, afterPublish) {
    closeShareSheet();
    const btn = (where, label, color, icon) => `
      <button onclick="shareSocialTo(${id}, '${where}')" class="flex flex-col items-center gap-1 p-2.5 rounded-xl ${color} text-[11px] font-bold">
        <span class="text-lg leading-none">${icon}</span><span>${label}</span>
      </button>`;
    const html = `
      <div id="ponte-share-sheet" class="fixed inset-0 z-[80] bg-black/50 flex items-end sm:items-center justify-center p-3" onclick="if (event.target === this) closeShareSheet()">
        <div class="w-full max-w-md bg-white dark:bg-[#111F19] rounded-2xl p-4 space-y-3 text-slate-800 dark:text-slate-100">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400">${afterPublish ? '🚀 Publicado! Agora faça decolar' : 'Compartilhar publicação'}</h3>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">${afterPublish
                ? 'Seu post já está no ar para todo mundo e ganhou impulso de largada no 🔥 Em alta pelas próximas 24 horas. Mande para seus grupos e status agora: cada compartilhamento, curtida e comentário faz ele subir mais.'
                : 'O link abre a publicação direto na A PONTE, com foto e texto na prévia. Cada compartilhamento ajuda o post a subir no 🔥 Em alta.'}</p>
            </div>
            <button onclick="closeShareSheet()" class="p-1 text-slate-400">✕</button>
          </div>
          <div class="grid grid-cols-4 gap-2">
            ${btn('whatsapp', 'WhatsApp', 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300', '💬')}
            ${btn('facebook', 'Facebook', 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300', '📘')}
            ${btn('telegram', 'Telegram', 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300', '✈️')}
            ${btn('x', 'X', 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200', '𝕏')}
          </div>
          <div class="grid ${navigator.share ? 'grid-cols-2' : 'grid-cols-1'} gap-2">
            <button onclick="shareSocialTo(${id}, 'copy')" class="py-2.5 rounded-xl border border-slate-200 dark:border-emerald-900 text-xs font-bold">🔗 Copiar link</button>
            ${navigator.share ? `<button onclick="shareSocialTo(${id}, 'native')" class="py-2.5 rounded-xl bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 text-xs font-bold">Mais opções…</button>` : ''}
          </div>
        </div>
      </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
  }

  window.shareSocialPost = function (id) { openShareSheet(id, false); };

  // --- Feed principal (aba Feed) -------------------------------------------
  const mainFeed = { scope: 'trending', posts: null, pinned: null, pinnedLabel: '', at: 0, req: 0, file: null, posting: false };
  const PENDING_POST_KEY = 'a_ponte_open_post';

  function renderMainScopes() {
    document.querySelectorAll('.main-scope-btn').forEach(b => {
      const on = b.dataset.mainScope === mainFeed.scope;
      b.className = 'main-scope-btn px-3 py-1 rounded-full border ' + (on
        ? 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 border-forest-700 dark:border-gold-400'
        : 'border-slate-200 dark:border-emerald-900 text-slate-500 dark:text-slate-400');
    });
  }

  function paintMainFeed() {
    const list = $('feed-posts-container');
    if (!list || !mainFeed.posts) return;
    let html = '';
    let posts = mainFeed.posts;
    if (mainFeed.pinned) {
      html += `<div class="px-1 text-[11px] font-bold text-forest-700 dark:text-gold-400">${esc(mainFeed.pinnedLabel)}</div>` + postCard(mainFeed.pinned);
      posts = posts.filter(p => p.id !== mainFeed.pinned.id);
    }
    if (posts.length) html += withOfficialCards(posts);
    else if (!mainFeed.pinned) {
      html += mainFeed.scope === 'following'
        ? emptyState('Nada por aqui ainda', 'Siga pessoas na Rede para ver os posts delas aqui.')
        : emptyState('O Feed está começando', 'Publique o primeiro post: ele aparece para todo mundo na hora.');
    }
    list.innerHTML = html;
    icons();
  }

  async function loadMainFeed() {
    const list = $('feed-posts-container');
    const req = ++mainFeed.req;
    mainFeed.at = Date.now();
    if (!mainFeed.posts) list.innerHTML = loadingState();
    try {
      if (!rede.meLoaded) await loadMe();
      if (mainFeed.scope === 'following' && !rede.me) { mainFeed.posts = []; return paintMainFeed(); }
      const posts = await api('/social/feed?scope=' + mainFeed.scope);
      if (req !== mainFeed.req) return;
      mainFeed.posts = posts;
      paintMainFeed();
    } catch (e) {
      if (req !== mainFeed.req) return;
      mainFeed.at = 0;
      if (!mainFeed.posts) { list.innerHTML = emptyState('Não foi possível carregar o Feed', 'Verifique sua conexão e toque em atualizar.'); icons(); }
    }
  }

  window.setMainFeedScope = function (scope) {
    if (scope === 'following' && !rede.me) return showToast('Siga pessoas na Rede para montar este feed.', 'info');
    mainFeed.scope = scope;
    mainFeed.posts = null;
    mainFeed.pinned = null;
    renderMainScopes();
    loadMainFeed();
  };

  // Substitui o Feed local (que ficava só no aparelho) pelo Feed compartilhado
  renderFeed = function (force) {
    const card = $('create-post-card');
    const notice = $('feed-disabled-notice');
    const reason = $('feed-disabled-reason');
    const perm = checkUserPermission('publish');
    if (!appState.features.postPublishing) {
      card.classList.add('hidden'); notice.classList.remove('hidden');
      reason.textContent = 'A publicação de posts está desligada no Painel de Controle.';
    } else if (!perm.allowed) {
      card.classList.add('hidden'); notice.classList.remove('hidden');
      reason.textContent = perm.reason;
    } else {
      card.classList.remove('hidden'); notice.classList.add('hidden');
    }
    renderMainScopes();
    const visible = !$('tab-feed').classList.contains('hidden');
    // Recarrega quando pedido, na primeira vez ou a cada 45 s; fora isso, mantém a lista (vídeos e comentários abertos)
    if (force === true || (visible && Date.now() - mainFeed.at > 45000)) loadMainFeed();
  };

  document.addEventListener('ponte:tab', e => { if (e.detail === 'feed') renderFeed(); });

  handlePostMediaSelect = function (event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(file.name);
    if (!isVideo && !file.type.startsWith('image/')) return showToast('Escolha uma foto ou vídeo.', 'error');
    if (isVideo && file.size > 30 * 1024 * 1024) return showToast('O vídeo passa de 30 MB. Grave um vídeo mais curto (até uns 60 segundos).', 'error');
    if (pendingPostMedia.url && pendingPostMedia.url.startsWith('blob:')) URL.revokeObjectURL(pendingPostMedia.url);
    mainFeed.file = file;
    pendingPostMedia = { url: URL.createObjectURL(file), type: isVideo ? 'video' : 'image' };
    $('post-media-preview-box').classList.remove('hidden');
    $('post-preview-img').classList.toggle('hidden', isVideo);
    $('post-preview-video').classList.toggle('hidden', !isVideo);
    if (isVideo) $('post-preview-video').src = pendingPostMedia.url;
    else $('post-preview-img').src = pendingPostMedia.url;
  };

  const originalClearPreview = clearPostMediaPreview;
  clearPostMediaPreview = function () {
    if (pendingPostMedia.url && pendingPostMedia.url.startsWith('blob:')) URL.revokeObjectURL(pendingPostMedia.url);
    mainFeed.file = null;
    originalClearPreview.apply(this, arguments);
  };

  function videoType(file) {
    if (['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type)) return file.type;
    if (/\.mov$/i.test(file.name)) return 'video/quicktime';
    if (/\.webm$/i.test(file.name)) return 'video/webm';
    if (/\.mp4$/i.test(file.name) || !file.type) return 'video/mp4';
    return '';
  }

  async function uploadPostMedia(file) {
    if (file.type.startsWith('image/')) return uploadImage(file, 1280);
    const type = videoType(file);
    if (!type) throw new Error('Formato de vídeo não aceito. Use MP4, MOV ou WebM.');
    const { url } = await api('/social/upload', { method: 'POST', raw: file, contentType: type });
    return url;
  }

  // Coloca o post recém-publicado no topo do Feed e abre o compartilhamento
  function showPublished(post, label) {
    mainFeed.pinned = post;
    mainFeed.pinnedLabel = label;
    if (mainFeed.scope === 'following') mainFeed.scope = 'trending';
    switchTab('feed');
    renderMainScopes();
    if (mainFeed.posts) paintMainFeed();
    loadMainFeed();
    setTimeout(() => openShareSheet(post.id, true), 500);
  }

  submitNewPost = async function (event) {
    event.preventDefault();
    if (mainFeed.posting) return;
    if (!appState.features.postPublishing) return showToast('Publicação de posts está desligada.', 'error');
    const perm = checkUserPermission('publish');
    if (!perm.allowed) return showToast(perm.reason, 'error');
    const text = $('new-post-text').value.trim();
    if (!text) return showToast('Escreva algo para publicar.', 'error');

    const btn = $('post-submit-btn');
    mainFeed.posting = true; btn.disabled = true; btn.textContent = 'Publicando...';
    try {
      await ensureProfile();
      let imageUrl = null;
      if (mainFeed.file && appState.features.mediaUpload) {
        btn.textContent = mainFeed.file.type.startsWith('image/') ? 'Enviando foto...' : 'Enviando vídeo...';
        imageUrl = await uploadPostMedia(mainFeed.file);
      }
      btn.textContent = 'Publicando...';
      const post = await api('/social/posts', { method: 'POST', body: { text, imageUrl } });
      $('new-post-text').value = '';
      clearPostMediaPreview();
      closeModal('modal-create-post');
      showToast('Publicado! Seu post já aparece para todo mundo.', 'success');
      showPublished(post, '✅ Publicado agora: impulso de 24 h ativo no 🔥 Em alta');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      mainFeed.posting = false; btn.disabled = false; btn.textContent = 'Publicar no Feed';
    }
  };

  // Foto tirada na Live também vai para o Feed compartilhado
  captureLivePhotoToFeed = async function () {
    const video = $('local-live-video');
    const canvas = $('live-capture-canvas');
    if (!video.videoWidth) return showToast('Aguarde a câmera carregar.', 'error');
    const perm = checkUserPermission('publish');
    if (!perm.allowed) return showToast(perm.reason, 'error');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    try {
      showToast('Publicando a foto da Live...', 'info');
      await ensureProfile();
      const imageUrl = await uploadImage(canvas.toDataURL('image/jpeg', 0.9), 1280);
      const post = await api('/social/posts', { method: 'POST', body: { text: 'Registro capturado ao vivo direto da câmera na A PONTE!', imageUrl } });
      stopRealLiveStream(false);
      showToast('Foto da Live publicada no Feed!', 'success');
      showPublished(post, '✅ Foto da Live publicada: impulso de 24 h ativo');
    } catch (e) { showToast(e.message, 'error'); }
  };

  // Link compartilhado (/?post=123): abre a publicação no topo do Feed, mesmo depois de entrar na conta
  async function openSharedPost() {
    const fromUrl = new URLSearchParams(location.search).get('post');
    if (fromUrl) {
      sessionStorage.setItem(PENDING_POST_KEY, fromUrl);
      const clean = new URL(location.href);
      clean.searchParams.delete('post');
      history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
    }
    const id = Number(sessionStorage.getItem(PENDING_POST_KEY));
    if (!id) return;
    if (document.body.classList.contains('ponte-locked')) return setTimeout(openSharedPost, 1500);
    sessionStorage.removeItem(PENDING_POST_KEY);
    try {
      mainFeed.pinned = await api('/social/posts/' + id);
      mainFeed.pinnedLabel = '🔗 Publicação compartilhada com você';
      switchTab('feed');
      if (mainFeed.posts) paintMainFeed();
      loadMainFeed();
    } catch (e) { showToast(e.message, 'info'); }
  }

  window.addEventListener('DOMContentLoaded', openSharedPost);

  const originalRenderAll = renderAll;
  renderAll = function () {
    originalRenderAll.apply(this, arguments);
    syncHeaderAvatar();
    syncRoleWithAccount();
    const visible = !$('tab-rede').classList.contains('hidden');
    if (!visible) return;
    applyRedeFeatureState();
    if (rede.view === 'feed') renderComposer();
    if (rede.view === 'desabafe') renderDesabafe();
    if (rede.view === 'vitrine' && $('rede-search-panel').classList.contains('hidden')) renderVitrine();
    if (rede.view === 'assistente') renderAssistant();
  };

  window.addEventListener('DOMContentLoaded', () => {
    loadMe();
    if (window.speechSynthesis) speechSynthesis.getVoices();
  });
})();
