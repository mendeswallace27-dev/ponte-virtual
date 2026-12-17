/* ==========================================================================
   A PONTE — Contas, Verificação, Selos e Moderação sem exclusão
   - Cadastro → Entrar → Acessar a plataforma (sessão salva no aparelho)
   - Verificação OBRIGATÓRIA para vender / OPCIONAL para usuários (R$ 19,90 • 40 dias)
   - Selo diferenciado do Criador do A PONTE (Conta Oficial)
   - Moderação: oculta só a foto/vídeo do público; quem postou continua vendo
   Conecta-se à lógica existente (appState, renderAll, switchTab, showToast...).
   ========================================================================== */
(function () {
  'use strict';

  const API = '/ponte-api';
  const SESSION_KEY = 'a_ponte_session_v1';
  const ACCOUNT_KEY = 'a_ponte_account_v1';
  const SOCIAL_TOKEN_KEY = 'a_ponte_social_token';
  const CREATOR_HANDLES = ['@wmqueiroz'];
  const OLD_DEMO_AVATAR = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80';
  const GENERIC_AVATAR = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#1B4332"/><circle cx="32" cy="25" r="11" fill="#D4AF37"/><path d="M12 56c3-11 11-17 20-17s17 6 20 17" fill="#D4AF37"/></svg>'
  );

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = () => window.lucide && lucide.createIcons();
  const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '');
  const daysLeft = iso => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000));
  const readJSON = key => { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } };

  const state = {
    account: readJSON(ACCOUNT_KEY),
    badges: [],
    hidden: new Set(),
    hiddenList: [],
    verifScope: 'pending',
    payMethod: 'pix',
    adminLoaded: false
  };

  // ------------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------------
  async function call(path, { method = 'GET', body } = {}) {
    const headers = {};
    const token = localStorage.getItem(SESSION_KEY);
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Não foi possível concluir. Tente novamente.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function deviceSocialToken() {
    let t = localStorage.getItem(SOCIAL_TOKEN_KEY);
    if (!t) {
      const rnd = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
      t = rnd() + rnd();
      localStorage.setItem(SOCIAL_TOKEN_KEY, t);
    }
    return t;
  }

  // ------------------------------------------------------------------------
  // Sessão e conta
  // ------------------------------------------------------------------------
  function slugHandle(name) {
    const base = String(name || 'membro').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');
    return '@' + (base || 'membro').slice(0, 28);
  }

  function sellerActive(acc = state.account) {
    return !!(acc && acc.verification && acc.verification.seller.status === 'active');
  }

  // Espelha a conta real no estado do app (perfil, nível de acesso, selo)
  function applyAccount(acc) {
    if (!acc || typeof appState === 'undefined') return;
    const u = appState.currentUser;
    if (u.accountId !== acc.id) {
      u.accountId = acc.id;
      u.name = acc.name;
      u.username = acc.socialHandle || slugHandle(acc.name);
      u.bio = '';
      if (!u.avatar || u.avatar === OLD_DEMO_AVATAR) u.avatar = GENERIC_AVATAR;
      u.active = true;
      u.roleChoice = null;
    }
    u.email = acc.email;
    delete u.password; // a senha agora fica protegida no servidor
    if (acc.role === 'admin') {
      u.role = ['admin', 'verified', 'user'].includes(u.roleChoice) ? u.roleChoice : 'admin';
    } else {
      u.role = sellerActive(acc) ? (u.roleChoice === 'user' ? 'user' : 'verified') : 'user';
    }
    if (Array.isArray(appState.users) && !appState.users.some(x => x.accountId === acc.id)) {
      appState.users.unshift({ id: 'acc' + acc.id, accountId: acc.id, name: acc.name, username: u.username, role: acc.role === 'admin' ? 'admin' : 'user', status: 'approved' });
    }
    saveState();
  }

  function storeAccount(acc) {
    state.account = acc;
    try { localStorage.setItem(ACCOUNT_KEY, JSON.stringify(acc)); } catch (e) { /* cheio */ }
    applyAccount(acc);
  }

  function unlock() {
    $('welcome-overlay').classList.add('hidden');
    document.body.classList.remove('ponte-locked');
  }

  function lock() {
    $('welcome-overlay').classList.remove('hidden');
    document.body.classList.add('ponte-locked');
    showAuthStep('choice');
  }

  function clearSession() {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(ACCOUNT_KEY);
    state.account = null;
  }

  function formError(id, msg) {
    const el = $(id);
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  async function finishAuth(data) {
    localStorage.setItem(SESSION_KEY, data.token);
    const previousSocial = localStorage.getItem(SOCIAL_TOKEN_KEY);
    storeAccount(data.account);
    // O perfil social acompanha a conta em qualquer aparelho
    if (data.socialToken && data.socialToken !== previousSocial) {
      localStorage.setItem(SOCIAL_TOKEN_KEY, data.socialToken);
      location.reload();
      return;
    }
    unlock();
    switchTab('feed');
    renderAll();
    refreshPublicData();
  }

  window.submitLogin = async function (event) {
    event.preventDefault();
    const btn = $('login-submit');
    formError('login-error', '');
    btn.disabled = true; btn.textContent = 'Entrando...';
    try {
      const data = await call('/auth/login', {
        method: 'POST',
        body: { email: $('login-email').value, password: $('login-pass').value, socialToken: deviceSocialToken() }
      });
      $('login-pass').value = '';
      await finishAuth(data);
      showToast(`Bem-vindo(a) de volta, ${data.account.name.split(' ')[0]}!`, 'success');
    } catch (e) {
      formError('login-error', e.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Entrar';
    }
  };

  window.submitRegister = async function (event) {
    event.preventDefault();
    if (appState.features.userRegistration === false) return formError('register-error', 'O cadastro está fechado no momento.');
    const btn = $('register-submit');
    formError('register-error', '');
    btn.disabled = true; btn.textContent = 'Cadastrando...';
    try {
      const data = await call('/auth/register', {
        method: 'POST',
        body: { name: $('reg-name').value, email: $('reg-email').value, password: $('reg-pass').value, socialToken: deviceSocialToken() }
      });
      event.target.reset();
      await finishAuth(data);
      showToast(`Cadastro concluído! Bem-vindo(a), ${data.account.name.split(' ')[0]}.`, 'success');
    } catch (e) {
      formError('register-error', e.message);
      if (e.status === 409) $('login-email').value = $('reg-email').value;
    } finally {
      btn.disabled = false; btn.textContent = 'Cadastrar e Entrar';
    }
  };

  window.logoutAccount = async function () {
    if (!confirm('Sair da sua conta neste aparelho?')) return;
    try { await call('/auth/logout', { method: 'POST' }); } catch (e) { /* sai mesmo offline */ }
    clearSession();
    // Próxima pessoa neste aparelho começa com um perfil social novo
    localStorage.removeItem(SOCIAL_TOKEN_KEY);
    location.reload();
  };

  // Senha protegida no servidor
  window.changeUserPassword = async function (event) {
    event.preventDefault();
    const cur = $('pwd-current').value;
    const nxt = $('pwd-new').value;
    if (nxt !== $('pwd-confirm').value) return showToast('As novas senhas não coincidem.', 'error');
    try {
      await call('/auth/password', { method: 'POST', body: { current: cur, next: nxt } });
      event.target.reset();
      showToast('Senha alterada com sucesso!', 'success');
    } catch (e) { showToast(e.message, 'error'); }
  };

  async function refreshAccount() {
    if (!localStorage.getItem(SESSION_KEY)) return;
    try {
      const { account } = await call('/auth/me');
      storeAccount(account);
      unlock();
      renderAll();
    } catch (e) {
      if (e.status === 401) {
        clearSession();
        lock();
        showToast('Sua sessão expirou. Entre novamente.', 'info');
      }
      // Sem internet: mantém a pessoa logada com os dados salvos
    }
  }

  // Vincula o perfil social da Rede à conta (para exibir os selos na Rede)
  let linking = false;
  async function linkSocial(me) {
    const acc = state.account;
    if (!acc || !me || linking) return;
    if (acc.socialProfileId === me.id && acc.socialHandle === me.handle) return;
    linking = true;
    try {
      const { account } = await call('/account', { method: 'PUT', body: { socialProfileId: me.id, socialHandle: me.handle, socialToken: deviceSocialToken() } });
      storeAccount(account);
      await loadBadges();
      if (window.PonteRede) PonteRede.refresh();
    } catch (e) { /* tenta de novo na próxima vez */ }
    linking = false;
  }

  // ------------------------------------------------------------------------
  // Nível de acesso
  // ------------------------------------------------------------------------
  window.selectAccessRole = function (role) {
    const acc = state.account;
    const u = appState.currentUser;
    if (!acc) return changeCurrentUserRole(role);
    if (acc.role === 'admin') {
      u.roleChoice = role;
      changeCurrentUserRole(role);
      const names = { admin: 'Administrador', verified: 'Produtor / Vendedor Verificado', user: 'Usuário Comum' };
      return showToast(`Nível de acesso: ${names[role]}.`, 'success');
    }
    if (role === 'admin') return showToast('O nível Administrador é exclusivo da administração do A PONTE.', 'info');
    if (role === 'verified' && !sellerActive(acc)) {
      showToast('Verificação necessária para vender.', 'info');
      return openVerification('seller');
    }
    u.roleChoice = role;
    changeCurrentUserRole(role);
    showToast(role === 'verified' ? 'Nível: Vendedor Verificado.' : 'Nível: Usuário Comum.', 'success');
  };

  // ------------------------------------------------------------------------
  // Selos (criador, vendedor verificado, usuário verificado)
  // ------------------------------------------------------------------------
  async function loadBadges() {
    try { state.badges = await call('/badges'); } catch (e) { /* mantém os selos anteriores */ }
  }

  function badgeFor(id, handle) {
    if (handle && CREATOR_HANDLES.includes(String(handle).toLowerCase())) return 'creator';
    const acc = state.account;
    const me = window.PonteRede && PonteRede.me();
    if (acc && me && id != null && me.id === id) {
      if (acc.isCreator) return 'creator';
      if (sellerActive(acc)) return 'seller';
      if (acc.verification.user.status === 'active') return 'user';
    }
    const hit = state.badges.find(b => id != null && b.socialProfileId === id);
    return hit ? hit.badge : '';
  }

  function sealFor(kind, size) {
    const xs = size === 'xs';
    if (kind === 'creator') {
      return xs
        ? `<span title="Criador do A PONTE • Conta Oficial" class="ponte-seal-creator inline-flex items-center justify-center w-4 h-4 rounded-full shrink-0"><i data-lucide="crown" class="w-2.5 h-2.5"></i></span>`
        : `<span title="Criador do A PONTE • Conta Oficial" class="ponte-seal-creator inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide shrink-0"><i data-lucide="crown" class="w-3 h-3"></i>Fundador</span>`;
    }
    if (kind === 'seller') {
      return xs
        ? `<span title="Vendedor Verificado" class="inline-flex text-emerald-600 dark:text-emerald-400 shrink-0"><i data-lucide="badge-check" class="w-3.5 h-3.5"></i></span>`
        : `<span title="Vendedor Verificado" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-600 text-white shrink-0"><i data-lucide="badge-check" class="w-3 h-3"></i>Vendedor Verificado</span>`;
    }
    if (kind === 'user') {
      return xs
        ? `<span title="Usuário Verificado" class="inline-flex text-sky-600 dark:text-sky-400 shrink-0"><i data-lucide="circle-check" class="w-3.5 h-3.5"></i></span>`
        : `<span title="Usuário Verificado" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-semibold border border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-300 shrink-0"><i data-lucide="circle-check" class="w-3 h-3"></i>Usuário Verificado</span>`;
    }
    return '';
  }

  const officialLine = `<p class="text-[11px] font-bold text-gold-600 dark:text-gold-300 flex items-center gap-1 mt-0.5"><i data-lucide="shield-check" class="w-3.5 h-3.5"></i>Criador do A PONTE • Conta Oficial</p>`;

  // ------------------------------------------------------------------------
  // Moderação sem exclusão: oculta só a mídia do público
  // ------------------------------------------------------------------------
  async function loadHidden() {
    try {
      state.hiddenList = await call('/moderation/hidden');
      state.hidden = new Set(state.hiddenList.map(h => `${h.target}:${h.postId}`));
    } catch (e) { /* mantém a lista anterior */ }
  }

  function hiddenMediaHtml(rawMedia, { isOwner, isAdmin, target, postId }) {
    const restore = isAdmin
      ? `<button onclick="PonteConta.unhideMedia('${target}', '${esc(postId)}')" class="mt-2 px-2.5 py-1 rounded-lg bg-white dark:bg-[#111F19] border border-slate-200 dark:border-emerald-900 text-[10px] font-bold text-forest-700 dark:text-gold-400">Mostrar de novo para o público</button>`
      : '';
    if (isOwner) {
      return `${rawMedia}
        <div class="mt-1.5 px-2.5 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[10px] text-amber-800 dark:text-amber-200">
          <span class="inline-flex items-center gap-1 font-bold"><i data-lucide="eye-off" class="w-3 h-3"></i>Oculta para o público</span>
          — esta mídia descumpre as diretrizes de conteúdo. Só você consegue vê-la. Sua conta continua normal.
          ${restore}
        </div>`;
    }
    return `
      <div class="mt-3 rounded-xl bg-slate-100 dark:bg-[#0B1410] border border-dashed border-slate-300 dark:border-emerald-900 p-5 text-center text-[11px] text-slate-500 dark:text-slate-400">
        <i data-lucide="eye-off" class="w-5 h-5 mx-auto mb-1"></i>
        Foto ou vídeo oculto por descumprir as <button onclick="openGuidelines()" class="underline font-semibold">diretrizes de conteúdo</button>.
        ${restore}
      </div>`;
  }

  function rerenderModeration() {
    renderFeed();
    renderAdminPanel();
    renderAdminExtras();
    if (window.PonteRede) PonteRede.refresh();
  }

  async function setHidden(target, postId, hide) {
    if (hide && !(await (window.PonteJarvis
      ? PonteJarvis.ask({ type: 'warn', title: 'Moderação', text: `Vou ocultar esta foto ou vídeo do público, ${PonteJarvis.boss()}. Quem postou continua vendo, a conta não é afetada e você pode mostrar de novo quando quiser. Posso ocultar?`, actions: [{ key: 'ok', label: 'Ocultar do público', style: 'primary' }] })
      : Promise.resolve(confirm('Ocultar esta foto/vídeo do público?\nQuem postou continuará vendo, e a conta não é afetada.'))))) return;
    try {
      await call('/admin/moderation/' + (hide ? 'hide' : 'unhide'), { method: 'POST', body: { target, postId: String(postId) } });
      await loadHidden();
      rerenderModeration();
      showToast(hide ? 'Mídia ocultada do público.' : 'Mídia visível novamente.', 'success');
    } catch (e) { showToast(e.message, 'error'); }
  }

  window.openGuidelines = function () {
    $('modal-guidelines').classList.remove('hidden');
    icons();
  };

  // ------------------------------------------------------------------------
  // Verificação + pagamento (R$ 19,90 • 40 dias)
  // ------------------------------------------------------------------------
  const KIND_LABEL = { seller: 'Vendedor Verificado', user: 'Usuário Verificado' };
  const STATUS_CHIP = {
    none: ['Não verificado', 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'],
    pending: ['Em análise', 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'],
    active: ['Ativa', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'],
    expired: ['Expirada', 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'],
    rejected: ['Não aprovada', 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300']
  };

  function kindStatus(kind) {
    const acc = state.account;
    return (acc && acc.verification && acc.verification[kind]) || { status: 'none', pending: false };
  }

  function openVerification(kind) {
    const acc = state.account;
    if (!acc) return showToast('Entre na sua conta para solicitar a verificação.', 'info');
    const form = $('verification-form');
    form.reset();
    form.querySelectorAll('input[name="vkind"]').forEach(r => { r.checked = r.value === kind; });
    $('verif-fullname').value = acc.name || '';
    $('verif-email').value = '';
    formError('verif-error', '');
    setPayMethod('pix');
    renderVerifKind();
    verifStep(1, true);
    $('modal-verification').classList.remove('hidden');
    icons();
  }

  function selectedKind() {
    const r = document.querySelector('#verification-form input[name="vkind"]:checked');
    return r ? r.value : '';
  }

  function renderVerifKind() {
    const kind = selectedKind();
    document.querySelectorAll('.vkind-option').forEach(l => {
      const on = l.querySelector('input').checked;
      l.className = 'vkind-option flex items-start gap-3 p-3 rounded-2xl border cursor-pointer transition ' +
        (on ? 'border-forest-600 dark:border-gold-400 bg-forest-50 dark:bg-emerald-950/50 ring-2 ring-forest-600/20 dark:ring-gold-400/30' : 'border-slate-200 dark:border-emerald-950');
    });
    $('verif-kind-label').textContent = KIND_LABEL[kind] || 'Verificação';
  }

  function verifStep(n, skipValidation) {
    if (!skipValidation) {
      if (n >= 2 && !selectedKind()) return showToast('Escolha o tipo de verificação.', 'error');
      if (n >= 2) {
        const st = kindStatus(selectedKind());
        if (st.pending) return showToast('Você já tem um pedido em análise para este selo.', 'info');
      }
      if (n === 3) {
        const acc = state.account;
        if ($('verif-fullname').value.trim().length < 3) return showToast('Informe seu nome completo.', 'error');
        if ($('verif-email').value.trim().toLowerCase() !== String(acc.email).toLowerCase()) return showToast('O e-mail não confere com o e-mail da sua conta.', 'error');
        if (!$('verif-truth').checked) return showToast('Confirme que as informações são verdadeiras.', 'error');
      }
    }
    document.querySelectorAll('[data-vstep]').forEach(el => el.classList.toggle('hidden', Number(el.dataset.vstep) !== n));
    document.querySelectorAll('.vstep-dot').forEach(el => {
      const k = Number(el.dataset.vstepDot);
      el.className = 'vstep-dot px-2 py-1.5 rounded-lg text-center ' + (k === n
        ? 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900'
        : k < n ? 'bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400' : 'bg-slate-100 dark:bg-[#0B1410] text-slate-400');
    });
    icons();
  }

  function setPayMethod(m) {
    state.payMethod = m;
    document.querySelectorAll('.paymethod-btn').forEach(b => {
      const on = b.dataset.paymethod === m;
      b.className = 'paymethod-btn py-2 rounded-lg ' + (on ? 'bg-white dark:bg-[#111F19] text-forest-700 dark:text-gold-400 shadow-sm' : 'text-slate-500 dark:text-slate-400');
    });
    $('verif-pay-hint').innerHTML = m === 'mercadopago'
      ? 'No app do <strong>Mercado Pago</strong>, toque em <strong>Pix → Pagar com QR Code</strong> e escaneie, ou use o Pix Copia e Cola.'
      : 'Abra o app do seu banco, escolha <strong>Pix → Ler QR Code</strong> e escaneie, ou use o Pix Copia e Cola.';
  }

  async function submitVerification(event) {
    event.preventDefault();
    formError('verif-error', '');
    if (!$('verif-paid').checked) return formError('verif-error', 'Marque "Já fiz o pagamento" depois de pagar os R$ 19,90.');
    const btn = $('verif-submit');
    btn.disabled = true; btn.textContent = 'Enviando...';
    try {
      const { account } = await call('/verifications', {
        method: 'POST',
        body: {
          kind: selectedKind(),
          fullName: $('verif-fullname').value,
          emailConfirm: $('verif-email').value,
          phone: $('verif-phone').value,
          paymentMethod: state.payMethod,
          paymentReference: $('verif-payref').value,
          paid: true
        }
      });
      storeAccount(account);
      closeModal('modal-verification');
      renderAll();
      showToast('Solicitação enviada! Assim que o pagamento for confirmado, seu selo é liberado por 40 dias.', 'success');
    } catch (e) {
      formError('verif-error', e.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Enviar solicitação';
    }
  }

  async function copyText(id, msg) {
    const text = $(id).textContent.trim();
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (err) { /* ignore */ }
      ta.remove();
    }
    showToast(msg, 'success');
  }

  function statusLine(kind) {
    const st = kindStatus(kind);
    const [label, cls] = STATUS_CHIP[st.status] || STATUS_CHIP.none;
    const extra = st.status === 'active' && st.expiresAt
      ? `<span class="block text-[10px] text-slate-500 mt-0.5">Válida até ${fmtDate(st.expiresAt)} • ${daysLeft(st.expiresAt)} dia(s) restantes</span>`
      : st.status === 'pending' ? `<span class="block text-[10px] text-slate-500 mt-0.5">Aguardando a confirmação do pagamento.</span>`
      : st.status === 'expired' ? `<span class="block text-[10px] text-slate-500 mt-0.5">Renove para manter o selo (R$ 19,90 • 40 dias).</span>` : '';
    return { st, chip: `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${cls}">${label}</span>`, extra };
  }

  function renderVerificationCard() {
    const box = $('verification-card');
    const acc = state.account;
    if (!box) return;
    if (!acc) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');

    if (acc.isCreator) {
      box.innerHTML = `
        <div class="flex items-center gap-3">
          <span class="ponte-seal-creator w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"><i data-lucide="crown" class="w-5 h-5"></i></span>
          <div class="min-w-0">
            <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400">Perfil Verificado do Criador</h3>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">Selo de fundador ativo e permanente. Ele aparece em destaque no seu perfil e nos seus posts, para ninguém se passar por você.</p>
          </div>
        </div>`;
      return icons();
    }

    const seller = statusLine('seller');
    const user = statusLine('user');
    const isAdmin = acc.role === 'admin';
    const sellerBtn = seller.st.pending ? '' : `<button onclick="PonteConta.openVerification('seller')" class="px-3 py-1.5 rounded-xl ${seller.st.status === 'active' ? 'border border-forest-700 dark:border-gold-400 text-forest-700 dark:text-gold-400' : 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900'} font-bold text-[11px] shrink-0">${seller.st.status === 'active' ? 'Renovar' : 'Verificar para vender'}</button>`;
    const userBtn = user.st.pending ? '' : `<button onclick="PonteConta.openVerification('user')" class="px-3 py-1.5 rounded-xl border border-forest-700 dark:border-gold-400 text-forest-700 dark:text-gold-400 font-bold text-[11px] shrink-0">${user.st.status === 'active' ? 'Renovar' : 'Solicitar Verificação'}</button>`;

    box.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="badge-check" class="w-4 h-4"></i>Verificação</h3>
          <p class="text-[11px] text-slate-500 dark:text-slate-400">R$ 19,90 • válida por 40 dias • Pix ou Mercado Pago</p>
        </div>
      </div>
      <div class="p-3 rounded-2xl border ${seller.st.status === 'active' ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30' : 'border-slate-200 dark:border-emerald-950'} flex items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-xs font-bold flex items-center gap-1.5 flex-wrap"><i data-lucide="store" class="w-3.5 h-3.5"></i>Vendedor Verificado ${seller.chip}</p>
          <p class="text-[10px] text-slate-500 mt-0.5">${isAdmin ? 'Administradores já podem vender. O selo é opcional para você.' : 'Obrigatória para publicar produtos, lojas e lives comerciais.'}</p>
          ${seller.extra}
        </div>
        ${sellerBtn}
      </div>
      <div class="p-3 rounded-2xl border ${user.st.status === 'active' ? 'border-sky-300 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/30' : 'border-slate-200 dark:border-emerald-950'} flex items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-xs font-bold flex items-center gap-1.5 flex-wrap"><i data-lucide="circle-check" class="w-3.5 h-3.5"></i>Usuário Verificado ${user.chip}</p>
          <p class="text-[10px] text-slate-500 mt-0.5">Opcional. Selo simples, confirmado pelo seu e-mail.</p>
          ${user.extra}
        </div>
        ${userBtn}
      </div>`;
    icons();
  }

  function renderSellBanners() {
    const needs = checkUserPermission('sell').needsVerification;
    const pending = kindStatus('seller').pending;
    const html = `
      <div class="bg-gold-50 dark:bg-gold-400/10 clean-card border-gold-300 dark:border-gold-400/40 rounded-2xl p-4 flex items-start gap-3">
        <span class="w-9 h-9 rounded-xl bg-gold-400 text-forest-900 flex items-center justify-center shrink-0"><i data-lucide="${pending ? 'hourglass' : 'shield-alert'}" class="w-4 h-4"></i></span>
        <div class="flex-1 min-w-0">
          <p class="font-bold text-sm text-forest-800 dark:text-gold-300">${pending ? 'Sua verificação está em análise' : 'Verificação necessária para vender'}</p>
          <p class="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">${pending
            ? 'Assim que o pagamento for confirmado, você já pode anunciar produtos e fazer lives comerciais.'
            : 'Sem verificação você pode navegar, usar a Rede e postar conteúdo pessoal. Para anunciar produtos, lojas ou fazer lives comerciais, verifique sua conta.'}</p>
          ${pending ? '' : `<button onclick="PonteConta.openVerification('seller')" class="mt-2.5 px-3.5 py-2 rounded-xl bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-xs">Solicitar verificação</button>`}
        </div>
      </div>`;
    document.querySelectorAll('.sell-verify-banner').forEach(el => {
      el.classList.toggle('hidden', !needs);
      el.innerHTML = needs ? html : '';
    });
  }

  function renderProfileExtras() {
    const acc = state.account;
    const u = appState.currentUser;
    const seal = $('profile-seal');
    if (!seal) return;
    let kind = '';
    if (acc) kind = acc.isCreator ? 'creator' : sellerActive(acc) ? 'seller' : acc.verification.user.status === 'active' ? 'user' : '';
    seal.innerHTML = sealFor(kind);
    $('profile-official-line').classList.toggle('hidden', kind !== 'creator');
    const roleNames = { admin: 'Administrador • Controle Total', verified: 'Produtor / Vendedor Verificado', user: 'Usuário Comum' };
    $('profile-role-line').textContent = roleNames[u.role] || '';
    if (acc && acc.isCreator) $('header-status-line').textContent = 'Criador • Conta Oficial';
    const help = $('role-help');
    if (help) {
      help.textContent = !acc ? '' : acc.role === 'admin'
        ? 'Como administrador, você pode alternar entre os níveis para testar as permissões.'
        : sellerActive(acc)
          ? 'Sua verificação de vendedor está ativa. Você pode alternar entre Vendedor e Usuário Comum.'
          : 'Para ser Produtor / Vendedor Verificado, solicite a verificação (R$ 19,90 • 40 dias).';
    }
    icons();
  }

  // ------------------------------------------------------------------------
  // Painel de Controle (administradores)
  // ------------------------------------------------------------------------
  let adminVerifs = [];
  let adminAccounts = [];

  async function loadAdminData() {
    if (!state.account || state.account.role !== 'admin') return;
    try {
      [adminVerifs, adminAccounts] = await Promise.all([
        call('/admin/verifications?status=' + (state.verifScope === 'all' ? 'all' : 'pending')),
        call('/admin/accounts')
      ]);
      state.adminLoaded = true;
    } catch (e) {
      if (e.status !== 403) showToast(e.message, 'error');
    }
    renderAdminExtras();
  }

  function renderAdminExtras() {
    const isAdminView = appState.currentUser.role === 'admin';
    const realAdmin = !!(state.account && state.account.role === 'admin');
    if ($('admin-locked')) {
      $('admin-locked').classList.toggle('hidden', isAdminView);
      $('admin-content').classList.toggle('hidden', !isAdminView);
    }
    const vBox = $('admin-verifications-list');
    if (!vBox) return;
    if (!realAdmin) {
      vBox.innerHTML = `<p class="text-slate-400 italic">Entre com uma conta de Administrador para ver as solicitações.</p>`;
      return;
    }
    const pendingCount = adminVerifs.filter(v => v.status === 'pending').length;
    $('verif-pending-badge').textContent = state.verifScope === 'all' ? adminVerifs.length : pendingCount;
    $('verif-scope-btn').textContent = state.verifScope === 'all' ? 'Só pendentes' : 'Ver todas';
    vBox.innerHTML = !state.adminLoaded ? `<p class="text-slate-400">Carregando...</p>` : adminVerifs.length ? adminVerifs.map(v => `
      <div class="p-3 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 space-y-1.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="font-bold truncate">${esc(v.fullName)} <span class="font-normal text-[10px] text-slate-400">${esc(v.socialHandle || '')}</span></p>
            <p class="text-[10px] text-slate-500 truncate">${esc(v.accountEmail)}${v.phone ? ' • ' + esc(v.phone) : ''}</p>
          </div>
          <span class="shrink-0">${v.kind === 'vip' ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-gradient-to-r from-amber-300 to-yellow-500 text-forest-900">👑 Plano VIP</span>' : v.kind === 'premio' ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-forest-700 text-gold-300 border border-gold-400">💎 VIP Prêmio</span>' : sealFor(v.kind === 'seller' ? 'seller' : 'user')}</span>
        </div>
        <p class="text-[10px] text-slate-600 dark:text-slate-300">
          💳 ${v.paymentMethod === 'mercadopago' ? 'Mercado Pago' : 'Pix'} • R$ ${(v.amountCents / 100).toFixed(2).replace('.', ',')}
          ${v.paymentReference ? ' • Ref.: <strong>' + esc(v.paymentReference) + '</strong>' : ''} • ${fmtDate(v.createdAt)}
          ${v.emailConfirmed ? ' • ✉️ e-mail confirmado' : ''}
        </p>
        ${window.PonteJarvis && v.status === 'pending' ? `<div class="text-[10px]">${PonteJarvis.checklistHtml(v)}</div>` : ''}
        ${v.status === 'pending' ? `
          <div class="flex gap-1.5 pt-0.5">
            <button onclick="PonteConta.reviewVerification(${v.id}, 'approve')" class="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-bold">${v.kind === 'vip' ? 'Pagamento confirmado • Ativar VIP 30 dias' : v.kind === 'premio' ? 'Pagamento confirmado • Ativar VIP Prêmio 40 dias' : 'Pagamento confirmado • Aprovar 40 dias'}</button>
            <button onclick="PonteConta.reviewVerification(${v.id}, 'reject')" class="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-bold">Recusar</button>
          </div>`
        : `<p class="text-[10px] font-bold ${v.status === 'approved' ? 'text-emerald-600' : 'text-rose-500'}">${v.status === 'approved' ? '✓ Aprovada até ' + fmtDate(v.expiresAt) : '✕ Recusada'}</p>`}
        ${v.kind !== 'vip' && window.PonteVip ? `<button onclick="PonteVip.openAccountDocs(${v.accountId}, ${esc(JSON.stringify(v.fullName))})" class="text-[10px] font-bold text-forest-700 dark:text-gold-400 flex items-center gap-1"><i data-lucide="folder-open" class="w-3 h-3"></i>Ver documentos enviados</button>` : ''}
      </div>`).join('') : `<p class="text-slate-400 italic">${state.verifScope === 'all' ? 'Nenhuma solicitação ainda.' : 'Nenhuma solicitação pendente.'}</p>`;

    $('accounts-count-badge').textContent = adminAccounts.length;
    $('admin-accounts-list').innerHTML = adminAccounts.length ? adminAccounts.map(a => {
      const kind = a.isCreator ? 'creator' : a.verification.seller.status === 'active' ? 'seller' : a.verification.user.status === 'active' ? 'user' : '';
      const self = state.account && a.id === state.account.id;
      return `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 text-xs">
          <div class="min-w-0">
            <p class="font-bold flex items-center gap-1 flex-wrap"><span class="truncate">${esc(a.name)}</span>${sealFor(kind, 'xs')}${a.role === 'admin' ? '<span class="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-gold-100 text-gold-600">Admin</span>' : ''}</p>
            <p class="text-[10px] text-slate-400 truncate">${esc(a.email)}${a.socialHandle ? ' • ' + esc(a.socialHandle) : ''}</p>
            <span class="text-[10px] font-semibold text-emerald-600">● Conta ativa</span>
          </div>
          ${a.isCreator || self ? '' : `<button onclick="PonteConta.setAccountRole(${a.id}, '${a.role === 'admin' ? 'user' : 'admin'}')" class="px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 ${a.role === 'admin' ? 'bg-slate-200 dark:bg-slate-800' : 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900'}">${a.role === 'admin' ? 'Remover admin' : 'Tornar admin'}</button>`}
        </div>`;
    }).join('') : `<p class="text-slate-400 italic text-xs">Nenhuma conta cadastrada ainda.</p>`;

    const redeHidden = state.hiddenList.filter(h => h.target === 'rede');
    $('admin-hidden-rede-list').innerHTML = redeHidden.length ? redeHidden.map(h => `
      <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-[#0B1410]">
        <p class="truncate flex-1"><strong>Post #${esc(h.postId)}</strong> • ocultado em ${fmtDate(h.createdAt)}</p>
        <button onclick="PonteConta.unhideMedia('rede', '${esc(h.postId)}')" class="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-bold shrink-0">Mostrar de novo</button>
      </div>`).join('') : `<p class="text-slate-400 italic">Nenhuma mídia oculta na Rede.</p>`;
    icons();
  }

  async function reviewVerification(id, action) {
    const v = adminVerifs.find(x => x.id === id);
    if (action === 'reject') {
      const ok = window.PonteJarvis
        ? (await PonteJarvis.ask({ type: 'warn', title: 'Recusar pedido', text: `Recusar o pedido${v ? ' de ' + v.fullName : ''}, ${PonteJarvis.boss()}? A pessoa recebe um aviso e não ganha o plano. Se o Pix chegou, o melhor é aprovar.`, actions: [{ key: 'ok', label: 'Recusar pedido', style: 'danger' }], cancelLabel: 'Voltar e revisar' })) === 'ok'
        : confirm('Recusar esta solicitação?');
      if (!ok) return;
    }
    try {
      const r = await call(`/admin/verifications/${id}/${action}`, { method: 'POST', body: {} });
      const fallback = v && v.kind === 'vip' ? 'Plano VIP ativado por 30 dias!' : v && v.kind === 'premio' ? 'VIP Prêmio ativado por 40 dias!' : 'Verificação aprovada por 40 dias!';
      if (action === 'approve' && window.PonteJarvis) PonteJarvis.approved(r.message || fallback, v && v.fullName);
      else if (action === 'reject' && window.PonteJarvis) PonteJarvis.say('Pedido recusado. A pessoa já recebeu o aviso.', { title: 'Verificações' });
      else showToast(action === 'approve' ? (r.message || fallback) : 'Solicitação recusada.', 'success');
      await Promise.all([loadAdminData(), loadBadges()]);
      if (state.account) refreshAccount();
    } catch (e) { showToast(e.message, 'error'); }
  }

  async function setAccountRole(id, role) {
    const target = adminAccounts.find(a => a.id === id);
    const who = target ? target.name : 'esta conta';
    const ok = window.PonteJarvis
      ? await PonteJarvis.confirmSensitive(role === 'admin'
        ? { title: 'Controle Total', text: `${who} vai ganhar Controle Total: aprovar pagamentos, ocultar mídias e ver a agenda com os dados dos clientes.`, confirmLabel: 'Sim, dar Controle Total', cancelLabel: 'Cancelar' }
        : { title: 'Controle Total', text: `${who} vai perder o acesso ao Controle e aos recursos de Administrador.`, confirmLabel: 'Sim, remover o Administrador', cancelLabel: 'Cancelar' })
      : confirm(role === 'admin' ? 'Dar Controle Total (Administrador) para esta conta?' : 'Remover o nível Administrador desta conta?');
    if (!ok) return;
    try {
      await call(`/admin/accounts/${id}/role`, { method: 'POST', body: { role } });
      showToast('Nível de acesso atualizado.', 'success');
      loadAdminData();
    } catch (e) { showToast(e.message, 'error'); }
  }

  // ------------------------------------------------------------------------
  // API pública do módulo
  // ------------------------------------------------------------------------
  window.PonteConta = {
    account: () => state.account,
    call,
    storeAccount,
    refreshAccount,
    isSellerVerified: () => !!(state.account && (state.account.role === 'admin' || sellerActive())),
    isRealAdmin: () => !!(state.account && state.account.role === 'admin'),
    isHidden: (target, postId) => state.hidden.has(`${target}:${postId}`),
    hiddenMediaHtml,
    hideMedia: (target, postId) => setHidden(target, postId, true),
    unhideMedia: (target, postId) => setHidden(target, postId, false),
    badgeFor,
    sealHtml: (id, handle, size) => sealFor(badgeFor(id, handle), size),
    officialLineHtml: (id, handle) => (badgeFor(id, handle) === 'creator' ? officialLine : ''),
    linkSocial,
    openVerification,
    renderVerifKind,
    verifStep: n => verifStep(n),
    setPayMethod,
    submitVerification,
    copyText,
    reviewVerification,
    setAccountRole,
    toggleVerifScope() {
      state.verifScope = state.verifScope === 'all' ? 'pending' : 'all';
      loadAdminData();
    }
  };

  // ------------------------------------------------------------------------
  // Integração com o renderAll existente
  // ------------------------------------------------------------------------
  const previousRenderAll = renderAll;
  renderAll = function () {
    previousRenderAll.apply(this, arguments);
    renderVerificationCard();
    renderProfileExtras();
    renderSellBanners();
    renderAdminExtras();
  };

  document.addEventListener('ponte:tab', e => {
    if (e.detail === 'admin') loadAdminData();
    if (e.detail === 'profile') togglePersonalData(false); // dados pessoais voltam a ficar ocultos
  });

  async function refreshPublicData() {
    await Promise.all([loadBadges(), loadHidden()]);
    renderFeed();
    renderAdminPanel();
    renderAdminExtras();
    if (window.PonteRede) PonteRede.refresh();
  }

  // Aplica a conta salva antes da primeira renderização (sem piscar a tela)
  if (localStorage.getItem(SESSION_KEY) && state.account) applyAccount(state.account);
  if (!localStorage.getItem(SESSION_KEY)) state.account = null;

  window.addEventListener('DOMContentLoaded', () => {
    if (localStorage.getItem(SESSION_KEY)) {
      unlock();
      refreshAccount();
    } else {
      lock();
    }
    refreshPublicData();
  });
})();
