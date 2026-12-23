/* ==========================================================================
   A PONTE — Central de suporte por chamados autenticados
   ========================================================================== */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = () => window.lucide && lucide.createIcons();
  const toast = (message, type = 'info') => window.showToast && showToast(message, type);
  const account = () => window.PonteConta && PonteConta.account();
  const admin = () => !!(account() && account().role === 'admin');
  const card = 'bg-white dark:bg-[#111F19] clean-card border-slate-200 dark:border-emerald-950 rounded-2xl';
  const button = 'px-3 py-2 rounded-xl bg-forest-700 dark:bg-gold-400 text-white dark:text-forest-900 font-bold text-xs disabled:opacity-50';
  const input = 'w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B1410] border border-slate-200 dark:border-emerald-900 text-sm focus:outline-none focus:border-forest-600 dark:focus:border-gold-400/60';

  const state = { open: false, tickets: [], ticket: null, messages: [] };

  function mount() {
    if ($('support-overlay')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div id="support-overlay" class="hidden fixed inset-0 z-[58] bg-black/60 flex items-stretch sm:items-center justify-center sm:p-4">
        <div class="w-full sm:max-w-xl h-full sm:h-[86vh] bg-[#F7F5EE] dark:bg-[#0B1410] sm:rounded-3xl overflow-hidden flex flex-col shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="support-title">
          <header class="px-4 py-3 bg-gradient-to-br from-forest-800 to-forest-700 text-white flex items-center gap-3">
            <span class="w-10 h-10 rounded-xl bg-white/10 text-gold-300 flex items-center justify-center"><i data-lucide="life-buoy" class="w-5 h-5"></i></span>
            <div class="flex-1 min-w-0">
              <h2 id="support-title" class="font-extrabold text-sm text-gold-300">Central de suporte</h2>
              <p id="support-subtitle" class="text-[11px] text-emerald-100/80">Atendimento direto dentro do A PONTE.</p>
            </div>
            <button onclick="PonteSuporte.close()" title="Fechar" class="p-2 rounded-xl bg-white/10 text-white"><i data-lucide="x" class="w-5 h-5"></i></button>
          </header>
          <div id="support-body" class="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3"></div>
        </div>
      </div>`);
    $('support-overlay').addEventListener('click', event => {
      if (event.target === $('support-overlay')) close();
    });
    icons();
  }

  function statusLabel(status) {
    return status === 'closed' ? 'Encerrado' : 'Em atendimento';
  }

  function dateLabel(value) {
    return new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function renderList() {
    $('support-subtitle').textContent = admin() ? 'Chamados de todas as contas.' : 'Acompanhe seus pedidos e respostas.';
    $('support-body').innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400">${admin() ? 'Chamados recebidos' : 'Meus chamados'}</h3>
        ${admin() ? '' : `<button onclick="PonteSuporte.newTicket()" class="${button} flex items-center gap-1"><i data-lucide="plus" class="w-3.5 h-3.5"></i>Novo chamado</button>`}
      </div>
      <div id="support-ticket-list" class="space-y-2">
        <p class="${card} p-4 text-xs text-slate-500">Carregando chamados...</p>
      </div>`;
    icons();
  }

  async function loadTickets() {
    const { tickets } = await PonteConta.call('/support/tickets');
    state.tickets = tickets;
    $('support-ticket-list').innerHTML = tickets.length ? tickets.map(ticket => `
      <button onclick="PonteSuporte.openTicket(${Number(ticket.id)})" class="w-full ${card} p-3 text-left space-y-1.5">
        <span class="flex items-start justify-between gap-2">
          <strong class="text-xs text-forest-700 dark:text-gold-400">${esc(ticket.subject)}</strong>
          <span class="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold ${ticket.status === 'closed' ? 'bg-slate-100 dark:bg-slate-800 text-slate-500' : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'}">${statusLabel(ticket.status)}</span>
        </span>
        ${admin() ? `<span class="block text-[10px] text-slate-500">${esc(ticket.accountName)} · ${esc(ticket.accountEmail)}</span>` : ''}
        <span class="block text-[10px] text-slate-400">Atualizado em ${dateLabel(ticket.updatedAt)}</span>
      </button>`).join('') : `<p class="${card} p-4 text-xs text-slate-500">${admin() ? 'Ainda não há chamados.' : 'Você ainda não abriu um chamado.'}</p>`;
    icons();
  }

  async function open() {
    if (!account()) return toast('Entre na sua conta para falar com o suporte.', 'error');
    mount();
    state.open = true;
    state.ticket = null;
    $('support-overlay').classList.remove('hidden');
    document.documentElement.classList.add('overflow-hidden');
    renderList();
    try {
      await loadTickets();
    } catch (error) {
      $('support-ticket-list').innerHTML = `<p class="${card} p-4 text-xs text-rose-600">${esc(error.message)}</p>`;
      toast(error.message, 'error');
    }
  }

  function close() {
    state.open = false;
    state.ticket = null;
    if ($('support-overlay')) $('support-overlay').classList.add('hidden');
    document.documentElement.classList.remove('overflow-hidden');
  }

  function newTicket() {
    if (admin()) return;
    $('support-subtitle').textContent = 'Conte como podemos ajudar.';
    $('support-body').innerHTML = `
      <button onclick="PonteSuporte.back()" class="flex items-center gap-1 text-xs font-bold text-slate-500"><i data-lucide="arrow-left" class="w-4 h-4"></i>Voltar aos chamados</button>
      <form onsubmit="PonteSuporte.create(event)" class="${card} p-4 space-y-3">
        <label class="block text-xs font-semibold">Assunto
          <input name="subject" required maxlength="120" class="${input} mt-1" placeholder="Ex.: dúvida sobre minha conta">
        </label>
        <label class="block text-xs font-semibold">Mensagem
          <textarea name="message" required maxlength="3000" rows="6" class="${input} mt-1 resize-y" placeholder="Descreva o que aconteceu e como podemos ajudar."></textarea>
        </label>
        <button type="submit" class="${button} w-full">Enviar para o suporte</button>
      </form>`;
    icons();
  }

  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const data = new FormData(form);
    submit.disabled = true;
    try {
      const result = await PonteConta.call('/support/tickets', {
        method: 'POST',
        body: { subject: data.get('subject'), message: data.get('message') }
      });
      toast('Chamado enviado ao suporte.', 'success');
      await openTicket(result.id);
    } catch (error) {
      toast(error.message, 'error');
      submit.disabled = false;
    }
  }

  async function openTicket(id) {
    try {
      const data = await PonteConta.call(`/support/tickets/${Number(id)}`);
      state.ticket = data.ticket;
      state.messages = data.messages;
      renderThread();
      $('support-body').scrollTop = $('support-body').scrollHeight;
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    }
  }

  function renderThread() {
    const ticket = state.ticket;
    if (!ticket) return;
    $('support-subtitle').textContent = `${statusLabel(ticket.status)} · Chamado #${ticket.id}`;
    const isAdmin = admin();
    $('support-body').innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <button onclick="PonteSuporte.back()" class="flex items-center gap-1 text-xs font-bold text-slate-500"><i data-lucide="arrow-left" class="w-4 h-4"></i>Chamados</button>
        ${isAdmin ? `<button onclick="PonteSuporte.setStatus()" class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-emerald-900 text-[10px] font-bold">${ticket.status === 'closed' ? 'Reabrir chamado' : 'Encerrar chamado'}</button>` : ''}
      </div>
      <div class="${card} p-3">
        <h3 class="font-bold text-sm text-forest-700 dark:text-gold-400">${esc(ticket.subject)}</h3>
        ${isAdmin ? `<p class="text-[10px] text-slate-400 mt-1">Conta #${ticket.accountId}</p>` : ''}
      </div>
      <div class="space-y-2">
        ${state.messages.map(message => `
          <article class="${message.isStaff ? 'mr-5 bg-emerald-50 dark:bg-emerald-950/60' : 'ml-5 bg-white dark:bg-[#111F19]'} clean-card border-slate-200 dark:border-emerald-950 rounded-2xl p-3">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-[10px] ${message.isStaff ? 'text-forest-700 dark:text-gold-400' : 'text-slate-700 dark:text-slate-200'}">${message.isStaff ? 'Suporte A PONTE' : esc(message.authorName)}</strong>
              <time class="text-[9px] text-slate-400">${dateLabel(message.createdAt)}</time>
            </div>
            <p class="mt-1.5 text-xs whitespace-pre-wrap break-words">${esc(message.message)}</p>
          </article>`).join('')}
      </div>
      ${ticket.status === 'closed' && !isAdmin
        ? `<p class="${card} p-3 text-center text-xs text-slate-500">Este chamado foi encerrado. Abra um novo chamado se precisar de mais ajuda.</p>`
        : `<form onsubmit="PonteSuporte.send(event)" class="${card} p-2.5 flex items-end gap-2">
            <textarea name="message" required maxlength="3000" rows="2" placeholder="Escreva sua resposta..." class="${input} resize-y"></textarea>
            <button type="submit" title="Enviar mensagem" class="${button} h-10 px-3"><i data-lucide="send-horizontal" class="w-4 h-4"></i></button>
          </form>`}`;
    icons();
  }

  async function send(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const message = new FormData(form).get('message');
    submit.disabled = true;
    try {
      await PonteConta.call(`/support/tickets/${state.ticket.id}/messages`, { method: 'POST', body: { message } });
      const refreshed = await openTicket(state.ticket.id);
      if (!refreshed) submit.disabled = false;
      const ticket = state.tickets.find(item => item.id === state.ticket.id);
      if (ticket) ticket.updatedAt = new Date().toISOString();
    } catch (error) {
      toast(error.message, 'error');
      submit.disabled = false;
    }
  }

  async function setStatus() {
    if (!state.ticket || !admin()) return;
    const status = state.ticket.status === 'closed' ? 'open' : 'closed';
    try {
      await PonteConta.call(`/support/tickets/${state.ticket.id}/status`, { method: 'POST', body: { status } });
      state.ticket.status = status;
      toast(status === 'closed' ? 'Chamado encerrado.' : 'Chamado reaberto.', 'success');
      renderThread();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function back() {
    state.ticket = null;
    renderList();
    try {
      await loadTickets();
    } catch (error) {
      $('support-ticket-list').innerHTML = `<p class="${card} p-4 text-xs text-rose-600">${esc(error.message)}</p>`;
    }
  }

  function mountProfileShortcut() {
    const profile = $('tab-profile');
    if (!profile || $('support-profile-shortcut')) return;
    const anchor = $('dm-profile-shortcut') || profile.querySelector('button[onclick="openRede(\'perfil\')"]');
    const html = `
      <button id="support-profile-shortcut" onclick="PonteSuporte.open()" class="w-full text-left ${card} p-3 flex items-center gap-3">
        <span class="w-10 h-10 rounded-xl bg-forest-50 dark:bg-emerald-950 text-forest-700 dark:text-gold-400 flex items-center justify-center"><i data-lucide="life-buoy" class="w-5 h-5"></i></span>
        <span class="flex-1 min-w-0">
          <span class="block font-bold text-xs text-forest-700 dark:text-gold-400">${admin() ? 'Central de suporte' : 'Ajuda e suporte'}</span>
          <span class="block text-[11px] text-slate-500 dark:text-slate-400">${admin() ? 'Gerencie e responda aos chamados.' : 'Abra um chamado e acompanhe as respostas.'}</span>
        </span>
        <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400"></i>
      </button>`;
    if (anchor) anchor.insertAdjacentHTML('afterend', html);
    else profile.insertAdjacentHTML('afterbegin', html);
    icons();
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.open) close();
  });

  window.PonteSuporte = { open, close, newTicket, create, openTicket, send, setStatus, back };

  const previousRenderAll = renderAll;
  renderAll = function () {
    previousRenderAll.apply(this, arguments);
    mountProfileShortcut();
  };

  window.addEventListener('DOMContentLoaded', mountProfileShortcut);
})();
