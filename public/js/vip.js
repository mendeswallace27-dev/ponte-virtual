/* ==========================================================================
   A PONTE — Agenda, Meus Arquivos, Avisos e Plano VIP
   - Agenda do criador: clientes marcam horários; o criador sincroniza pelo link .ics
   - Meus Arquivos: perfil, documentos da verificação, produtos/lojas e gravações de lives
   - Plano VIP (R$ 29,90 • 30 dias): o mesmo Assistente, agora com voz profissional
     (feminina ou masculina), 2 GB, links de compartilhamento e Lixeira com backup
   - VIP Prêmio (R$ 35,00 • 40 dias): tudo do Plano VIP + selo de Vendedor Verificado
   - A versão gratuita do Assistente por texto continua exatamente igual
   Carregado depois de rede.js e conta.js; envolve renderAll e switchTab.
   ========================================================================== */
(function () {
  'use strict';

  const API = '/ponte-api';
  const SESSION_KEY = 'a_ponte_session_v1';
  const ASSIST_KEY = 'a_ponte_assistente_v1';
  const VOICE_KEY = 'a_ponte_vip_voz_v1';
  const PIX_VIP = '00020126510014br.gov.bcb.pix0129wallacequerozmendes@gmail.com520400005303986540529.905802BR5922Wallace Queiroz Mendes6009Sao Paulo62160512PONTEVIP299063047EA9';
  // VIP Prêmio: R$ 35,00 (txid PONTEPREMIO35, CRC conferido)
  const PIX_PREMIO = '00020126510014br.gov.bcb.pix0129wallacequerozmendes@gmail.com520400005303986540535.005802BR5922Wallace Queiroz Mendes6009Sao Paulo62170513PONTEPREMIO3563047999';
  const MY_TABS = ['agenda', 'arquivos', 'vip'];
  const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const WEEKDAYS_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = () => window.lucide && lucide.createIcons();
  const toast = (m, t) => window.showToast && showToast(m, t);
  const account = () => (window.PonteConta && PonteConta.account()) || null;
  // Confirmação de alteração sensível pelo Assistente (jarvis.js), com o confirm do navegador como reserva
  const sensitive = o => (window.PonteJarvis ? PonteJarvis.confirmSensitive(o) : Promise.resolve(confirm(o.text.charAt(0).toUpperCase() + o.text.slice(1))));
  const loggedIn = () => !!localStorage.getItem(SESSION_KEY);
  const isAdmin = () => !!(account() && account().role === 'admin');
  const isVip = () => !!(account() && account().vip);
  const TZ = 'America/Sao_Paulo';
  const fmtTime = iso => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const fmtDay = iso => { const t = new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const fmtShort = iso => new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ });
  const dayLabel = date => { const [y, m, d] = date.split('-'); return `${d}/${m}`; };
  const fmtSize = n => n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const card = 'bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl';
  const btnPrimary = 'px-3 py-2 rounded-xl bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-xs';
  const btnGhost = 'px-3 py-2 rounded-xl border border-slate-200 dark:border-emerald-900 font-bold text-xs';
  const input = 'w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 text-sm focus:outline-none focus:border-forest-600 dark:focus:border-gold-400/60';

  // ------------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------------
  async function call(path, { method = 'GET', body, raw } = {}) {
    const headers = {};
    const token = localStorage.getItem(SESSION_KEY);
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (raw && res.ok) return res;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Não foi possível concluir. Tente novamente.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (err) { /* ignore */ }
      ta.remove();
    }
    toast(msg || 'Copiado!', 'success');
  }

  // ------------------------------------------------------------------------
  // Janela (sheet) genérica
  // ------------------------------------------------------------------------
  function mountSheet() {
    if ($('vip-sheet')) return;
    const el = document.createElement('div');
    el.id = 'vip-sheet';
    el.className = 'hidden fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4';
    el.innerHTML = `<div class="w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white dark:bg-[#111F19] rounded-t-3xl sm:rounded-3xl p-4 space-y-3 text-sm" role="dialog" aria-modal="true">
      <div class="flex items-center justify-between gap-2"><h3 id="vip-sheet-title" class="font-bold text-forest-700 dark:text-gold-400"></h3>
      <button onclick="PonteVip.closeSheet()" class="p-1.5 rounded-lg text-slate-400" title="Fechar"><i data-lucide="x" class="w-4 h-4"></i></button></div>
      <div id="vip-sheet-body"></div></div>`;
    el.addEventListener('click', e => { if (e.target === el) closeSheet(); });
    document.body.appendChild(el);
  }
  let sheetCleanup = null;
  function openSheet(title, html, cleanup) {
    mountSheet();
    if (sheetCleanup) sheetCleanup();
    sheetCleanup = cleanup || null;
    $('vip-sheet-title').textContent = title;
    $('vip-sheet-body').innerHTML = html;
    $('vip-sheet').classList.remove('hidden');
    icons();
  }
  function closeSheet() {
    if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
    if ($('vip-sheet')) $('vip-sheet').classList.add('hidden');
  }

  // ------------------------------------------------------------------------
  // Páginas (abas extras) e atalhos
  // ------------------------------------------------------------------------
  const pageHead = (icon, title, text) => `
    <div class="flex items-center gap-3">
      <button onclick="switchTab('profile')" title="Voltar" class="p-2 rounded-xl border border-slate-200 dark:border-emerald-900 text-slate-500 shrink-0"><i data-lucide="arrow-left" class="w-4 h-4"></i></button>
      <span class="w-10 h-10 rounded-xl bg-forest-700 dark:bg-gold-400 text-gold-400 dark:text-forest-900 flex items-center justify-center shrink-0"><i data-lucide="${icon}" class="w-5 h-5"></i></span>
      <div class="min-w-0"><h2 class="font-bold text-sm text-forest-700 dark:text-gold-400">${title}</h2><p class="text-[11px] text-slate-500 dark:text-slate-400">${text}</p></div>
    </div>`;

  function mountPages() {
    const main = document.querySelector('main');
    if (!main || $('tab-agenda')) return;
    main.insertAdjacentHTML('beforeend', `
      <section id="tab-agenda" class="hidden space-y-4">
        ${pageHead('calendar-clock', 'Agendamento', 'Escolha um horário livre e marque seu atendimento em poucos toques.')}
        <div id="agenda-admin" class="hidden space-y-4"></div>
        <div class="${card} p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <button onclick="PonteVip.agendaWeek(-1)" class="p-2 rounded-xl border border-slate-200 dark:border-emerald-900" title="Semana anterior"><i data-lucide="chevron-left" class="w-4 h-4"></i></button>
            <p id="agenda-range" class="text-xs font-bold text-center">Carregando...</p>
            <button onclick="PonteVip.agendaWeek(1)" class="p-2 rounded-xl border border-slate-200 dark:border-emerald-900" title="Próxima semana"><i data-lucide="chevron-right" class="w-4 h-4"></i></button>
          </div>
          <div id="agenda-days" class="flex gap-1.5 overflow-x-auto no-scrollbar pb-1"></div>
          <div class="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-500">
            <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>Disponível</span>
            <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-slate-400"></span>Ocupado</span>
            <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-gold-400"></span>Seu horário</span>
            <span id="agenda-legend-blocked" class="hidden flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-rose-400"></span>Bloqueado</span>
          </div>
          <div id="agenda-slots" class="grid grid-cols-3 sm:grid-cols-4 gap-2"></div>
          <p id="agenda-hours" class="text-[10px] text-slate-400"></p>
        </div>
        <div class="${card} p-4 space-y-2">
          <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="calendar-check" class="w-4 h-4"></i>Meus agendamentos</h3>
          <div id="agenda-mine" class="space-y-2 text-xs"></div>
        </div>
      </section>

      <section id="tab-arquivos" class="hidden space-y-4">
        ${pageHead('folder-lock', 'Meus Arquivos', 'Seus arquivos guardados com segurança e organizados por pasta.')}
        <div id="files-usage" class="${card} p-4 space-y-2"></div>
        <div id="files-tabs" class="flex gap-1.5 overflow-x-auto no-scrollbar pb-1"></div>
        <div id="files-upload" class="${card} p-4 space-y-3"></div>
        <div id="files-list" class="space-y-2"></div>
      </section>

      <section id="tab-vip" class="hidden space-y-4">
        ${pageHead('crown', 'Plano VIP', 'Assistente com voz profissional, mais espaço e compartilhamento de arquivos.')}
        <div id="vip-content" class="space-y-4"></div>
      </section>`);

    // Atalhos no Perfil
    const profile = $('tab-profile');
    if (profile && !$('vip-shortcuts')) {
      const first = profile.firstElementChild;
      const html = `
        <div id="vip-shortcuts" class="grid grid-cols-4 gap-2">
          ${[['agenda', 'calendar-clock', 'Agendar', 'Horários livres'], ['arquivos', 'folder-lock', 'Arquivos', 'Fotos e documentos'], ['vip', 'crown', 'Plano VIP', 'Voz profissional'], ['avisos', 'bell', 'Avisos', 'Agenda e plano']].map(([tab, icon, t, s]) => `
            <button onclick="${tab === 'avisos' ? 'PonteVip.openNotifications()' : `switchTab('${tab}')`}" class="relative ${card} p-2.5 text-left space-y-1 ${tab === 'vip' ? 'border-gold-300 dark:border-gold-400/40' : ''}">
              ${tab === 'avisos' ? '<span id="notif-badge-profile" class="hidden absolute top-2 right-2 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold flex items-center justify-center">0</span>' : ''}
              <span class="w-8 h-8 rounded-xl ${tab === 'vip' ? 'bg-gradient-to-br from-amber-300 to-yellow-500 text-forest-900' : 'bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400'} flex items-center justify-center"><i data-lucide="${icon}" class="w-4 h-4"></i></span>
              <span class="block text-xs font-bold">${t}</span>
              <span id="shortcut-sub-${tab}" class="block text-[10px] text-slate-500 dark:text-slate-400 leading-tight">${s}</span>
            </button>`).join('')}
        </div>`;
      if (first) first.insertAdjacentHTML('afterend', html); else profile.insertAdjacentHTML('afterbegin', html);
    }

    // Sino de avisos no cabeçalho
    const themeBtn = document.querySelector('header button[onclick="toggleThemeQuick()"]');
    if (themeBtn && !$('btn-notifications')) {
      themeBtn.insertAdjacentHTML('beforebegin', `
        <button id="btn-notifications" onclick="PonteVip.openNotifications()" title="Avisos" class="relative hidden min-[440px]:block p-2 rounded-xl border border-slate-200 dark:border-emerald-900 text-slate-700 dark:text-slate-200">
          <i data-lucide="bell" class="w-4 h-4"></i>
          <span id="notif-badge" class="hidden absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold flex items-center justify-center">0</span>
        </button>`);
    }

    // Ponto vermelho no botão Perfil quando há avisos novos (telas estreitas não mostram o sino)
    const navProfile = document.querySelector('nav .nav-btn[data-tab="profile"]');
    if (navProfile && !$('notif-dot-nav')) {
      navProfile.classList.add('relative');
      navProfile.insertAdjacentHTML('beforeend', '<span id="notif-dot-nav" class="hidden absolute top-1 right-1/4 w-2.5 h-2.5 rounded-full bg-rose-600 border-2 border-white dark:border-[#0F1B16]"></span>');
    }
  }

  // switchTab: as páginas novas ficam fora da lista fixa da função original
  const originalSwitchTab = switchTab;
  switchTab = function (tabName) {
    const mine = MY_TABS.includes(tabName);
    MY_TABS.forEach(t => $(`tab-${t}`) && $(`tab-${t}`).classList.add('hidden'));
    originalSwitchTab.call(this, mine ? '__none__' : tabName);
    if (!mine) return;
    if (!loggedIn()) { originalSwitchTab('feed'); return; }
    $(`tab-${tabName}`).classList.remove('hidden');
    document.querySelectorAll('.nav-btn').forEach(btn => {
      const on = btn.dataset.tab === 'profile';
      btn.classList.toggle('text-forest-700', on); btn.classList.toggle('dark:text-gold-400', on); btn.classList.toggle('font-bold', on);
      btn.classList.toggle('text-slate-500', !on); btn.classList.toggle('dark:text-slate-400', !on);
    });
    if (tabName === 'agenda') openAgenda();
    if (tabName === 'arquivos') openFiles();
    if (tabName === 'vip') renderVipPage();
    icons();
  };

  // ------------------------------------------------------------------------
  // Avisos
  // ------------------------------------------------------------------------
  const notes = { unread: 0, items: [] };
  async function loadNotifications() {
    if (!loggedIn()) return;
    try {
      Object.assign(notes, await call('/notifications'));
      ['notif-badge', 'notif-badge-profile'].forEach(id => {
        const b = $(id);
        if (b) { b.textContent = notes.unread > 9 ? '9+' : notes.unread; b.classList.toggle('hidden', !notes.unread); }
      });
      if ($('notif-dot-nav')) $('notif-dot-nav').classList.toggle('hidden', !notes.unread);
      // O Assistente de avisos (jarvis.js) transforma os avisos novos em falas
      document.dispatchEvent(new CustomEvent('ponte:notifications', { detail: notes }));
    } catch (e) { /* sem conexão: tenta depois */ }
  }
  async function openNotifications() {
    if (!loggedIn()) return toast('Entre na sua conta para ver os avisos.', 'info');
    await loadNotifications();
    const kindIcon = { agenda: 'calendar-clock', vip: 'crown', info: 'bell' };
    openSheet('Avisos', `
      <div class="grid grid-cols-3 gap-1.5 mb-3">
        <button onclick="PonteVip.go('agenda')" class="${btnGhost} flex items-center justify-center gap-1"><i data-lucide="calendar-clock" class="w-3.5 h-3.5"></i>Agenda</button>
        <button onclick="PonteVip.go('arquivos')" class="${btnGhost} flex items-center justify-center gap-1"><i data-lucide="folder-lock" class="w-3.5 h-3.5"></i>Arquivos</button>
        <button onclick="PonteVip.go('vip')" class="${btnGhost} flex items-center justify-center gap-1"><i data-lucide="crown" class="w-3.5 h-3.5"></i>VIP</button>
      </div>
      <div class="space-y-2">${notes.items.length ? notes.items.map(n => `
        <button onclick="PonteVip.go('${esc(n.link || '')}')" class="w-full text-left p-3 rounded-xl border ${n.read ? 'border-slate-200 dark:border-emerald-950' : 'border-gold-300 dark:border-gold-400/40 bg-gold-50/60 dark:bg-gold-400/5'} flex gap-2.5">
          <i data-lucide="${kindIcon[n.kind] || 'bell'}" class="w-4 h-4 mt-0.5 text-forest-700 dark:text-gold-400 shrink-0"></i>
          <span class="min-w-0"><span class="block text-xs font-bold">${esc(n.title)}</span><span class="block text-[11px] text-slate-600 dark:text-slate-300">${esc(n.body)}</span>
          <span class="block text-[10px] text-slate-400 mt-0.5">${new Date(n.createdAt).toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' })}</span></span>
        </button>`).join('') : '<p class="text-xs text-slate-400 text-center py-4">Nenhum aviso por enquanto.</p>'}</div>`);
    if (notes.unread) {
      call('/notifications/read', { method: 'POST', body: {} }).then(loadNotifications).catch(() => {});
    }
  }

  // ------------------------------------------------------------------------
  // Agenda
  // ------------------------------------------------------------------------
  const agenda = { from: null, data: null, date: null, mine: [], admin: null, feedUrl: '' };

  async function openAgenda() {
    $('agenda-admin').classList.toggle('hidden', !isAdmin());
    $('agenda-legend-blocked').classList.toggle('hidden', !isAdmin());
    await Promise.all([loadSlots(), loadMine(), isAdmin() ? loadAdminAgenda() : null]);
  }

  async function loadSlots() {
    try {
      agenda.data = await call('/agenda/slots?days=7' + (agenda.from ? '&from=' + agenda.from : ''));
      agenda.from = agenda.data.from;
      const days = agenda.data.days;
      if (!days.some(d => d.date === agenda.date)) {
        const firstFree = days.find(d => d.slots.some(s => s.status === 'free'));
        agenda.date = (firstFree || days[0] || {}).date || null;
      }
    } catch (e) {
      $('agenda-slots').innerHTML = `<p class="col-span-full text-xs text-rose-500">${esc(e.message)}</p>`;
      return;
    }
    renderSlots();
  }

  function renderSlots() {
    const d = agenda.data;
    if (!d) return;
    const first = d.days[0], last = d.days[d.days.length - 1];
    $('agenda-range').textContent = first ? `${dayLabel(first.date)} a ${dayLabel(last.date)}` : '';
    $('agenda-days').innerHTML = d.days.map(day => {
      const free = day.slots.filter(s => s.status === 'free').length;
      const on = day.date === agenda.date;
      return `<button onclick="PonteVip.agendaDay('${day.date}')" class="shrink-0 w-14 py-2 rounded-xl border text-center ${on ? 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 border-transparent' : 'border-slate-200 dark:border-emerald-900'}">
        <span class="block text-[10px] font-semibold uppercase">${WEEKDAYS[day.weekday]}</span>
        <span class="block text-sm font-extrabold">${day.date.slice(8)}</span>
        <span class="block text-[9px] ${on ? '' : free ? 'text-emerald-600' : 'text-slate-400'}">${day.slots.length ? (free ? free + ' livre' + (free > 1 ? 's' : '') : 'lotado') : 'fechado'}</span>
      </button>`;
    }).join('');
    const day = d.days.find(x => x.date === agenda.date);
    const style = {
      free: 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100',
      busy: 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-400',
      mine: 'border-gold-400 bg-gold-50 dark:bg-gold-400/10 text-gold-700 dark:text-gold-300',
      blocked: 'border-rose-300 bg-rose-50 dark:bg-rose-950/40 text-rose-600',
      past: 'border-slate-100 dark:border-slate-900 text-slate-300 dark:text-slate-600'
    };
    const label = { free: 'Disponível', busy: 'Ocupado', mine: 'Seu horário', blocked: 'Bloqueado', past: 'Encerrado' };
    $('agenda-slots').innerHTML = !day ? '' : day.slots.length ? day.slots.map((s, i) => {
      const clickable = s.status === 'free' || (isAdmin() && (s.status === 'blocked' || s.status === 'busy' || s.status === 'mine')) || s.status === 'mine';
      return `<button ${clickable ? `onclick="PonteVip.agendaSlot(${i})"` : 'disabled'} class="py-2.5 rounded-xl border text-center ${style[s.status]}">
        <span class="block text-sm font-extrabold">${fmtTime(s.start)}</span>
        <span class="block text-[9px] font-semibold truncate px-1">${isAdmin() && s.clientName && s.status !== 'blocked' ? esc(s.clientName) : label[s.status]}</span>
      </button>`;
    }).join('') : `<p class="col-span-full text-xs text-slate-400 text-center py-3">Sem atendimento em ${WEEKDAYS_LONG[day.weekday]}. Escolha outro dia.</p>`;
    const st = d.settings;
    $('agenda-hours').textContent = `Atendimento ${st.workDays.map(w => WEEKDAYS[w]).join(', ')} • ${st.startTime} às ${st.endTime} • ${st.slotMinutes} min por horário • ${st.timezone}.`;
    icons();
  }

  function agendaSlot(i) {
    const day = agenda.data.days.find(x => x.date === agenda.date);
    const s = day && day.slots[i];
    if (!s) return;
    if (s.status === 'free' && isAdmin()) {
      return openSheet('Horário livre', `
        <p class="text-xs text-slate-600 dark:text-slate-300 mb-3">${esc(fmtDay(s.start))} às <strong>${fmtTime(s.start)}</strong>.</p>
        <div class="grid gap-2">
          <button onclick="PonteVip.blockSlot('${s.start}')" class="${btnGhost} text-rose-600">Bloquear este horário (fica ocupado para os clientes)</button>
          <button onclick="PonteVip.bookForm('${s.start}')" class="${btnPrimary}">Marcar um atendimento neste horário</button>
        </div>`);
    }
    if (s.status === 'free') return bookForm(s.start);
    if (s.status === 'blocked') {
      if (!confirm('Liberar este horário para os clientes?')) return;
      return call('/admin/agenda/unblock', { method: 'POST', body: { id: s.appointmentId } }).then(() => { toast('Horário liberado.', 'success'); loadSlots(); }).catch(e => toast(e.message, 'error'));
    }
    if (s.appointmentId) return showAppointment(s.appointmentId);
  }

  function bookForm(start) {
    const acc = account() || {};
    openSheet('Confirmar agendamento', `
      <form onsubmit="PonteVip.book(event, '${start}')" class="space-y-2.5">
        <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs">
          <p class="font-bold">${esc(fmtDay(start))}</p>
          <p>${fmtTime(start)} • ${agenda.data.settings.slotMinutes} minutos • ${agenda.data.settings.timezone}</p>
        </div>
        <label class="block text-[11px] font-semibold">Seu nome<input id="book-name" required maxlength="80" class="${input} mt-1" value="${esc(acc.name || '')}"></label>
        <label class="block text-[11px] font-semibold">Assunto do atendimento<input id="book-topic" required minlength="2" maxlength="120" class="${input} mt-1" placeholder="Ex.: dúvida sobre vendas, parceria, consultoria"></label>
        <label class="block text-[11px] font-semibold">WhatsApp ou telefone (opcional)<input id="book-phone" maxlength="30" inputmode="tel" class="${input} mt-1" placeholder="(11) 90000-0000"></label>
        <label class="block text-[11px] font-semibold">Observação (opcional)<textarea id="book-note" maxlength="500" rows="2" class="${input} mt-1"></textarea></label>
        <p id="book-error" class="hidden text-xs text-rose-600"></p>
        <button id="book-submit" class="${btnPrimary} w-full py-2.5">Confirmar horário</button>
        <p class="text-[10px] text-slate-400 text-center">Você recebe um aviso na plataforma e pode cancelar quando precisar.</p>
      </form>`);
  }

  async function book(event, start) {
    event.preventDefault();
    const btn = $('book-submit');
    btn.disabled = true; btn.textContent = 'Confirmando...';
    try {
      await call('/agenda/appointments', { method: 'POST', body: { start, name: $('book-name').value, topic: $('book-topic').value, phone: $('book-phone').value, note: $('book-note').value } });
      closeSheet();
      toast('Horário confirmado! Ele já está na agenda do A PONTE.', 'success');
      await Promise.all([loadSlots(), loadMine(), loadNotifications(), isAdmin() ? loadAdminAgenda() : null]);
    } catch (e) {
      $('book-error').textContent = e.message; $('book-error').classList.remove('hidden');
      btn.disabled = false; btn.textContent = 'Confirmar horário';
      if (e.status === 409) loadSlots();
    }
  }

  async function blockSlot(start) {
    try {
      await call('/admin/agenda/block', { method: 'POST', body: { start } });
      closeSheet(); toast('Horário bloqueado.', 'success'); loadSlots();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function loadMine() {
    try { agenda.mine = await call('/agenda/mine'); } catch (e) { agenda.mine = []; }
    const now = Date.now();
    const chip = a => a.status === 'cancelled'
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700">Cancelado${a.cancelledBy === 'admin' ? ' pelo A PONTE' : ''}</span>`
      : +new Date(a.end) < now ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">Realizado</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Confirmado</span>';
    $('agenda-mine').innerHTML = agenda.mine.length ? agenda.mine.map(a => `
      <div class="p-3 rounded-xl border border-slate-200 dark:border-emerald-950 space-y-1.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0"><p class="font-bold">${esc(fmtDay(a.start))} • ${fmtTime(a.start)}</p><p class="text-[11px] text-slate-500 truncate">${esc(a.topic)}</p></div>
          ${chip(a)}
        </div>
        ${a.status === 'cancelled' && a.cancelReason ? `<p class="text-[10px] text-slate-500">Motivo: ${esc(a.cancelReason)}</p>` : ''}
        ${a.status === 'booked' && +new Date(a.end) > now ? `<div class="flex gap-1.5">
          <button onclick="PonteVip.downloadIcs(${a.id})" class="${btnGhost} flex-1 flex items-center justify-center gap-1 !py-1.5"><i data-lucide="calendar-plus" class="w-3.5 h-3.5"></i>Salvar no meu calendário</button>
          <button onclick="PonteVip.cancelForm(${a.id})" class="${btnGhost} !py-1.5 text-rose-600">Cancelar</button></div>` : ''}
      </div>`).join('') : '<p class="text-slate-400">Você ainda não marcou nenhum horário.</p>';
    icons();
  }

  function cancelForm(id) {
    openSheet('Cancelar agendamento', `
      <form onsubmit="PonteVip.cancel(event, ${id})" class="space-y-2.5">
        <p class="text-xs text-slate-600 dark:text-slate-300">O horário volta a ficar livre e a outra parte recebe um aviso na plataforma.</p>
        <label class="block text-[11px] font-semibold">Motivo (opcional)<input id="cancel-reason" maxlength="300" class="${input} mt-1"></label>
        <button id="cancel-submit" class="w-full py-2.5 rounded-xl bg-rose-600 text-white font-bold text-xs">Confirmar cancelamento</button>
      </form>`);
  }

  async function cancel(event, id) {
    event.preventDefault();
    $('cancel-submit').disabled = true;
    try {
      await call(`/agenda/appointments/${id}/cancel`, { method: 'POST', body: { reason: $('cancel-reason').value } });
      closeSheet();
      toast('Agendamento cancelado. O aviso foi enviado.', 'success');
      await Promise.all([loadSlots(), loadMine(), loadNotifications(), isAdmin() ? loadAdminAgenda() : null]);
    } catch (e) { toast(e.message, 'error'); $('cancel-submit').disabled = false; }
  }

  async function downloadIcs(id) {
    try {
      const res = await call(`/agenda/appointments/${id}/ics`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = `agendamento-${id}.ics`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('Abra o arquivo baixado para adicionar ao seu calendário.', 'info');
    } catch (e) { toast(e.message, 'error'); }
  }

  function showAppointment(id) {
    const a = (agenda.admin && agenda.admin.appointments.find(x => x.id === id)) || agenda.mine.find(x => x.id === id);
    if (!a) return;
    openSheet('Agendamento', `
      <div class="space-y-1.5 text-xs">
        <p class="font-bold">${esc(fmtDay(a.start))} • ${fmtTime(a.start)} às ${fmtTime(a.end)}</p>
        <p><strong>Cliente:</strong> ${esc(a.clientName)}</p>
        ${a.clientEmail ? `<p><strong>E-mail:</strong> ${esc(a.clientEmail)}</p>` : ''}
        ${a.clientPhone ? `<p><strong>Telefone:</strong> ${esc(a.clientPhone)}</p>` : ''}
        <p><strong>Assunto:</strong> ${esc(a.topic)}</p>
        ${a.note ? `<p><strong>Observação:</strong> ${esc(a.note)}</p>` : ''}
      </div>
      ${a.status === 'booked' ? `<button onclick="PonteVip.cancelForm(${a.id})" class="mt-3 w-full py-2.5 rounded-xl bg-rose-600 text-white font-bold text-xs">Cancelar e avisar o cliente</button>` : ''}`);
  }

  async function loadAdminAgenda() {
    try { agenda.admin = await call('/admin/agenda'); } catch (e) { return; }
    const s = agenda.admin.settings;
    const upcoming = agenda.admin.appointments.filter(a => a.status === 'booked' && +new Date(a.end) > Date.now());
    const cancelled = agenda.admin.appointments.filter(a => a.status === 'cancelled').slice(-5).reverse();
    $('agenda-admin').innerHTML = `
      <div class="${card} p-4 space-y-2 border-gold-300 dark:border-gold-400/40">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="list-checks" class="w-4 h-4"></i>Minha agenda • próximos atendimentos <span class="ml-auto px-2 py-0.5 rounded-full text-[10px] bg-forest-50 dark:bg-emerald-950">${upcoming.length}</span></h3>
        <div class="space-y-1.5 text-xs">${upcoming.length ? upcoming.map(a => `
          <button onclick="PonteVip.showAppointment(${a.id})" class="w-full text-left p-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-950 flex items-center gap-2">
            <span class="shrink-0 w-12 text-center"><span class="block text-[10px] text-slate-500">${dayLabel(new Date(new Date(a.start).getTime() - 3 * 3600000).toISOString().slice(0, 10))}</span><span class="block font-extrabold">${fmtTime(a.start)}</span></span>
            <span class="min-w-0"><span class="block font-bold truncate">${esc(a.clientName)}</span><span class="block text-[10px] text-slate-500 truncate">${esc(a.topic)}${a.clientPhone ? ' • ' + esc(a.clientPhone) : ''}</span></span>
          </button>`).join('') : '<p class="text-slate-400">Nenhum atendimento marcado.</p>'}</div>
        ${cancelled.length ? `<details class="text-[11px]"><summary class="cursor-pointer text-slate-500 font-semibold">Cancelados recentes (${cancelled.length})</summary><div class="mt-1.5 space-y-1">${cancelled.map(a => `<p class="text-slate-500">✕ ${esc(a.clientName)} • ${fmtShort(a.start)} ${fmtTime(a.start)} • ${a.cancelledBy === 'admin' ? 'por você' : 'pelo cliente'}${a.cancelReason ? ' • ' + esc(a.cancelReason) : ''}</p>`).join('')}</div></details>` : ''}
      </div>

      <div class="${card} p-4 space-y-2">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="refresh-cw" class="w-4 h-4"></i>Sincronizar com a minha agenda</h3>
        <p class="text-[11px] text-slate-500">Assine este link uma única vez no seu calendário. Cada novo agendamento aparece sozinho, e os cancelados somem.</p>
        <div id="agenda-feed-box">${agenda.feedUrl ? feedBox() : `<button onclick="PonteVip.feedUrl(false)" class="${btnPrimary} w-full">Gerar link de sincronização</button>`}</div>
        <ul class="text-[11px] text-slate-600 dark:text-slate-300 space-y-1 list-disc pl-4">
          <li><strong>Google Agenda</strong> (no computador): Outras agendas → <strong>+</strong> → Do URL → cole o link.</li>
          <li><strong>iPhone</strong>: Ajustes → Calendário → Contas → Adicionar Conta → Outra → Adicionar Calendário Assinado.</li>
          <li><strong>Outlook</strong>: Adicionar calendário → Assinar da Web.</li>
        </ul>
        <p class="text-[10px] text-slate-400">O Google pode levar algumas horas para atualizar. Os avisos da plataforma chegam na hora.</p>
      </div>

      <form onsubmit="PonteVip.saveSettings(event)" class="${card} p-4 space-y-3">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="settings-2" class="w-4 h-4"></i>Horários de atendimento</h3>
        <div class="flex flex-wrap gap-1.5">${WEEKDAYS.map((w, i) => `
          <label class="cursor-pointer"><input type="checkbox" name="agenda-wd" value="${i}" class="peer sr-only" ${s.workDays.includes(i) ? 'checked' : ''}>
          <span class="block px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-emerald-900 text-[11px] font-bold peer-checked:bg-forest-700 peer-checked:text-white dark:peer-checked:bg-gold-400 dark:peer-checked:text-forest-900">${w}</span></label>`).join('')}</div>
        <div class="grid grid-cols-2 gap-2">
          <label class="text-[11px] font-semibold">Início<input id="agenda-start" type="time" required value="${s.startTime}" class="${input} mt-1"></label>
          <label class="text-[11px] font-semibold">Fim<input id="agenda-end" type="time" required value="${s.endTime}" class="${input} mt-1"></label>
          <label class="text-[11px] font-semibold">Duração<select id="agenda-slot" class="${input} mt-1">${[15, 20, 30, 45, 60, 90, 120].map(m => `<option value="${m}" ${m === s.slotMinutes ? 'selected' : ''}>${m} min</option>`).join('')}</select></label>
          <label class="text-[11px] font-semibold">Abrir agenda para<select id="agenda-ahead" class="${input} mt-1">${[7, 14, 30, 60, 90].map(m => `<option value="${m}" ${m === s.daysAhead ? 'selected' : ''}>${m} dias</option>`).join('')}</select></label>
        </div>
        <button class="${btnPrimary} w-full">Salvar horários</button>
        <p class="text-[10px] text-slate-400">Para bloquear um horário específico, toque nele na grade abaixo.</p>
      </form>`;
    icons();
  }

  const feedBox = () => `
    <div class="flex gap-1.5 items-center"><code class="flex-1 min-w-0 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 text-[10px] truncate">${esc(agenda.feedUrl)}</code>
    <button type="button" onclick="PonteVip.copyFeed()" class="${btnPrimary} shrink-0">Copiar</button></div>
    <button type="button" onclick="PonteVip.feedUrl(true)" class="text-[10px] font-bold text-rose-600 mt-1">Gerar um novo link (o anterior para de funcionar)</button>`;

  async function feedUrl(reset) {
    if (reset && !(await sensitive({
      title: 'Link de sincronização',
      text: 'o link atual para de funcionar e a sua agenda deixa de sincronizar até você assinar o novo link no calendário.',
      confirmLabel: 'Gerar um novo link',
      cancelLabel: 'Manter o link atual'
    }))) return;
    try {
      const { url } = await call('/admin/agenda/feed' + (reset ? '/reset' : ''), { method: reset ? 'POST' : 'GET', body: reset ? {} : undefined });
      agenda.feedUrl = url;
      $('agenda-feed-box').innerHTML = feedBox();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function saveSettings(event) {
    event.preventDefault();
    const workDays = [...document.querySelectorAll('input[name="agenda-wd"]:checked')].map(x => Number(x.value));
    try {
      await call('/admin/agenda/settings', { method: 'PUT', body: { workDays, startTime: $('agenda-start').value, endTime: $('agenda-end').value, slotMinutes: Number($('agenda-slot').value), daysAhead: Number($('agenda-ahead').value) } });
      toast('Horários de atendimento salvos.', 'success');
      await Promise.all([loadSlots(), loadAdminAgenda()]);
    } catch (e) { toast(e.message, 'error'); }
  }

  function agendaWeek(dir) {
    const d = agenda.data;
    if (!d) return;
    const base = Date.parse(agenda.from + 'T12:00:00Z') + dir * 7 * 86400000;
    let next = new Date(base).toISOString().slice(0, 10);
    if (next < d.today) next = d.today;
    if (next > d.lastDay) return toast('A agenda ainda não está aberta para essas datas.', 'info');
    agenda.from = next; agenda.date = null;
    loadSlots();
  }

  // ------------------------------------------------------------------------
  // Meus Arquivos
  // ------------------------------------------------------------------------
  const FOLDERS = {
    perfil: { icon: 'image-up', label: 'Perfil', emoji: '📸', text: 'Fotos e arquivos do seu perfil.', accept: 'image/*', camera: 'user' },
    verificacao: { icon: 'file-badge', label: 'Verificação', emoji: '📂', text: 'Documentos da verificação (foto do documento ou PDF). Só você e a administração podem abrir.', accept: 'image/*,application/pdf', camera: 'environment' },
    produtos: { icon: 'package', label: 'Produtos e lojas', emoji: '📦', text: 'Imagens dos seus produtos e da sua loja.', accept: 'image/*', camera: 'environment' },
    lives: { icon: 'video', label: 'Gravações de lives', emoji: '📹', text: 'Vídeos das suas transmissões. Use o botão "Gravar" durante a live para salvar aqui automaticamente.', accept: 'video/*' },
    outros: { icon: 'folder', label: 'Outros', emoji: '🗂️', text: 'Qualquer outro arquivo que você queira guardar.', accept: '' }
  };
  const files = { folder: 'perfil', data: null, thumbs: {} };

  async function openFiles(folder) {
    if (folder) files.folder = folder;
    $('files-list').innerHTML = '<p class="text-xs text-slate-400 text-center py-4">Carregando...</p>';
    try {
      files.data = await call('/files?' + (files.folder === 'lixeira' ? 'trash=1' : 'category=' + files.folder));
    } catch (e) {
      $('files-list').innerHTML = `<p class="text-xs text-rose-500 text-center py-4">${esc(e.message)}</p>`;
      return;
    }
    renderFiles();
  }

  function renderFiles() {
    const d = files.data;
    const pct = Math.min(100, Math.round((d.usage.used / d.usage.quota) * 100));
    $('files-usage').innerHTML = `
      <div class="flex items-center justify-between gap-2 text-xs"><span class="font-bold flex items-center gap-1.5"><i data-lucide="hard-drive" class="w-4 h-4 text-forest-700 dark:text-gold-400"></i>Espaço usado</span>
      <span>${fmtSize(d.usage.used)} de ${fmtSize(d.usage.quota)}</span></div>
      <div class="h-2 rounded-full bg-slate-100 dark:bg-[#0B1410] overflow-hidden"><div class="h-full ${pct > 90 ? 'bg-rose-500' : 'bg-forest-700 dark:bg-gold-400'}" style="width:${pct}%"></div></div>
      <p class="text-[10px] text-slate-500">${d.vip
        ? '👑 Plano VIP: 2 GB, links de compartilhamento e Lixeira com backup por 30 dias. Arquivos privados: só você abre.'
        : `Arquivos privados: só você abre. Até 50 MB por arquivo. <button onclick="switchTab('vip')" class="font-bold text-gold-600 dark:text-gold-300">Plano VIP: 2 GB, links de compartilhamento e Lixeira →</button>`}</p>`;
    const tabs = Object.entries(FOLDERS).map(([k, f]) => [k, f.emoji + ' ' + f.label, d.counts[k] || 0]);
    if (d.vip) tabs.push(['lixeira', '🗑️ Lixeira', null]);
    $('files-tabs').innerHTML = tabs.map(([k, label, n]) => `
      <button onclick="PonteVip.openFiles('${k}')" class="shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-bold border ${files.folder === k ? 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 border-transparent' : 'border-slate-200 dark:border-emerald-900'}">${label}${n ? ` <span class="opacity-70">${n}</span>` : ''}</button>`).join('');

    const f = FOLDERS[files.folder];
    $('files-upload').classList.toggle('hidden', !f);
    if (f) {
      $('files-upload').innerHTML = `
        <p class="text-xs text-slate-600 dark:text-slate-300 flex gap-2"><i data-lucide="${f.icon}" class="w-4 h-4 shrink-0 text-forest-700 dark:text-gold-400"></i>${f.text}</p>
        <div class="grid ${f.camera ? 'grid-cols-2' : 'grid-cols-1'} gap-2">
          ${f.camera ? `<label class="${btnGhost} cursor-pointer flex items-center justify-center gap-1.5"><i data-lucide="camera" class="w-4 h-4"></i>Tirar Foto
            <input type="file" accept="image/*" capture="${f.camera}" class="hidden" onchange="PonteVip.upload(this)"></label>` : ''}
          <label class="${btnPrimary} cursor-pointer flex items-center justify-center gap-1.5"><i data-lucide="upload" class="w-4 h-4"></i>${f.camera ? 'Escolher arquivo' : 'Enviar arquivo'}
            <input type="file" ${f.accept ? `accept="${f.accept}"` : ''} multiple class="hidden" onchange="PonteVip.upload(this)"></label>
        </div>
        <div id="files-progress" class="hidden"><div class="h-1.5 rounded-full bg-slate-100 dark:bg-[#0B1410] overflow-hidden"><div id="files-progress-bar" class="h-full bg-emerald-500" style="width:0%"></div></div><p id="files-progress-text" class="text-[10px] text-slate-500 mt-1"></p></div>`;
    }

    const trash = files.folder === 'lixeira';
    $('files-list').innerHTML = d.files.length ? d.files.map(x => {
      const img = x.mimeType.startsWith('image/');
      const icon = img ? 'image' : x.mimeType.startsWith('video/') ? 'film' : x.mimeType === 'application/pdf' ? 'file-text' : 'file';
      return `
      <div class="${card} p-3 space-y-2">
        <div class="flex items-center gap-3">
          <button onclick="PonteVip.openFile(${x.id})" class="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#0B1410] overflow-hidden flex items-center justify-center shrink-0">
            ${img && files.thumbs[x.id] ? `<img src="${files.thumbs[x.id]}" alt="" class="w-full h-full object-cover">` : `<i data-lucide="${icon}" class="w-5 h-5 text-slate-400" ${img ? `data-thumb="${x.id}"` : ''}></i>`}
          </button>
          <div class="min-w-0 flex-1"><p class="text-xs font-bold truncate">${esc(x.name)}</p>
            <p class="text-[10px] text-slate-500">${fmtSize(x.size)} • ${fmtShort(x.createdAt)}${trash ? ' • ' + FOLDERS[x.category].label : ''}${x.shares.length ? ' • 🔗 ' + x.shares.length + ' link(s)' : ''}</p></div>
        </div>
        <div class="flex gap-1.5 flex-wrap">
          ${trash ? `
            <button onclick="PonteVip.restoreFile(${x.id})" class="${btnGhost} !py-1.5 flex-1">Restaurar</button>
            <button onclick="PonteVip.deleteFile(${x.id}, true)" class="${btnGhost} !py-1.5 text-rose-600">Excluir de vez</button>` : `
            <button onclick="PonteVip.openFile(${x.id})" class="${btnGhost} !py-1.5 flex-1">Abrir</button>
            <button onclick="PonteVip.openFile(${x.id}, true)" class="${btnGhost} !py-1.5" title="Baixar"><i data-lucide="download" class="w-3.5 h-3.5"></i></button>
            <button onclick="PonteVip.shareFile(${x.id})" class="${btnGhost} !py-1.5 flex items-center gap-1"><i data-lucide="link" class="w-3.5 h-3.5"></i>Compartilhar</button>
            <button onclick="PonteVip.deleteFile(${x.id})" class="${btnGhost} !py-1.5 text-rose-600" title="Excluir"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>`}
        </div>
      </div>`;
    }).join('') : `<p class="text-xs text-slate-400 text-center py-6">${trash ? 'A Lixeira está vazia.' : 'Nenhum arquivo nesta pasta ainda.'}</p>`;
    icons();
    loadThumbs();
  }

  // Miniaturas das imagens (o arquivo é privado, então vem pela sessão)
  async function loadThumbs() {
    const list = files.data.files.filter(x => x.mimeType.startsWith('image/') && !files.thumbs[x.id] && x.size < 8 * 1048576).slice(0, 24);
    for (const x of list) {
      try {
        const res = await call(`/files/${x.id}/content`, { raw: true });
        files.thumbs[x.id] = URL.createObjectURL(await res.blob());
        const holder = document.querySelector(`[data-thumb="${x.id}"]`);
        if (holder) holder.outerHTML = `<img src="${files.thumbs[x.id]}" alt="" class="w-full h-full object-cover">`;
      } catch (e) { /* mantém o ícone */ }
    }
  }

  function uploadBlob(blob, category, name, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API}/files?category=${encodeURIComponent(category)}`);
      xhr.setRequestHeader('authorization', 'Bearer ' + localStorage.getItem(SESSION_KEY));
      xhr.setRequestHeader('content-type', blob.type || 'application/octet-stream');
      xhr.setRequestHeader('x-file-name', encodeURIComponent(name));
      if (onProgress) xhr.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data.file);
        else reject(new Error(data.error || (xhr.status === 413 ? 'Arquivo grande demais.' : 'Não foi possível enviar o arquivo.')));
      };
      xhr.onerror = () => reject(new Error('A conexão falhou durante o envio.'));
      xhr.send(blob);
    });
  }

  async function upload(inputEl) {
    const list = [...(inputEl.files || [])];
    inputEl.value = '';
    if (!list.length) return;
    const category = files.folder;
    const max = (files.data && files.data.usage.maxFile) || 50 * 1048576;
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      let file = list[i];
      // Arquivo grande: o Assistente pergunta antes (e pode reduzir fotos)
      if (window.PonteJarvis) file = await PonteJarvis.prepareUpload(file, max);
      else if (file.size > max) { toast(`"${file.name}" passa de 50 MB.`, 'error'); file = null; }
      if (!file) continue;
      $('files-progress').classList.remove('hidden');
      $('files-progress-text').textContent = `Enviando ${i + 1} de ${list.length}: ${file.name}`;
      try {
        await uploadBlob(file, category, file.name, p => { $('files-progress-bar').style.width = Math.round(p * 100) + '%'; });
        ok++;
      } catch (e) { toast(e.message, 'error'); }
    }
    if (ok) {
      if (window.PonteJarvis) PonteJarvis.uploaded(ok, FOLDERS[category].label);
      else toast(ok > 1 ? `${ok} arquivos guardados em ${FOLDERS[category].label}.` : `Arquivo guardado em ${FOLDERS[category].label}.`, 'success');
    }
    openFiles();
  }

  async function fetchFileUrl(id) {
    const res = await call(`/files/${id}/content`, { raw: true });
    return URL.createObjectURL(await res.blob());
  }

  async function openFile(id, download, list) {
    const x = (list || (files.data && files.data.files) || []).find(f => f.id === id) || { id, name: 'arquivo', mimeType: '' };
    try {
      toast('Abrindo...', 'info');
      const url = await fetchFileUrl(id);
      const viewable = x.mimeType.startsWith('image/') || x.mimeType.startsWith('video/');
      if (download || !viewable) {
        const a = document.createElement('a');
        a.href = url; a.download = x.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return;
      }
      openSheet(x.name, x.mimeType.startsWith('image/')
        ? `<img src="${url}" alt="${esc(x.name)}" class="w-full rounded-xl">`
        : `<video src="${url}" controls playsinline class="w-full rounded-xl bg-black"></video>`, () => URL.revokeObjectURL(url));
    } catch (e) { toast(e.message, 'error'); }
  }

  async function deleteFile(id, permanent) {
    const vip = files.data && files.data.vip;
    const x = ((files.data && files.data.files) || []).find(f => f.id === id);
    const what = x ? `o arquivo "${x.name}"` : 'este arquivo';
    let choice;
    if (window.PonteJarvis) {
      choice = await PonteJarvis.confirmDelete(permanent ? { what: x ? `"${x.name}"` : 'Este arquivo', permanentFromTrash: true } : { what, trash: vip });
      if (!choice) return;
      // Sem Plano VIP não há Lixeira: a exclusão é definitiva
      permanent = permanent || choice === 'permanent';
    } else {
      const msg = permanent || !vip ? 'Excluir este arquivo para sempre? Isso não pode ser desfeito.' : 'Mover este arquivo para a Lixeira? Você pode restaurá-lo por 30 dias.';
      if (!confirm(msg)) return;
    }
    try {
      const r = await call(`/files/${id}${permanent ? '?permanent=1' : ''}`, { method: 'DELETE' });
      const done = r.trashed ? 'Arquivo enviado para a Lixeira com segurança. Você pode restaurá-lo por 30 dias.' : 'Arquivo excluído definitivamente.';
      if (window.PonteJarvis) PonteJarvis.say(done, { type: 'success', title: 'Arquivos' }); else toast(done, 'success');
      openFiles();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function restoreFile(id) {
    try { await call(`/files/${id}/restore`, { method: 'POST', body: {} }); toast('Arquivo restaurado.', 'success'); openFiles(); }
    catch (e) { toast(e.message, 'error'); }
  }

  function shareFile(id) {
    const x = files.data.files.find(f => f.id === id);
    if (!x) return;
    if (!files.data.vip) {
      return openSheet('Compartilhar arquivo', `
        <p class="text-xs text-slate-600 dark:text-slate-300">Gerar links de compartilhamento é um recurso do <strong>Plano VIP</strong>. Você escolhe se o link vale 24 horas, 7 dias, 30 dias ou para sempre, e pode desativá-lo quando quiser.</p>
        <button onclick="PonteVip.go('vip')" class="mt-3 w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-300 to-yellow-500 text-forest-900 font-extrabold text-xs">Conhecer o Plano VIP</button>`);
    }
    openSheet('Compartilhar arquivo', `
      <p class="text-xs font-bold truncate mb-2">${esc(x.name)}</p>
      <p class="text-[11px] text-slate-500 mb-2">Quem tiver o link consegue abrir o arquivo, sem precisar de conta. Desative o link quando não precisar mais.</p>
      <div class="grid grid-cols-2 gap-1.5">${[[1, '24 horas'], [7, '7 dias'], [30, '30 dias'], [0, 'Permanente']].map(([d, l]) => `<button onclick="PonteVip.createShare(${id}, ${d})" class="${btnGhost}">${l}</button>`).join('')}</div>
      <div class="mt-3 space-y-1.5">${x.shares.length ? '<p class="text-[11px] font-bold">Links ativos</p>' + x.shares.map(s => `
        <div class="p-2 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 space-y-1">
          <code class="block text-[10px] truncate">${esc(s.url)}</code>
          <div class="flex items-center gap-2 text-[10px]"><span class="flex-1 text-slate-500">${s.expiresAt ? 'Expira em ' + new Date(s.expiresAt).toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }) : 'Permanente'}</span>
          <button onclick="PonteVip.copyLink('${esc(s.url)}')" class="font-bold text-forest-700 dark:text-gold-400">Copiar</button>
          <button onclick="PonteVip.revokeShare(${s.id}, ${id})" class="font-bold text-rose-600">Desativar</button></div>
        </div>`).join('') : ''}</div>`);
  }

  async function createShare(id, days) {
    try {
      const { share } = await call(`/files/${id}/share`, { method: 'POST', body: { days } });
      await copy(share.url, 'Link criado e copiado!');
      await openFiles();
      shareFile(id);
    } catch (e) { toast(e.message, 'error'); }
  }

  async function revokeShare(shareId, fileId) {
    try { await call(`/shares/${shareId}`, { method: 'DELETE' }); toast('Link desativado.', 'success'); await openFiles(); shareFile(fileId); }
    catch (e) { toast(e.message, 'error'); }
  }

  // Administração: documentos enviados por quem pediu a verificação
  let adminDocs = [];
  async function openAccountDocs(accountId, name) {
    try {
      adminDocs = await call(`/admin/accounts/${accountId}/files`);
      openSheet('Documentos • ' + name, adminDocs.length ? `<div class="space-y-1.5">${adminDocs.map(x => `
        <div class="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] text-xs">
          <i data-lucide="${x.mimeType === 'application/pdf' ? 'file-text' : 'image'}" class="w-4 h-4 text-slate-400 shrink-0"></i>
          <span class="flex-1 min-w-0 truncate">${esc(x.name)} <span class="text-[10px] text-slate-400">• ${fmtShort(x.createdAt)}</span></span>
          <button onclick="PonteVip.openAdminDoc(${x.id})" class="font-bold text-forest-700 dark:text-gold-400">Abrir</button>
        </div>`).join('')}</div>` : '<p class="text-xs text-slate-400">Esta conta ainda não enviou documentos na pasta Verificação de Meus Arquivos.</p>');
    } catch (e) { toast(e.message, 'error'); }
  }

  // ------------------------------------------------------------------------
  // Voz profissional do Assistente (Plano VIP)
  // ------------------------------------------------------------------------
  const voicePrefs = Object.assign({ gender: 'female', voiceURI: '', autoSpeak: true, rate: 0.95 },
    (() => { try { return JSON.parse(localStorage.getItem(VOICE_KEY)) || {}; } catch (e) { return {}; } })());
  const saveVoice = () => { try { localStorage.setItem(VOICE_KEY, JSON.stringify(voicePrefs)); } catch (e) { /* ignore */ } };
  const FEMALE = /francisca|thalita|luciana|maria|vit[oó]ria|fernanda|leila|helo|brenda|elza|giovanna|let[ií]cia|manuela|yara|raquel|joana|camila|female|feminin|mulher|woman/i;
  const MALE = /ant[oô]nio|daniel|felipe|ricardo|f[aá]bio|humberto|donato|j[uú]lio|nicolau|val[eé]rio|macerio|duarte|cristiano|male\b|masculin|homem|\bman\b/i;

  function ptVoices() {
    const all = (window.speechSynthesis && speechSynthesis.getVoices()) || [];
    const br = all.filter(v => /^pt[-_]BR/i.test(v.lang));
    return br.length ? br : all.filter(v => /^pt/i.test(v.lang));
  }
  const genderOf = v => (MALE.test(v.name) && !/female/i.test(v.name) ? 'male' : FEMALE.test(v.name) ? 'female' : '');
  // Prefere vozes neurais/naturais, que soam mais humanas
  const quality = v => (/natural|neural/i.test(v.name) ? 6 : 0) + (/online/i.test(v.name) ? 3 : 0) + (/premium|enhanced|aprimorad|melhorad/i.test(v.name) ? 5 : 0) + (/google/i.test(v.name) ? 2 : 0) + (v.localService === false ? 1 : 0) + (/^pt[-_]BR/i.test(v.lang) ? 2 : 0);

  function pickVipVoice(gender = voicePrefs.gender) {
    const list = ptVoices();
    const chosen = list.find(v => v.voiceURI === voicePrefs.voiceURI && (genderOf(v) === gender || !genderOf(v)));
    if (chosen) return { voice: chosen, exact: genderOf(chosen) === gender };
    const same = list.filter(v => genderOf(v) === gender).sort((a, b) => quality(b) - quality(a));
    if (same.length) return { voice: same[0], exact: true };
    const any = list.filter(v => genderOf(v) !== (gender === 'male' ? 'female' : 'male')).sort((a, b) => quality(b) - quality(a));
    return { voice: any[0] || list[0] || null, exact: false };
  }

  // Texto limpo para a fala: sem markdown, links ou emojis
  function speechText(text) {
    return String(text || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_`#>|~]/g, '')
      .replace(/^\s*[-•]\s+/gm, '')
      .replace(/^\s*\d+\.\s+/gm, '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/\s*\n+\s*/g, '. ')
      .replace(/\.{2,}/g, '.')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function chunks(text) {
    const parts = text.match(/[^.!?;:]+[.!?;:]*/g) || [text];
    const out = [];
    let cur = '';
    for (const p of parts) {
      if ((cur + p).length > 200 && cur) { out.push(cur.trim()); cur = ''; }
      cur += p;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  let speakingId = 0;
  function vipSpeak(text, { gender, onEnd } = {}) {
    if (!window.speechSynthesis) { toast('Este navegador não tem leitura em voz alta.', 'error'); return; }
    const clean = speechText(text);
    if (!clean) return;
    speechSynthesis.cancel();
    const id = ++speakingId;
    const g = gender || voicePrefs.gender;
    const { voice, exact } = pickVipVoice(g);
    const list = chunks(clean);
    setSpeaking(true);
    list.forEach((part, i) => {
      const u = new SpeechSynthesisUtterance(part);
      u.lang = 'pt-BR';
      if (voice) u.voice = voice;
      u.rate = voicePrefs.rate;
      // Sem voz masculina no aparelho: grave levemente a voz disponível
      u.pitch = g === 'male' ? (exact ? 0.95 : 0.78) : 1.02;
      if (i === list.length - 1) u.onend = u.onerror = () => { if (id === speakingId) { setSpeaking(false); onEnd && onEnd(); } };
      speechSynthesis.speak(u);
    });
  }
  function stopSpeaking() { speakingId++; try { speechSynthesis.cancel(); } catch (e) { /* ignore */ } setSpeaking(false); }
  function setSpeaking(on) {
    document.querySelectorAll('[data-vip-stop]').forEach(b => b.classList.toggle('hidden', !on));
  }

  const SAMPLE = 'Olá! Eu sou o Assistente do A PONTE. Estou aqui para ajudar você com clareza e tranquilidade, por texto ou por voz.';

  function voiceSettingsHtml(compact) {
    const list = ptVoices();
    const g = voicePrefs.gender;
    const options = list.filter(v => genderOf(v) === g || !genderOf(v)).sort((a, b) => quality(b) - quality(a));
    const genderBtn = (k, label) => `<button type="button" onclick="PonteVip.setVoice('gender','${k}')" class="py-2 rounded-lg text-xs font-bold ${g === k ? 'bg-white dark:bg-[#111F19] text-forest-700 dark:text-gold-400 shadow-sm' : 'text-slate-500'}">${label}</button>`;
    return `
      <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1410]">${genderBtn('female', '👩 Voz feminina')}${genderBtn('male', '👨 Voz masculina')}</div>
      ${compact ? '' : `
      <label class="block text-[11px] font-semibold">Voz do aparelho
        <select onchange="PonteVip.setVoice('voiceURI', this.value)" class="${input} mt-1 !py-2 text-xs">
          <option value="">Automática (a mais natural disponível)</option>
          ${options.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === voicePrefs.voiceURI ? 'selected' : ''}>${esc(v.name)}${quality(v) >= 5 ? ' ★' : ''}</option>`).join('')}
        </select></label>
      <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1410]">
        ${[[0.9, 'Calma'], [1, 'Normal']].map(([r, l]) => `<button type="button" onclick="PonteVip.setVoice('rate', ${r})" class="py-1.5 rounded-lg text-[11px] font-bold ${Math.abs(voicePrefs.rate - r) < 0.06 ? 'bg-white dark:bg-[#111F19] text-forest-700 dark:text-gold-400 shadow-sm' : 'text-slate-500'}">Ritmo ${l}</button>`).join('')}
      </div>`}
      <div class="flex gap-1.5">
        <button type="button" onclick="PonteVip.sample()" class="${btnGhost} flex-1 flex items-center justify-center gap-1.5 !py-1.5"><i data-lucide="volume-2" class="w-3.5 h-3.5"></i>Ouvir amostra</button>
        <button type="button" data-vip-stop onclick="PonteVip.stop()" class="hidden ${btnGhost} !py-1.5 text-rose-600">Parar</button>
      </div>
      ${list.length ? '' : '<p class="text-[10px] text-amber-600">Este aparelho não tem vozes em português instaladas. Instale nas configurações de voz/acessibilidade do celular.</p>'}`;
  }

  function setVoice(key, value) {
    voicePrefs[key] = value;
    if (key === 'gender') voicePrefs.voiceURI = '';
    saveVoice();
    renderVipPage();
    renderAssistantVoiceBar(true);
    if (key !== 'autoSpeak') vipSpeak(key === 'gender' ? (value === 'male' ? 'Voz masculina selecionada.' : 'Voz feminina selecionada.') : 'Assim fica a minha voz.');
  }

  // Integração com o Assistente da Rede: lê a resposta em voz alta (só Plano VIP)
  function lastAssistantMessage() {
    try { const m = (JSON.parse(localStorage.getItem(ASSIST_KEY)) || {}).messages || []; return m[m.length - 1] || null; } catch (e) { return null; }
  }
  const originalAsk = window.askAssistant;
  if (typeof originalAsk === 'function') {
    window.askAssistant = async function () {
      const before = lastAssistantMessage();
      if (isVip()) stopSpeaking();
      await originalAsk.apply(this, arguments);
      const after = lastAssistantMessage();
      if (isVip() && voicePrefs.autoSpeak && after && after.role === 'assistant' && after !== before && (!before || after.content !== before.content)) {
        vipSpeak(after.content);
      }
    };
  }

  function renderAssistantVoiceBar(force) {
    const area = $('assistente-chat-area');
    if (!area) return;
    let bar = $('vip-voice-bar');
    if (!isVip()) { if (bar) bar.remove(); const mic = $('vip-assist-mic'); if (mic) mic.remove(); return; }
    if (bar && !force) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'vip-voice-bar';
      area.insertBefore(bar, area.firstChild);
    }
    bar.className = 'px-3 py-2 border-b border-gold-200 dark:border-gold-400/20 bg-gold-50/70 dark:bg-gold-400/5 flex items-center gap-2 text-[11px]';
    bar.innerHTML = `
      <span class="font-extrabold text-gold-700 dark:text-gold-300 flex items-center gap-1 shrink-0"><i data-lucide="crown" class="w-3.5 h-3.5"></i>Voz VIP</span>
      <div class="flex gap-1 p-0.5 rounded-lg bg-white/70 dark:bg-[#0B1410]">
        ${[['female', 'Feminina'], ['male', 'Masculina']].map(([k, l]) => `<button type="button" onclick="PonteVip.setVoice('gender','${k}')" class="px-2 py-1 rounded-md font-bold ${voicePrefs.gender === k ? 'bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900' : 'text-slate-500'}">${l}</button>`).join('')}
      </div>
      <label class="flex items-center gap-1 ml-auto cursor-pointer"><input type="checkbox" ${voicePrefs.autoSpeak ? 'checked' : ''} onchange="PonteVip.setVoice('autoSpeak', this.checked)" class="accent-emerald-700">Ler respostas</label>
      <button type="button" data-vip-stop onclick="PonteVip.stop()" class="hidden px-2 py-1 rounded-md bg-rose-600 text-white font-bold">Parar</button>`;
    // Microfone: pergunte falando
    const send = $('assistente-send');
    if (SpeechRec && send && !$('vip-assist-mic')) {
      send.insertAdjacentHTML('beforebegin', `<button id="vip-assist-mic" type="button" onclick="PonteVip.assistMic()" title="Perguntar por voz" class="shrink-0 w-10 h-10 rounded-full border border-gold-300 dark:border-gold-400/40 text-gold-700 dark:text-gold-300 flex items-center justify-center"><i data-lucide="mic" class="w-4 h-4"></i></button>`);
    }
    icons();
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognizer = null;
  function listen(onText, btn) {
    if (!SpeechRec) return toast('Este navegador não reconhece fala. Digite a pergunta.', 'error');
    if (recognizer) { recognizer.stop(); return; }
    stopSpeaking();
    recognizer = new SpeechRec();
    recognizer.lang = 'pt-BR';
    recognizer.interimResults = false;
    if (btn) btn.classList.add('bg-rose-600', 'text-white');
    recognizer.onresult = e => { const t = e.results[0][0].transcript; if (t) onText(t); };
    recognizer.onerror = () => toast('Não consegui ouvir. Tente de novo.', 'error');
    recognizer.onend = () => { recognizer = null; if (btn) btn.classList.remove('bg-rose-600', 'text-white'); };
    try { recognizer.start(); toast('Pode falar...', 'info'); } catch (e) { recognizer = null; }
  }

  // ------------------------------------------------------------------------
  // Lives: gravação e Assistente com voz (VIP)
  // ------------------------------------------------------------------------
  const rec = { recorder: null, chunks: [], size: 0, started: 0, timer: null };
  const MAX_REC = 48 * 1048576;

  function mountLiveTools() {
    const switchBtn = document.querySelector('#real-live-studio button[onclick="switchLiveCamera()"]');
    if (!switchBtn || $('btn-live-record')) return;
    switchBtn.insertAdjacentHTML('beforebegin', `
      <button id="btn-live-assist" onclick="PonteVip.toggleLiveAssist()" title="Assistente (Plano VIP)" class="p-2 rounded-xl bg-black/70 text-gold-300 text-xs"><i data-lucide="sparkles" class="w-4 h-4"></i></button>
      <button id="btn-live-record" onclick="PonteVip.toggleRecording()" title="Gravar a live em Meus Arquivos" class="px-2.5 py-2 rounded-xl bg-black/70 text-white text-[11px] font-bold flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-rose-500"></span><span id="live-record-label">Gravar</span></button>`);
    const stage = $('local-live-video').parentElement;
    stage.insertAdjacentHTML('beforeend', `
      <div id="live-assist-panel" class="hidden absolute top-16 left-3 right-3 p-3 rounded-2xl bg-black/80 border border-gold-400/50 text-white space-y-2">
        <div class="flex items-center justify-between gap-2"><span class="text-[11px] font-extrabold text-gold-300 flex items-center gap-1"><i data-lucide="crown" class="w-3.5 h-3.5"></i>Assistente • Voz VIP</span>
          <div class="flex items-center gap-1">${[['female', '👩'], ['male', '👨']].map(([k, l]) => `<button type="button" data-live-gender="${k}" onclick="PonteVip.liveGender('${k}')" class="px-2 py-0.5 rounded-md text-xs">${l}</button>`).join('')}
          <button type="button" data-vip-stop onclick="PonteVip.stop()" class="hidden px-2 py-0.5 rounded-md bg-rose-600 text-[10px] font-bold">Parar</button></div></div>
        <div id="live-assist-answer" class="max-h-28 overflow-y-auto text-xs leading-relaxed text-slate-100">Pergunte por texto ou voz. A resposta é falada para você e para quem assiste.</div>
        <form onsubmit="PonteVip.liveAsk(event)" class="flex gap-1.5">
          <input id="live-assist-input" maxlength="500" placeholder="Ex.: descreva este produto em 2 frases" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs focus:outline-none">
          ${SpeechRec ? '<button type="button" id="live-assist-mic" onclick="PonteVip.liveMic()" class="px-2.5 rounded-xl bg-white/10 border border-white/20" title="Falar"><i data-lucide="mic" class="w-4 h-4"></i></button>' : ''}
          <button class="px-3 py-2 rounded-xl bg-gold-400 text-forest-900 font-extrabold text-xs">OK</button>
        </form>
      </div>`);
    icons();
  }

  function liveGenderUi() {
    document.querySelectorAll('[data-live-gender]').forEach(b => b.classList.toggle('bg-gold-400', b.dataset.liveGender === voicePrefs.gender));
  }

  function toggleLiveAssist() {
    if (!appState.features.aiAssistant) return toast('Assistente de IA desligado no Painel de Controle.', 'error');
    if (!isVip()) return toast('O Assistente com voz nas Lives é exclusivo do Plano VIP (Perfil → Plano VIP).', 'info');
    const p = $('live-assist-panel');
    p.classList.toggle('hidden');
    liveGenderUi();
    if (!p.classList.contains('hidden')) $('live-assist-input').focus();
    else stopSpeaking();
  }

  const liveChat = [];
  async function liveAsk(event, spoken) {
    if (event) event.preventDefault();
    const inputEl = $('live-assist-input');
    const q = String(spoken || inputEl.value).trim().slice(0, 500);
    if (!q) return;
    inputEl.value = '';
    const box = $('live-assist-answer');
    box.textContent = 'Pensando…';
    liveChat.push({ role: 'user', content: q });
    let reply = '';
    try {
      const res = await fetch(API + '/assistente', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userName: (appState.currentUser.name || '').split(' ')[0], messages: liveChat.slice(-8) })
      });
      if (!res.ok || !res.body) throw new Error('A conexão falhou por um instante.');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const handle = line => {
        if (!line.trim()) return;
        try { const ev = JSON.parse(line); if (ev.t === 'text') { reply += ev.v; box.textContent = speechText(reply) || reply; box.scrollTop = box.scrollHeight; } } catch (e) { /* ignore */ }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n'); buf = parts.pop(); parts.forEach(handle);
      }
      handle(buf);
      if (!reply.trim()) throw new Error('Não recebi uma resposta.');
      liveChat.push({ role: 'assistant', content: reply });
      vipSpeak(reply);
    } catch (e) {
      liveChat.pop();
      box.textContent = e.message + ' Tente de novo.';
    }
  }

  function pickRecMime() {
    const list = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    return (window.MediaRecorder && MediaRecorder.isTypeSupported && list.find(t => MediaRecorder.isTypeSupported(t))) || '';
  }

  function toggleRecording() {
    if (rec.recorder) return stopRecording();
    if (!window.MediaRecorder) return toast('Este navegador não grava vídeo. Tente pelo Chrome.', 'error');
    if (!loggedIn()) return toast('Entre na sua conta para gravar.', 'info');
    if (typeof activeMediaStream === 'undefined' || !activeMediaStream) return toast('Abra a câmera da live primeiro.', 'error');
    const mimeType = pickRecMime();
    try {
      rec.recorder = new MediaRecorder(activeMediaStream, mimeType ? { mimeType, videoBitsPerSecond: 1_000_000 } : undefined);
    } catch (e) { rec.recorder = null; return toast('Não foi possível iniciar a gravação.', 'error'); }
    rec.chunks = []; rec.size = 0; rec.started = Date.now();
    rec.recorder.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      rec.chunks.push(e.data); rec.size += e.data.size;
      if (rec.size > MAX_REC && rec.recorder && rec.recorder.state === 'recording') { toast('Limite de 48 MB atingido. Salvando a gravação.', 'info'); stopRecording(); }
    };
    const r = rec.recorder;
    r.onstop = () => saveRecording(r.mimeType || mimeType || 'video/webm');
    r.start(2000);
    rec.timer = setInterval(() => {
      const s = Math.floor((Date.now() - rec.started) / 1000);
      const l = $('live-record-label'); if (l) l.textContent = `REC ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }, 500);
    $('btn-live-record').classList.add('bg-rose-600');
    toast('Gravando. Toque de novo para parar e salvar em Meus Arquivos.', 'success');
  }

  function stopRecording() {
    if (!rec.recorder) return;
    try { if (rec.recorder.state !== 'inactive') rec.recorder.stop(); } catch (e) { /* ignore */ }
    clearInterval(rec.timer);
    const l = $('live-record-label'); if (l) l.textContent = 'Gravar';
    if ($('btn-live-record')) $('btn-live-record').classList.remove('bg-rose-600');
  }

  async function saveRecording(mime) {
    const blob = new Blob(rec.chunks, { type: mime.split(';')[0] });
    rec.recorder = null; rec.chunks = [];
    if (!blob.size) return;
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const stamp = new Date().toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).replace(/[/:]/g, '-').replace(', ', ' ');
    toast('Enviando a gravação para Meus Arquivos...', 'info');
    try {
      await uploadBlob(blob, 'lives', `Live ${stamp}.${ext}`);
      if (window.PonteJarvis) PonteJarvis.uploaded(1, 'Gravações de lives'); else toast('Gravação salva em Meus Arquivos → Gravações de lives.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }

  // A live pode ser encerrada por outros caminhos: salva a gravação antes
  const originalStopLive = stopRealLiveStream;
  stopRealLiveStream = function () {
    if (rec.recorder) stopRecording();
    if ($('live-assist-panel')) { $('live-assist-panel').classList.add('hidden'); }
    return originalStopLive.apply(this, arguments);
  };
  const originalSwitchCam = switchLiveCamera;
  switchLiveCamera = function () {
    if (rec.recorder) { stopRecording(); toast('Gravação salva antes de virar a câmera.', 'info'); }
    return originalSwitchCam.apply(this, arguments);
  };

  // ------------------------------------------------------------------------
  // Página do Plano VIP
  // ------------------------------------------------------------------------
  let vipPay = 'pix';
  // Planos: Plano VIP (R$ 29,90 • 30 dias) e VIP Prêmio (R$ 35,00 • 40 dias: VIP + Vendedor Verificado)
  const PLANS = {
    vip: { label: 'Plano VIP', emoji: '👑', price: 'R$ 29,90', days: 30, img: '/img/pix-vip.svg', pix: PIX_VIP,
      text: 'Assistente com voz profissional, 2 GB, links de compartilhamento e Lixeira.' },
    premio: { label: 'VIP Prêmio', emoji: '💎', price: 'R$ 35,00', days: 40, img: '/img/pix-premio.svg', pix: PIX_PREMIO,
      text: 'Tudo do Plano VIP + selo de Vendedor Verificado (vender no Mercado e fazer lives). Nível máximo, por 40 dias.' }
  };
  let vipPlan = 'vip';
  const planStatus = acc => {
    const v = (acc && acc.verification) || {};
    return { vip: v.vip || { status: 'none' }, premio: v.premio || { status: 'none' } };
  };

  function renderVipPage() {
    const box = $('vip-content');
    if (!box) return;
    const acc = account();
    const { vip: st, premio: pst } = planStatus(acc);
    const admin = isAdmin();
    const active = isVip();
    const pending = st.status === 'pending' || pst.pending || pst.status === 'pending';
    const P = PLANS[vipPlan];
    const statusHtml = admin ? '<p class="text-xs font-bold">✓ Incluído na sua conta de Administrador (nível máximo).</p>'
      : pst.status === 'active' ? `<p class="text-xs font-bold">💎 VIP Prêmio ativo até ${fmtShort(pst.expiresAt)} • nível máximo.</p>`
      : st.status === 'active' ? `<p class="text-xs font-bold">✓ Plano VIP ativo até ${fmtShort(st.expiresAt)}</p>`
      : pending ? '<p class="text-xs font-bold">⏳ Pagamento em análise. Você recebe um aviso assim que o plano for ativado.</p>'
      : st.status === 'expired' || pst.status === 'expired' ? '<p class="text-xs font-bold">Seu plano venceu. Renove para continuar com os recursos VIP.</p>' : '';
    const benefits = [
      ['audio-lines', 'Assistente com voz profissional', 'O mesmo Assistente que já responde por texto, agora com voz feminina ou masculina, calma, clara e natural. Funciona na Rede e nas Lives, e também fala os avisos da plataforma.'],
      ['hard-drive', '2 GB de armazenamento', 'Dez vezes o espaço gratuito (200 MB) para fotos, documentos, produtos e gravações de lives.'],
      ['link', 'Compartilhamento de arquivos', 'Links de 24 horas, 7 dias, 30 dias ou permanentes, que você pode desativar quando quiser.'],
      ['shield-check', 'Backup e controle de acesso', 'Arquivos excluídos ficam 30 dias na Lixeira para restaurar. Todo arquivo é privado: só abre quem você autorizar.'],
      ['calendar-clock', 'Tudo integrado', 'Agendamento, arquivos e Assistente no mesmo lugar.']
    ];
    const canBuy = !admin && !pending;
    box.innerHTML = `
      <div class="rounded-2xl p-4 bg-gradient-to-br from-forest-700 to-forest-900 text-white border border-gold-400 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-gradient-to-r from-amber-300 to-yellow-500 text-forest-900">${P.emoji} ${P.label.toUpperCase()}</span>
          <span class="text-right"><span class="block text-2xl font-extrabold text-gold-300 leading-none">${P.price}</span><span class="text-[10px] text-slate-200">por ${P.days} dias</span></span>
        </div>
        <p class="text-sm font-bold">Seu Assistente, agora com voz profissional.</p>
        ${statusHtml}
        <p class="text-[10px] text-slate-300">O Assistente por texto continua gratuito para todos, exatamente como hoje.</p>
      </div>

      ${admin ? '' : `<div class="${card} p-4 space-y-2">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="layers" class="w-4 h-4"></i>Escolha o seu plano</h3>
        ${Object.entries(PLANS).map(([k, p]) => `
          <button type="button" onclick="PonteVip.setPlan('${k}')" class="w-full text-left p-3 rounded-2xl border transition flex gap-3 ${vipPlan === k ? 'border-gold-400 bg-gold-50/70 dark:bg-gold-400/10 ring-2 ring-gold-400/30' : 'border-slate-200 dark:border-emerald-950'}">
            <span class="text-xl leading-none mt-0.5">${p.emoji}</span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center justify-between gap-2"><span class="text-xs font-extrabold">${p.label}${k === 'premio' ? ' <span class="ml-1 px-1.5 py-0.5 rounded-full text-[9px] bg-forest-700 text-gold-300 align-middle">NÍVEL MÁXIMO</span>' : ''}</span>
              <span class="text-xs font-extrabold text-gold-700 dark:text-gold-300 shrink-0">${p.price} <span class="font-semibold text-[10px] text-slate-500">• ${p.days} dias</span></span></span>
              <span class="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">${p.text}</span>
            </span>
          </button>`).join('')}
      </div>`}

      <div class="${card} p-4 space-y-3">${benefits.map(([i, t, s]) => `
        <div class="flex gap-3"><span class="w-8 h-8 rounded-xl bg-gold-50 dark:bg-gold-400/10 text-gold-700 dark:text-gold-300 flex items-center justify-center shrink-0"><i data-lucide="${i}" class="w-4 h-4"></i></span>
        <div><p class="text-xs font-bold">${t}</p><p class="text-[11px] text-slate-500 dark:text-slate-400">${s}</p></div></div>`).join('')}
        ${vipPlan === 'premio' ? `<div class="flex gap-3"><span class="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0"><i data-lucide="badge-check" class="w-4 h-4"></i></span>
        <div><p class="text-xs font-bold">Selo de Vendedor Verificado (só no VIP Prêmio)</p><p class="text-[11px] text-slate-500 dark:text-slate-400">Libera anúncios no Mercado e as lives, com o selo verde no perfil e nos posts, pelos mesmos 40 dias.</p></div></div>` : ''}
      </div>

      <div class="${card} p-4 space-y-3">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="audio-lines" class="w-4 h-4"></i>Voz do Assistente</h3>
        <p class="text-[11px] text-slate-500">${active ? 'Escolha a voz. As respostas do Assistente são lidas automaticamente na Rede e nas Lives.' : 'Ouça como fica antes de assinar.'}</p>
        ${voiceSettingsHtml(false)}
        ${active ? `<button onclick="openRede('assistente')" class="${btnPrimary} w-full">Abrir o Assistente</button>` : ''}
      </div>

      ${canBuy && !active ? subscribeHtml(acc) : ''}
      ${canBuy && active ? `<button onclick="PonteVip.showSubscribe()" class="${btnGhost} w-full">Renovar ou mudar de plano</button><div id="vip-renew"></div>` : ''}`;
    icons();
  }

  function subscribeHtml(acc) {
    const P = PLANS[vipPlan];
    return `
      <form id="vip-form" onsubmit="PonteVip.subscribe(event)" class="${card} p-4 space-y-3">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="qr-code" class="w-4 h-4"></i>Assinar o ${P.label}</h3>
        <ol class="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5 list-decimal pl-4">
          <li>Pague <strong>${P.price}</strong> pelo Pix (QR Code ou Copia e Cola).</li>
          <li>Preencha os dados abaixo e envie.</li>
          <li>A administração confirma o pagamento e o plano é ativado por ${P.days} dias. Você recebe um aviso.</li>
          ${vipPlan === 'premio' ? '<li>Para o selo de Vendedor Verificado, guarde a foto do seu documento em <strong>Meus Arquivos → Verificação</strong>.</li>' : ''}
        </ol>
        <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1410] text-xs font-bold">
          ${[['pix', 'Pix'], ['mercadopago', 'Mercado Pago']].map(([k, l]) => `<button type="button" onclick="PonteVip.setPay('${k}')" class="py-2 rounded-lg ${vipPay === k ? 'bg-white dark:bg-[#111F19] text-forest-700 dark:text-gold-400 shadow-sm' : 'text-slate-500'}">${l}</button>`).join('')}
        </div>
        <div class="flex justify-center"><img src="${P.img}" alt="QR Code Pix de ${P.price} para o ${P.label}" width="200" height="200" class="w-48 h-48 rounded-xl border border-slate-200 bg-white p-1"></div>
        <p class="text-[10px] text-slate-500 text-center">${vipPay === 'mercadopago' ? 'No app do Mercado Pago, toque em Pix → Pagar com QR Code e escaneie, ou use o Copia e Cola.' : 'No app do seu banco, escolha Pix → Ler QR Code, ou use o Copia e Cola.'}</p>
        <div class="flex gap-1.5"><code class="flex-1 min-w-0 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 text-[10px] break-all max-h-16 overflow-y-auto">${P.pix}</code>
          <button type="button" onclick="PonteVip.copyPix()" class="${btnPrimary} shrink-0">Copiar</button></div>
        <label class="block text-[11px] font-semibold">Nome completo<input id="vip-fullname" required minlength="3" maxlength="120" value="${esc((acc && acc.name) || '')}" class="${input} mt-1"></label>
        <label class="block text-[11px] font-semibold">Confirme o e-mail da sua conta<input id="vip-email" type="email" required class="${input} mt-1"></label>
        <label class="block text-[11px] font-semibold">Telefone (opcional)<input id="vip-phone" maxlength="30" inputmode="tel" class="${input} mt-1"></label>
        <label class="block text-[11px] font-semibold">Código ou nome no comprovante (opcional)<input id="vip-payref" maxlength="160" class="${input} mt-1" placeholder="Ajuda a localizar o seu pagamento"></label>
        ${vipPlan === 'premio' ? '<label class="flex items-start gap-2 text-xs"><input id="vip-truth" type="checkbox" class="mt-0.5 accent-emerald-700"><span>Declaro que as informações são verdadeiras (necessário para o selo de Vendedor Verificado).</span></label>' : ''}
        <label class="flex items-start gap-2 text-xs"><input id="vip-paid" type="checkbox" class="mt-0.5 accent-emerald-700"><span>Já fiz o pagamento de ${P.price}.</span></label>
        <p id="vip-error" class="hidden text-xs text-rose-600"></p>
        <button id="vip-submit" class="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-300 to-yellow-500 text-forest-900 font-extrabold text-xs">Enviar pedido do ${P.label}</button>
      </form>`;
  }

  async function subscribe(event) {
    event.preventDefault();
    const P = PLANS[vipPlan];
    const err = $('vip-error');
    err.classList.add('hidden');
    if (vipPlan === 'premio' && !$('vip-truth').checked) { err.textContent = 'Confirme que as informações são verdadeiras.'; err.classList.remove('hidden'); return; }
    if (!$('vip-paid').checked) { err.textContent = `Marque "Já fiz o pagamento" depois de pagar os ${P.price}.`; err.classList.remove('hidden'); return; }
    const btn = $('vip-submit');
    btn.disabled = true; btn.textContent = 'Enviando...';
    try {
      const { account: acc } = await call('/verifications', {
        method: 'POST',
        body: { kind: vipPlan, fullName: $('vip-fullname').value, emailConfirm: $('vip-email').value, phone: $('vip-phone').value, paymentMethod: vipPay, paymentReference: $('vip-payref').value, paid: true }
      });
      if (window.PonteConta) PonteConta.storeAccount(acc);
      const msg = `Pedido do ${P.label} enviado! Assim que o pagamento for confirmado, o plano é ativado por ${P.days} dias e eu aviso você.`;
      if (window.PonteJarvis) PonteJarvis.say(msg, { type: 'success', title: P.label }); else toast(msg, 'success');
      renderVipPage();
    } catch (e) {
      err.textContent = e.message; err.classList.remove('hidden');
      btn.disabled = false; btn.textContent = `Enviar pedido do ${P.label}`;
    }
  }

  function updateShortcuts() {
    const sub = $('shortcut-sub-vip');
    if (!sub) return;
    const acc = account();
    const { vip: st, premio: pst } = planStatus(acc);
    sub.textContent = isAdmin() ? 'Incluído (Admin)'
      : pst.status === 'active' ? 'Prêmio até ' + fmtShort(pst.expiresAt)
      : isVip() ? 'Ativo até ' + fmtShort(st.expiresAt)
      : st.status === 'pending' || pst.status === 'pending' ? 'Em análise' : 'Voz profissional';
  }

  // ------------------------------------------------------------------------
  // API pública do módulo
  // ------------------------------------------------------------------------
  window.PonteVip = {
    closeSheet,
    go(tab) { closeSheet(); if (MY_TABS.includes(tab) || ['admin', 'profile', 'feed', 'rede', 'lives', 'market'].includes(tab)) switchTab(tab); },
    openNotifications,
    agendaWeek,
    agendaDay(date) { agenda.date = date; renderSlots(); },
    agendaSlot,
    bookForm,
    book,
    blockSlot,
    cancelForm,
    cancel,
    downloadIcs,
    showAppointment,
    feedUrl,
    copyFeed: () => copy(agenda.feedUrl, 'Link copiado! Cole no seu calendário.'),
    saveSettings,
    openFiles,
    upload,
    openFile,
    deleteFile,
    restoreFile,
    shareFile,
    createShare,
    revokeShare,
    copyLink: url => copy(url, 'Link copiado!'),
    openAccountDocs,
    openAdminDoc: id => openFile(id, false, adminDocs),
    setVoice,
    sample: () => vipSpeak(SAMPLE),
    stop: stopSpeaking,
    speak: vipSpeak,
    assistMic() {
      listen(t => window.askAssistant(t), $('vip-assist-mic'));
    },
    toggleLiveAssist,
    liveAsk,
    liveMic() { listen(t => liveAsk(null, t), $('live-assist-mic')); },
    liveGender(g) { voicePrefs.gender = g; voicePrefs.voiceURI = ''; saveVoice(); liveGenderUi(); vipSpeak(g === 'male' ? 'Voz masculina.' : 'Voz feminina.'); },
    toggleRecording,
    setPay(m) { vipPay = m; renderVipPage(); },
    copyPix: () => copy(PLANS[vipPlan].pix, 'Pix Copia e Cola copiado!'),
    setPlan(k) {
      if (!PLANS[k]) return;
      const renewOpen = !!($('vip-renew') && $('vip-renew').dataset.open);
      vipPlan = k; renderVipPage();
      if (renewOpen) PonteVip.showSubscribe();
    },
    subscribe,
    showSubscribe() { const r = $('vip-renew'); if (r) { r.dataset.open = '1'; r.innerHTML = subscribeHtml(account()); icons(); } },
    isVip
  };

  // ------------------------------------------------------------------------
  // Integração com renderAll e com a Rede
  // ------------------------------------------------------------------------
  const previousRenderAll = renderAll;
  renderAll = function () {
    previousRenderAll.apply(this, arguments);
    updateShortcuts();
    renderAssistantVoiceBar();
    if ($('tab-vip') && !$('tab-vip').classList.contains('hidden') && !document.activeElement?.closest?.('#vip-form')) renderVipPage();
  };

  if (typeof window.showRedeView === 'function') {
    const originalShowRedeView = window.showRedeView;
    window.showRedeView = function (view) {
      const r = originalShowRedeView.apply(this, arguments);
      if (view === 'assistente') renderAssistantVoiceBar();
      else if (isVip()) stopSpeaking();
      return r;
    };
  }

  mountPages();
  mountLiveTools();

  window.addEventListener('DOMContentLoaded', () => {
    mountPages();
    mountLiveTools();
    icons();
    if (window.speechSynthesis) {
      speechSynthesis.getVoices();
      speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', () => {
        if ($('tab-vip') && !$('tab-vip').classList.contains('hidden')) renderVipPage();
      });
    }
    loadNotifications();
    setInterval(() => { if (!document.hidden) loadNotifications(); }, 60000);
    // Link direto: /#agenda, /#arquivos ou /#vip
    const hash = location.hash.replace('#', '');
    if (MY_TABS.includes(hash) && loggedIn()) setTimeout(() => switchTab(hash), 300);
  });
})();
