/* ==========================================================================
   A PONTE — Assistente de avisos (estilo mordomo digital)
   - O mesmo Assistente da plataforma, agora avisando com frases curtas e educadas:
     segurança (antes de apagar ou mexer em algo sensível), verificações e
     pagamentos, agenda do dia, cancelamentos e envio de arquivos
   - As frases são prontas e montadas com os dados reais: não gastam créditos de IA
   - No Plano VIP, o Assistente também fala os avisos (voz escolhida em Plano VIP)
   Carregado depois de vip.js; expõe window.PonteJarvis.
   ========================================================================== */
(function () {
  'use strict';

  const PREF_KEY = 'a_ponte_jarvis_v1';
  const SEEN_KEY = 'a_ponte_jarvis_seen_v1';
  const SESSION_KEY = 'a_ponte_session_v1';
  const TZ = 'America/Sao_Paulo';
  const PRICES = { seller: 1990, user: 1990, vip: 2990, premio: 3500 };
  const PLAN_LABEL = { seller: 'Vendedor Verificado', user: 'Usuário Verificado', vip: 'Plano VIP', premio: 'VIP Prêmio' };

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = () => window.lucide && lucide.createIcons();
  const account = () => (window.PonteConta && PonteConta.account()) || null;
  const loggedIn = () => !!localStorage.getItem(SESSION_KEY);
  const isAdmin = () => !!(account() && account().role === 'admin');
  const isVip = () => !!(account() && account().vip);
  const brl = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
  const firstName = () => String((account() && account().name) || '').trim().split(/\s+/)[0] || '';
  // O criador (administração) é o "chefe"; os clientes são chamados pelo primeiro nome
  const boss = () => (isAdmin() ? 'chefe' : firstName() || 'chefe');
  const Boss = () => { const b = boss(); return b.charAt(0).toUpperCase() + b.slice(1); };
  const call = (path, opts) => (window.PonteConta ? PonteConta.call(path, opts) : Promise.reject(new Error('offline')));

  const prefs = Object.assign({ on: true, voice: true }, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; } })());
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ } };
  const seen = Object.assign({ notes: [], verifs: [], briefing: '' }, (() => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; } catch (e) { return {}; } })());
  const saveSeen = () => {
    seen.notes = seen.notes.slice(-200); seen.verifs = seen.verifs.slice(-200);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) { /* ignore */ }
  };

  // Hora e data no horário de Brasília
  const spParts = (d = new Date()) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
  const spDate = d => { const p = spParts(d); return `${p.year}-${p.month}-${p.day}`; };
  const spHour = () => Number(spParts().hour);
  const hourLabel = iso => { const p = spParts(new Date(iso)); return p.minute === '00' ? `${p.hour}h` : `${p.hour}h${p.minute}`; };
  const dayLong = iso => new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
  const greeting = () => { const h = spHour(); return h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite'; };

  function speak(text) {
    if (!prefs.voice || !isVip() || !window.PonteVip || !PonteVip.speak) return;
    try { PonteVip.speak(text); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------------
  // Visual: núcleo luminoso + cartões de aviso
  // ------------------------------------------------------------------------
  function mountStyle() {
    if ($('jarvis-style')) return;
    const st = document.createElement('style');
    st.id = 'jarvis-style';
    st.textContent = `
      .jv-core{position:relative;width:38px;height:38px;flex-shrink:0;border-radius:9999px;display:flex;align-items:center;justify-content:center}
      .jv-core::before{content:"";position:absolute;inset:0;border-radius:9999px;background:conic-gradient(from 0deg,#D4AF37,#34d399,transparent 55%,#D4AF37);animation:jv-spin 3.2s linear infinite;-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 3px),#000 calc(100% - 2px));mask:radial-gradient(farthest-side,transparent calc(100% - 3px),#000 calc(100% - 2px))}
      .jv-core::after{content:"";position:absolute;inset:7px;border-radius:9999px;background:radial-gradient(circle,#f6e7a8 0%,#D4AF37 35%,#0f5132 75%);box-shadow:0 0 14px 2px rgba(212,175,55,.55);animation:jv-pulse 2.4s ease-in-out infinite}
      .jv-core.jv-danger::before{background:conic-gradient(from 0deg,#fb7185,#f59e0b,transparent 55%,#fb7185)}
      .jv-core.jv-danger::after{background:radial-gradient(circle,#ffe4e6 0%,#fb7185 40%,#7f1d1d 80%);box-shadow:0 0 14px 2px rgba(251,113,133,.55)}
      .jv-card{background-color:#08170F;background-image:repeating-linear-gradient(0deg,rgba(255,255,255,.022) 0 1px,transparent 1px 3px),linear-gradient(160deg,#061510,#0E2419);border:1px solid rgba(212,175,55,.45);box-shadow:0 10px 30px -8px rgba(0,0,0,.55),0 0 0 1px rgba(52,211,153,.08) inset,0 0 24px -6px rgba(52,211,153,.35)}
      .jv-card.jv-danger{border-color:rgba(251,113,133,.55);box-shadow:0 10px 30px -8px rgba(0,0,0,.55),0 0 24px -6px rgba(251,113,133,.4)}
      .jv-in{animation:jv-in .28s ease-out both}
      .jv-bar{animation:jv-bar linear forwards}
      @keyframes jv-spin{to{transform:rotate(360deg)}}
      @keyframes jv-pulse{0%,100%{opacity:.85;transform:scale(.92)}50%{opacity:1;transform:scale(1)}}
      @keyframes jv-in{from{opacity:0;transform:translateY(-8px) scale(.98)}to{opacity:1;transform:none}}
      @keyframes jv-bar{from{width:100%}to{width:0}}
      @media (prefers-reduced-motion:reduce){.jv-core::before,.jv-core::after,.jv-in{animation:none}}`;
    document.head.appendChild(st);
  }

  function mountStack() {
    mountStyle();
    let el = $('jarvis-stack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'jarvis-stack';
      el.setAttribute('aria-live', 'polite');
      el.className = 'fixed top-[5.5rem] inset-x-0 z-[70] px-3 flex flex-col items-center gap-2 pointer-events-none max-h-[calc(100vh-10rem)] overflow-hidden';
      document.body.appendChild(el);
    }
    return el;
  }

  const TONE = {
    info: { label: 'text-emerald-300', icon: '' },
    success: { label: 'text-emerald-300', icon: '' },
    warn: { label: 'text-amber-300', icon: '' },
    danger: { label: 'text-rose-300', icon: '' }
  };

  const btnCls = kind => kind === 'primary'
    ? 'bg-gold-400 text-forest-900 hover:bg-gold-300'
    : kind === 'danger' ? 'bg-rose-600 text-white hover:bg-rose-500'
    : 'bg-white/10 text-white border border-white/15 hover:bg-white/15';

  let seq = 0;
  // Aviso flutuante. actions: [{ label, style: 'primary' | 'danger' | 'ghost', run }]
  function say(text, opts = {}) {
    const type = opts.type || 'info';
    if (!prefs.on && !opts.force) {
      if (window.showToast) showToast(String(text).replace(/\s+/g, ' '), type === 'danger' || type === 'warn' ? 'error' : type === 'success' ? 'success' : 'info');
      return null;
    }
    const stack = mountStack();
    // No máximo 3 avisos na tela: sai primeiro o mais antigo sem botões (os que pedem decisão ficam)
    const live = () => [...stack.children].filter(c => !c.dataset.closing);
    while (live().length >= 3) {
      const old = live().find(c => !c.dataset.actions) || (live().length >= 4 ? live()[0] : null);
      if (!old) break;
      old.remove();
    }
    const id = 'jv-' + (++seq);
    const actions = opts.actions || [];
    const ms = opts.sticky || actions.length ? 0 : opts.duration || Math.min(11000, 4500 + String(text).length * 45);
    const card = document.createElement('div');
    card.id = id;
    card.className = `jv-card jv-in ${type === 'danger' ? 'jv-danger' : ''} pointer-events-auto w-full max-w-md rounded-2xl overflow-hidden text-white`;
    card.setAttribute('role', type === 'danger' || type === 'warn' ? 'alert' : 'status');
    if (actions.length) card.dataset.actions = '1';
    card.innerHTML = `
      <div class="flex gap-3 p-3">
        <span class="jv-core ${type === 'danger' ? 'jv-danger' : ''}" aria-hidden="true"></span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="text-[9px] font-extrabold tracking-[0.22em] uppercase whitespace-nowrap shrink-0 ${TONE[type].label}">Assistente • A Ponte</span>
            ${opts.title ? `<span class="text-[10px] text-slate-400 truncate">${esc(opts.title)}</span>` : ''}
            <button type="button" data-jv-close class="ml-auto -mr-1 -mt-1 p-1 rounded-md text-slate-400 hover:text-white" title="Fechar"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
          </div>
          <p class="text-[13px] leading-snug mt-0.5">${esc(text)}</p>
          ${opts.detail ? `<div class="mt-1.5 text-[11px] text-slate-300 leading-snug">${opts.detail}</div>` : ''}
          ${actions.length ? `<div class="flex flex-wrap gap-1.5 mt-2.5">${actions.map((a, i) => `<button type="button" data-jv-act="${i}" class="px-3 py-1.5 rounded-lg text-[11px] font-extrabold ${btnCls(a.style)}">${esc(a.label)}</button>`).join('')}</div>` : ''}
        </div>
      </div>
      ${ms ? `<div class="h-0.5 bg-white/5"><div class="jv-bar h-full ${type === 'danger' ? 'bg-rose-400' : 'bg-gold-400'}" style="animation-duration:${ms}ms"></div></div>` : ''}`;
    const close = () => { card.dataset.closing = '1'; card.style.transition = 'opacity .2s'; card.style.opacity = '0'; setTimeout(() => card.remove(), 200); };
    card.querySelector('[data-jv-close]').onclick = () => { close(); if (window.PonteVip) PonteVip.stop(); };
    card.querySelectorAll('[data-jv-act]').forEach(b => {
      b.onclick = async () => {
        const a = actions[Number(b.dataset.jvAct)];
        close();
        if (a && a.run) { try { await a.run(); } catch (e) { say(e.message || 'Não consegui concluir. Tente de novo.', { type: 'danger' }); } }
      };
    });
    stack.appendChild(card);
    icons();
    if (ms) setTimeout(close, ms);
    if (opts.speak !== false) speak(text);
    return { close };
  }

  // Janela de confirmação. Resolve com a chave da ação escolhida, ou null se cancelar.
  function ask({ title, text, detail, type = 'warn', kicker, actions = [], cancelLabel = 'Cancelar' }) {
    if (!prefs.on) {
      // Modo simples: confirmação do navegador com a ação principal
      const main = actions[0];
      return Promise.resolve(confirm(text) ? (main ? main.key : 'ok') : null);
    }
    mountStyle();
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.className = 'fixed inset-0 z-[80] bg-black/70 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3';
      wrap.innerHTML = `
        <div role="alertdialog" aria-modal="true" aria-labelledby="jv-ask-title" class="jv-card jv-in ${type === 'danger' ? 'jv-danger' : ''} w-full max-w-sm rounded-3xl p-4 text-white space-y-3">
          <div class="flex items-center gap-3">
            <span class="jv-core ${type === 'danger' ? 'jv-danger' : ''}" aria-hidden="true"></span>
            <div class="min-w-0">
              <p class="text-[9px] font-extrabold tracking-[0.22em] uppercase ${TONE[type].label}">Assistente • ${esc(kicker || (type === 'info' ? 'Pergunta' : 'Segurança'))}</p>
              <h3 id="jv-ask-title" class="font-extrabold text-sm leading-tight">${esc(title || 'Confirme, por favor')}</h3>
            </div>
          </div>
          <p class="text-[13px] leading-snug text-slate-100">${esc(text)}</p>
          ${detail ? `<div class="text-[11px] text-slate-300 leading-snug">${detail}</div>` : ''}
          <div class="grid gap-1.5 pt-1">
            ${actions.map((a, i) => `<button type="button" data-jv-key="${i}" class="w-full py-2.5 rounded-xl text-xs font-extrabold ${btnCls(a.style)}">${esc(a.label)}</button>`).join('')}
            <button type="button" data-jv-cancel class="w-full py-2.5 rounded-xl text-xs font-bold text-slate-300 hover:text-white">${esc(cancelLabel)}</button>
          </div>
        </div>`;
      const done = v => {
        document.removeEventListener('keydown', onKey);
        wrap.remove();
        if (window.PonteVip && PonteVip.stop) PonteVip.stop();
        resolve(v);
      };
      const onKey = e => { if (e.key === 'Escape') done(null); };
      wrap.addEventListener('click', e => { if (e.target === wrap) done(null); });
      wrap.querySelector('[data-jv-cancel]').onclick = () => done(null);
      wrap.querySelectorAll('[data-jv-key]').forEach(b => { b.onclick = () => done(actions[Number(b.dataset.jvKey)].key); });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(wrap);
      const first = wrap.querySelector('[data-jv-key]');
      if (first) first.focus();
      speak(text);
    });
  }

  // ------------------------------------------------------------------------
  // Segurança: frases prontas para as ações sensíveis
  // ------------------------------------------------------------------------
  async function confirmDelete({ what = 'este registro', trash = false, permanentFromTrash = false, undoable = false } = {}) {
    if (permanentFromTrash) {
      const r = await ask({
        type: 'danger',
        title: 'Excluir da Lixeira',
        text: `Atenção, ${boss()}! ${what} vai sair da Lixeira para sempre e não poderá ser restaurado. Tem certeza?`,
        actions: [{ key: 'permanent', label: 'Excluir definitivamente', style: 'danger' }],
        cancelLabel: 'Manter na Lixeira'
      });
      return r;
    }
    if (trash) {
      return ask({
        type: 'warn',
        title: 'Apagar com segurança',
        text: `Atenção, ${boss()}! Você está prestes a apagar ${what}. Tem certeza? Posso enviá-lo para a Lixeira em vez de excluir definitivamente.`,
        detail: 'Na Lixeira ele fica guardado por 30 dias e pode ser restaurado com um toque.',
        actions: [
          { key: 'trash', label: 'Enviar para a Lixeira (recomendado)', style: 'primary' },
          { key: 'permanent', label: 'Excluir definitivamente', style: 'danger' }
        ]
      });
    }
    return ask({
      type: 'danger',
      title: 'Apagar registro',
      text: `Atenção, ${boss()}! Você está prestes a apagar ${what}. ${undoable ? '' : 'Isso não pode ser desfeito. '}Tem certeza?`,
      actions: [{ key: 'permanent', label: 'Sim, apagar', style: 'danger' }],
      cancelLabel: 'Não, manter'
    });
  }

  function confirmSensitive({ title, text, detail, confirmLabel = 'Sim, pode fazer', cancelLabel = 'Melhor não' }) {
    return ask({
      type: 'warn',
      title: title || 'Alteração sensível',
      text: `Não recomendo mexer aqui sem certeza, ${boss()}: ${text} Quer que eu faça isso com segurança?`,
      detail,
      actions: [{ key: 'ok', label: confirmLabel, style: 'primary' }],
      cancelLabel
    }).then(r => r === 'ok');
  }

  // ------------------------------------------------------------------------
  // Verificações e pagamentos (administração)
  // ------------------------------------------------------------------------
  // Confere os dados do pedido. O Pix em si só pode ser conferido no banco.
  function checkRequest(v) {
    const issues = [];
    const okList = [];
    if (v.emailConfirmed) okList.push('e-mail da conta confere'); else issues.push('e-mail não confirmado');
    const expected = PRICES[v.kind];
    if (expected && v.amountCents === expected) okList.push(`valor de ${brl(expected)}`); else issues.push(`valor diferente do plano (${brl(v.amountCents)})`);
    if (String(v.fullName || '').trim().split(/\s+/).length >= 2) okList.push('nome completo'); else issues.push('nome incompleto');
    if (v.kind !== 'vip') {
      if (v.docsCount > 0) okList.push(`${v.docsCount} documento(s) na pasta Verificação`);
      else if (v.docsCount === 0) issues.push('nenhum documento enviado na pasta Verificação');
    }
    if (v.paymentReference) okList.push('referência do comprovante informada');
    return { ok: !issues.length, issues, okList };
  }

  function checklistHtml(v) {
    const c = checkRequest(v);
    return `<p class="${c.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'} font-semibold">🤖 Assistente: ${c.ok ? 'dados conferidos, tudo certo' : 'ponto de atenção'} • ${[...c.okList.map(x => '✓ ' + x), ...c.issues.map(x => '⚠ ' + x)].map(esc).join(' • ')}${v.status === 'pending' ? ' • confira o Pix no seu banco' : ''}</p>`;
  }

  let lastVerifCheck = 0;
  async function checkVerifications(force) {
    if (!isAdmin() || !loggedIn()) return;
    if (!force && Date.now() - lastVerifCheck < 55000) return;
    lastVerifCheck = Date.now();
    let list;
    try { list = await call('/admin/verifications?status=pending'); } catch (e) { return; }
    const fresh = list.filter(v => v.status === 'pending' && !seen.verifs.includes(v.id));
    if (!fresh.length) return;
    fresh.forEach(v => seen.verifs.push(v.id));
    saveSeen();
    const v = fresh[0];
    const c = checkRequest(v);
    const plan = PLAN_LABEL[v.kind] || 'verificação';
    const more = fresh.length > 1 ? ` E há mais ${fresh.length - 1} na fila.` : '';
    const what = v.kind === 'vip' || v.kind === 'premio' ? `um novo pedido do ${plan}` : 'um novo pedido de verificação';
    const text = c.ok
      ? `${Boss()}, chegou ${what}: ${v.fullName}, ${plan}, ${brl(v.amountCents)}. Já conferi os dados, está tudo certo. Aprovo ou você quer revisar?${more}`
      : `${Boss()}, chegou ${what}: ${v.fullName}, ${plan}. Conferi os dados e encontrei um ponto de atenção: ${c.issues.join('; ')}. Recomendo revisar antes de aprovar.${more}`;
    say(text, {
      type: c.ok ? 'info' : 'warn',
      title: 'Verificações e pagamentos',
      detail: 'Lembrete: o Pix só pode ser conferido no app do seu banco. Aprove depois de ver o valor na conta.',
      actions: c.ok
        ? [{ label: 'Aprovar', style: 'primary', run: () => PonteConta.reviewVerification(v.id, 'approve') }, { label: 'Quero revisar', run: openReview }]
        : [{ label: 'Revisar', style: 'primary', run: openReview }, { label: 'Aprovar mesmo assim', run: () => PonteConta.reviewVerification(v.id, 'approve') }]
    });
  }

  function openReview() {
    switchTab('admin');
    setTimeout(() => { const el = $('admin-verifications-list'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 250);
  }

  // Mensagem de aprovação (mesma frase que o cliente recebe)
  function approved(message, name) {
    say(message || 'Pagamento confirmado! Tudo pronto!', { type: 'success', title: name ? 'Pedido de ' + name : 'Pagamento', duration: 8000 });
  }

  // ------------------------------------------------------------------------
  // Agenda
  // ------------------------------------------------------------------------
  async function briefing() {
    const acc = account();
    if (!acc || !loggedIn()) return;
    const today = spDate();
    const key = acc.id + ':' + today;
    if (seen.briefing === key) return;
    let list = [];
    try {
      if (isAdmin()) list = ((await call('/admin/agenda?days=2')).appointments || []).filter(a => a.status === 'booked');
      else list = (await call('/agenda/mine')).filter(a => a.status === 'booked');
    } catch (e) { return; }
    seen.briefing = key; saveSeen();
    const todays = list.filter(a => spDate(new Date(a.start)) === today).sort((a, b) => +new Date(a.start) - +new Date(b.start));
    const next = todays.find(a => +new Date(a.end) > Date.now());
    const go = [{ label: 'Ver agenda', style: 'primary', run: () => switchTab('agenda') }];
    if (isAdmin()) {
      if (!todays.length) return say(`${greeting()}, chefe! Hoje a sua agenda está livre, nenhum agendamento marcado. Tudo pronto por aqui!`, { title: 'Agenda do dia', duration: 7000 });
      const n = todays.length;
      const first = todays[0];
      const firstPassed = +new Date(first.start) < Date.now();
      const detailLine = next && firstPassed ? ` O próximo é às ${hourLabel(next.start)}.` : !next ? ' Todos já foram realizados.' : ` O primeiro é às ${hourLabel(first.start)}.`;
      return say(`${greeting()}, chefe! Hoje você tem ${n} agendamento${n > 1 ? 's' : ''} confirmado${n > 1 ? 's' : ''}.${detailLine} Tudo pronto por aqui!`, {
        title: 'Agenda do dia',
        detail: todays.slice(0, 4).map(a => `• ${hourLabel(a.start)} — ${esc(a.clientName)}${a.topic ? ' (' + esc(a.topic) + ')' : ''}`).join('<br>'),
        actions: go
      });
    }
    if (next) say(`${greeting()}, ${boss()}! Seu atendimento é hoje às ${hourLabel(next.start)}. Tudo pronto por aqui!`, { title: 'Agenda do dia', actions: go });
  }

  // Sugere outro horário livre ao cliente que cancelou (de preferência no mesmo horário do dia)
  async function suggestFor(appt) {
    let days = [];
    try { days = (await call('/agenda/slots?days=14')).days || []; } catch (e) { throw new Error('Não consegui ler a agenda agora.'); }
    const free = days.flatMap(d => d.slots.filter(s => s.status === 'free'));
    if (!free.length) return say(`${Boss()}, não encontrei horários livres nos próximos 14 dias. Abra mais horários em Agenda → Horários de atendimento.`, { type: 'warn', title: 'Agenda' });
    const wanted = appt ? hourLabel(appt.start) : '';
    const others = free.filter(s => !appt || s.start !== appt.start); // nunca o mesmo horário que acabou de ser cancelado
    const pool = others.length ? others : free;
    const ordered = [...pool.filter(s => hourLabel(s.start) === wanted), ...pool.filter(s => hourLabel(s.start) !== wanted)];
    let i = 0;
    for (;;) {
      const s = ordered[i];
      const r = await ask({
        type: 'info',
        kicker: 'Agenda',
        title: 'Sugerir novo horário',
        text: `Sugiro ${dayLong(s.start)}, às ${hourLabel(s.start)}. Envio essa sugestão para ${appt ? appt.clientName : 'o cliente'}?`,
        detail: 'O cliente recebe um aviso na plataforma e marca o horário se ficar bom para ele. O horário não fica reservado até ele confirmar.',
        actions: [{ key: 'send', label: 'Enviar sugestão', style: 'primary' }].concat(ordered.length > 1 ? [{ key: 'next', label: 'Outro horário' }] : []),
        cancelLabel: 'Agora não'
      });
      if (r === 'next') { i = (i + 1) % ordered.length; continue; }
      if (r !== 'send') return;
      await call(`/admin/agenda/appointments/${appt.id}/suggest`, { method: 'POST', body: { start: s.start } });
      return say(`Pronto, chefe! Sugeri ${dayLong(s.start)}, às ${hourLabel(s.start)}, para ${appt.clientName}.`, { type: 'success', title: 'Agenda' });
    }
  }

  async function onClientCancelled(note) {
    let appt = null;
    try {
      const data = await call('/admin/agenda?days=90');
      appt = (data.appointments || []).filter(a => a.status === 'cancelled' && a.cancelledBy !== 'admin')
        .sort((a, b) => +new Date(b.updatedAt || b.createdAt) - +new Date(a.updatedAt || a.createdAt))[0] || null;
    } catch (e) { /* segue sem o detalhe */ }
    const who = appt ? `${appt.clientName} cancelou ${dayLong(appt.start)}, às ${hourLabel(appt.start)}. ` : '';
    say(`Aviso importante: sua agenda tem um cancelamento. ${who}Horário liberado. Quer que eu sugira outro horário para esse cliente?`, {
      type: 'warn',
      title: 'Agenda',
      detail: appt && appt.cancelReason ? 'Motivo: ' + esc(appt.cancelReason) : '',
      actions: appt
        ? [{ label: 'Sugerir horário', style: 'primary', run: () => suggestFor(appt) }, { label: 'Ver agenda', run: () => switchTab('agenda') }]
        : [{ label: 'Ver agenda', style: 'primary', run: () => switchTab('agenda') }]
    });
  }

  // ------------------------------------------------------------------------
  // Avisos novos (vindos do servidor) viram falas do Assistente
  // ------------------------------------------------------------------------
  const QUIET = ['Horário confirmado', 'Cancelamento confirmado']; // o próprio cliente acabou de fazer a ação
  function onNotifications(items) {
    const fresh = (items || []).filter(n => !n.read && !seen.notes.includes(n.id) && Date.now() - +new Date(n.createdAt) < 3 * 86400000);
    (items || []).forEach(n => { if (!seen.notes.includes(n.id)) seen.notes.push(n.id); });
    saveSeen();
    // Agendamento que já foi cancelado não é anunciado como novo
    const slotKey = n => { const m = String(n.body).match(/^(.*?) (?:marcou|cancelou o horário de) (.*?\d{2}:\d{2})/); return m ? m[1] + '|' + m[2] : ''; };
    const cancelledKeys = new Set(fresh.filter(n => n.title === 'Agendamento cancelado pelo cliente').map(slotKey).filter(Boolean));
    let shown = 0;
    for (const n of fresh.slice(0, 4)) {
      if (n.title === 'Novo agendamento' && cancelledKeys.has(slotKey(n))) continue;
      if (shown >= 2) break;
      if (QUIET.includes(n.title)) continue;
      if (n.kind === 'verificacao' && n.link === 'admin') { checkVerifications(true); continue; }
      shown++;
      if (n.title === 'Agendamento cancelado pelo cliente') { onClientCancelled(n); continue; }
      if (n.kind === 'vip' || n.kind === 'verificacao') {
        const ok = /^Pagamento confirmado/.test(n.body);
        say(n.body, { type: ok ? 'success' : 'warn', title: n.title, actions: [{ label: ok ? 'Ver meu plano' : 'Ver detalhes', style: 'primary', run: () => (n.link === 'vip' ? switchTab('vip') : switchTab('profile')) }] });
        continue;
      }
      if (n.title === 'Novo agendamento') { say(`${Boss()}, novo agendamento na sua agenda: ${n.body}`, { title: 'Agenda', actions: [{ label: 'Ver agenda', style: 'primary', run: () => switchTab('agenda') }] }); continue; }
      if (n.title === 'Novo horário sugerido') { say(`${Boss()}, ${n.body.charAt(0).toLowerCase() + n.body.slice(1)}`, { title: 'Agenda', actions: [{ label: 'Ver horários', style: 'primary', run: () => switchTab('agenda') }] }); continue; }
      if (n.title === 'Agendamento cancelado') { say(`Aviso importante, ${boss()}: ${n.body}`, { type: 'warn', title: 'Agenda', actions: [{ label: 'Escolher novo horário', style: 'primary', run: () => switchTab('agenda') }] }); continue; }
      say(n.body, { title: n.title });
    }
  }

  // ------------------------------------------------------------------------
  // Arquivos
  // ------------------------------------------------------------------------
  const BIG_FILE = 15 * 1048576;
  const mb = n => (n / 1048576).toFixed(1).replace('.', ',') + ' MB';

  // Reduz uma foto grande (lado maior até 2560 px, JPEG), sem perder a qualidade visível
  async function shrinkImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const scale = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch (e) { return file; } finally { URL.revokeObjectURL(url); }
  }

  // Antes do envio: avisa sobre arquivos grandes. Devolve o arquivo (talvez reduzido) ou null.
  async function prepareUpload(file, maxBytes) {
    const isImg = /^image\/(jpeg|png|webp|heic|heif|bmp)/i.test(file.type);
    if (file.size > maxBytes) {
      if (!isImg) {
        say(`${Boss()}, "${file.name}" tem ${mb(file.size)} e passa do limite de ${mb(maxBytes)} por arquivo. Para vídeos, grave trechos menores ou use o botão Gravar da live, que salva em partes de até 48 MB.`, { type: 'warn', title: 'Arquivos' });
        return null;
      }
      const r = await ask({ type: 'warn', kicker: 'Arquivos', title: 'Arquivo grande', text: `Cuidado, ${boss()} — "${file.name}" tem ${mb(file.size)} e passa do limite de ${mb(maxBytes)}. Posso reduzir a foto antes de enviar?`, actions: [{ key: 'shrink', label: 'Reduzir e enviar', style: 'primary' }] });
      if (r !== 'shrink') return null;
      const small = await shrinkImage(file);
      if (small.size > maxBytes) { say(`Mesmo reduzida, a foto ainda passa de ${mb(maxBytes)}. Tente outra foto.`, { type: 'warn', title: 'Arquivos' }); return null; }
      return small;
    }
    if (file.size < BIG_FILE) return file;
    const r = await ask({
      type: 'warn',
      kicker: 'Arquivos',
      title: 'Arquivo grande',
      text: isImg
        ? `Cuidado, ${boss()} — "${file.name}" tem ${mb(file.size)} e pode demorar para enviar. Tudo bem, ou devo reduzi-lo antes?`
        : `Cuidado, ${boss()} — "${file.name}" tem ${mb(file.size)} e pode demorar para enviar. Tudo bem enviar assim?`,
      detail: isImg ? 'Reduzir deixa a foto mais leve e rápida de abrir, sem perda visível.' : 'Dica: no Wi-Fi o envio é mais rápido. Mantenha esta tela aberta até terminar.',
      actions: (isImg ? [{ key: 'shrink', label: 'Reduzir e enviar', style: 'primary' }] : []).concat([{ key: 'send', label: 'Enviar assim', style: isImg ? 'ghost' : 'primary' }])
    });
    if (r === 'send') return file;
    if (r === 'shrink') return shrinkImage(file);
    return null;
  }

  function uploaded(count, folderLabel) {
    say(count > 1
      ? `Envio concluído com sucesso! ${count} arquivos salvos na pasta ${folderLabel}. Nada a temer, ${boss()}! 💚`
      : `Envio concluído com sucesso! Arquivo salvo na pasta ${folderLabel}. Nada a temer, ${boss()}! 💚`, { type: 'success', title: 'Arquivos' });
  }

  // ------------------------------------------------------------------------
  // Preferências (no fim da janela de Avisos)
  // ------------------------------------------------------------------------
  function settingsHtml() {
    const vip = isVip();
    const row = (key, label, sub, disabled) => `
      <label class="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-emerald-950 ${disabled ? 'opacity-60' : 'cursor-pointer'}">
        <input type="checkbox" ${prefs[key] && !disabled ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="PonteJarvis.setPref('${key}', this.checked)" class="mt-0.5 accent-emerald-700">
        <span><span class="block text-xs font-bold">${label}</span><span class="block text-[10px] text-slate-500">${sub}</span></span>
      </label>`;
    return `
      <div id="jarvis-settings" class="mt-4 pt-3 border-t border-slate-200 dark:border-emerald-950 space-y-2">
        <p class="text-[11px] font-extrabold text-forest-700 dark:text-gold-400 flex items-center gap-1.5"><i data-lucide="sparkles" class="w-3.5 h-3.5"></i>Assistente de avisos</p>
        ${row('on', 'Avisos do Assistente', 'Confirmações de segurança, agenda do dia, pedidos e envios de arquivos, com frases curtas.')}
        ${row('voice', 'Falar os avisos', vip ? 'Usa a voz escolhida em Plano VIP. Não gasta créditos.' : 'Recurso do Plano VIP.', !vip)}
        <button type="button" onclick="PonteJarvis.demo()" class="w-full py-2 rounded-xl border border-slate-200 dark:border-emerald-900 text-[11px] font-bold">Ouvir um exemplo</button>
      </div>`;
  }

  function wrapNotifications() {
    if (!window.PonteVip || PonteVip.__jarvis) return;
    const original = PonteVip.openNotifications;
    PonteVip.openNotifications = async function () {
      await original.apply(this, arguments);
      const body = $('vip-sheet-body');
      if (body && !$('jarvis-settings') && loggedIn()) { body.insertAdjacentHTML('beforeend', settingsHtml()); icons(); }
    };
    PonteVip.__jarvis = true;
  }

  // ------------------------------------------------------------------------
  // API pública
  // ------------------------------------------------------------------------
  window.PonteJarvis = {
    say,
    ask,
    confirmDelete,
    confirmSensitive,
    checklistHtml,
    approved,
    prepareUpload,
    uploaded,
    boss,
    setPref(key, value) {
      prefs[key] = !!value; savePrefs();
      if (key === 'on' && value) say(`Avisos do Assistente ligados. Estou por aqui, ${boss()}.`, { type: 'success', force: true });
    },
    demo() {
      say(`${greeting()}, ${boss()}! Assim eu aviso você sobre a agenda, os pedidos e os seus arquivos. Tudo pronto por aqui!`, { type: 'success', force: true, title: 'Exemplo' });
    },
    checkVerifications: () => checkVerifications(true)
  };

  document.addEventListener('ponte:notifications', e => {
    onNotifications(e.detail && e.detail.items);
    checkVerifications(false);
  });

  window.addEventListener('DOMContentLoaded', () => {
    mountStyle();
    wrapNotifications();
    // Espera a conta ser confirmada pelo servidor antes do resumo do dia
    setTimeout(() => { if (account()) briefing(); }, 3500);
  });
  wrapNotifications();
})();
