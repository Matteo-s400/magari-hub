/* ==========================================================================
   MAGARI. HUB — MAIN APPLICATION CONTROLLER
   ========================================================================== */

import {
  supabase,
  isSupabaseConfigured,
  subscribeRealtime,
  unsubscribeRealtime,
  logActivity,
  escapeHtml,
  formatCurrency,
  formatDate,
  formatRelativeTime,
  todayISO,
} from './supabase.js';

import {
  showBrandLoader,
  hideBrandLoader,
  transitionWithLoader,
  showToast,
  triggerSquash,
  runButtonProgress,
  initHoldToConfirm,
  initSwipeActions,
  openOriginMenu,
  openModal,
  closeModal,
  initModalChrome,
  CarouselDepth,
  vibrate,
} from './interactions.js';

/* ==========================================================================
   CONSTANTS & GLOBAL STATE
   ========================================================================== */
const CASH_CATEGORIES = ['Locale', 'Artisti/DJ', 'Promo/Grafica', 'Materiale', 'Ingressi', 'Altro'];
const IDEA_TAGS = ['Format', 'Location', 'Comunicazione', 'Merch', 'Altro'];
const EVENT_STATUSES = {
  idea: { label: 'Idea', badge: 'badge--info' },
  in_organizzazione: { label: 'In organizzazione', badge: 'badge--warning' },
  confermato: { label: 'Confermato', badge: 'badge--income' },
  concluso: { label: 'Concluso', badge: '' },
};

const state = {
  user: null,
  profile: null,
  route: 'dashboard',
  launcherOpen: true,
  privacyMode: localStorage.getItem('magari_privacy_mode') === '1',

  // Database collections
  profiles: [],
  events: [],
  cashMovements: [],
  reimbursements: [],
  reimbursementPayments: [],
  tasks: [],
  ideas: [],
  activityLog: [],

  // UI sub-filters
  cashSubTab: 'movements', // 'movements' | 'reimbursements'
  cashTypeFilter: 'all', // 'all' | 'entrata' | 'uscita'
  cashCategoryFilter: 'all',
  reimbStatusFilter: 'open', // 'open' | 'saldato' | 'all'
  eventStatusFilter: 'active',
  tasksSubTab: 'todo', // 'todo' | 'acquisto'
  todoFilter: 'open', // 'all' | 'mine' | 'open' | 'done'
  ideaTagFilter: 'all',
};

let carousel = null;
let isLoadingData = false;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function sanitizeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^javascript:/i.test(trimmed)) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function inferLinkLabel(url, explicitLabel = '') {
  const cleanLabel = String(explicitLabel || '').trim();
  if (cleanLabel) return cleanLabel;
  const lower = String(url || '').toLowerCase();
  if (lower.includes('xceed')) return 'Xceed';
  if (lower.includes('drive.google')) return 'Google Drive';
  if (lower.includes('instagram')) return 'Instagram';
  if (lower.includes('maps.google') || lower.includes('goo.gl/maps') || lower.includes('maps.app')) return 'Maps';
  if (lower.includes('canva')) return 'Canva';
  return 'Link';
}

function snippet(text, max = 65) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'vuoto';
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function formatLogDetail(subject, changes = []) {
  const list = changes.filter(Boolean);
  if (!list.length) return subject;
  return `${subject} || ${list.join(' · ')}`;
}

function flashElementBySelector(selector) {
  requestAnimationFrame(() => {
    const el = document.querySelector(selector);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('is-flash-highlight');
    void el.offsetWidth;
    el.classList.add('is-flash-highlight');
    setTimeout(() => el.classList.remove('is-flash-highlight'), 2000);
  });
}

/* ==========================================================================
   COMPUTED FINANCIAL METRICS
   ========================================================================== */
function getCashSummary() {
  let totalEntrate = 0;
  let totalUscite = 0;

  for (const m of state.cashMovements) {
    const val = Number(m.importo) || 0;
    if (m.tipo === 'entrata') totalEntrate += val;
    else totalUscite += val;
  }

  const saldoCassa = round2(totalEntrate - totalUscite);

  let daRimborsare = 0;
  for (const r of state.reimbursements) {
    if (r.stato !== 'saldato') {
      const residuo = Math.max(0, round2(Number(r.importo_totale) - Number(r.importo_saldato)));
      daRimborsare += residuo;
    }
  }
  daRimborsare = round2(daRimborsare);

  const disponibileNetto = round2(saldoCassa - daRimborsare);
  return { totalEntrate: round2(totalEntrate), totalUscite: round2(totalUscite), saldoCassa, daRimborsare, disponibileNetto };
}

function getNextEvent() {
  const today = todayISO();
  const upcoming = state.events
    .filter((ev) => ev.data >= today && ev.stato !== 'concluso')
    .sort((a, b) => a.data.localeCompare(b.data));
  return upcoming[0] || null;
}

function getEventById(id) {
  return state.events.find((e) => e.id === id) || null;
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const now = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${dateStr}T00:00:00`);
  return Math.round((target - now) / 86400000);
}
function getEventEndTimestamp(ev) {
  if (!ev?.data) return null;
  const [year, month, day] = String(ev.data).split('-').map(Number);
  if (!year || !month || !day) return null;

  const matches = [...String(ev.orario || '').matchAll(/(\d{1,2})[:.](\d{2})/g)];
  if (matches.length >= 2) {
    const startH = Number(matches[0][1]);
    const startM = Number(matches[0][2]);
    const endH = Number(matches[1][1]);
    const endM = Number(matches[1][2]);

    const endDate = new Date(year, month - 1, day, endH, endM, 0, 0);
    // Se finisce dopo mezzanotte (es. 23:00 - 04:00), sposta la fine al giorno dopo
    if (endH * 60 + endM <= startH * 60 + startM) {
      endDate.setDate(endDate.getDate() + 1);
    }
    return endDate.getTime();
  }

  // Nessun orario di fine: chiude alle 06:00 del giorno successivo
  return new Date(year, month - 1, day + 1, 6, 0, 0, 0).getTime();
}

function isEventEnded(ev) {
  const endTs = getEventEndTimestamp(ev);
  return endTs !== null && Date.now() >= endTs;
}

function autoCloseEndedEvents() {
  const expired = state.events.filter((ev) => ev.stato !== 'concluso' && isEventEnded(ev));
  if (!expired.length) return;

  const expiredIds = expired.map((ev) => ev.id);
  expired.forEach((ev) => {
    ev.stato = 'concluso';
  });

  supabase
    ?.from('events')
    .update({ stato: 'concluso' })
    .in('id', expiredIds)
    .then(({ error }) => {
      if (error) console.warn('Auto-concluso events error:', error.message);
    });
}
/* ==========================================================================
   BOOTSTRAP & AUTH FLOW
   ========================================================================== */
document.addEventListener('DOMContentLoaded', () => {
  applyPrivacyMode();
  initModalChrome();
  initChromeBindings();
  initHoldToConfirm(handleHoldConfirmed);
  initSwipeActions(handleSwipeRight);

  carousel = new CarouselDepth({
    onSelectModule: (route, title) => {
      transitionWithLoader(title, () => {
        state.launcherOpen = false;
        document.getElementById('hub-launcher').classList.add('is-hidden');
        document.getElementById('app-shell').classList.remove('is-hidden');
        navigateTo(route);
      }, 480);
    },
  });

  if (!isSupabaseConfigured || !supabase) {
    const errEl = document.getElementById('login-error');
    errEl.textContent = 'Configura SUPABASE_URL e SUPABASE_ANON_KEY in js/supabase.js prima di accedere.';
    errEl.classList.remove('is-hidden');
    return;
  }

  initAuth();
});

async function initAuth() {
  showBrandLoader('CONNESSIONE');
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data?.session?.user) {
      await handleAuthenticatedUser(data.session.user);
    } else {
      showAuthScreen();
    }
  } catch (err) {
    console.error('Auth init error:', err);
    showAuthScreen();
  } finally {
    hideBrandLoader();
  }
}

function showAuthScreen() {
  unsubscribeRealtime();
  state.user = null;
  state.profile = null;
  document.getElementById('auth-screen').classList.remove('is-hidden');
  document.getElementById('onboarding-screen').classList.add('is-hidden');
  document.getElementById('hub-launcher').classList.add('is-hidden');
  document.getElementById('app-shell').classList.add('is-hidden');
}

async function handleAuthenticatedUser(user) {
  state.user = user;
  document.getElementById('auth-screen').classList.add('is-hidden');

  const { data: profile, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    console.error('Profile fetch error:', error);
    showToast('Errore nel recupero del profilo.', 'danger');
  }

  if (!profile) {
    document.getElementById('onboarding-screen').classList.remove('is-hidden');
    document.getElementById('onboarding-name')?.focus();
    return;
  }

  state.profile = profile;
  updateUserNameLabels();
  document.getElementById('onboarding-screen').classList.add('is-hidden');

  await loadAllData();
  subscribeRealtime(() => loadAllData({ silent: true }));
  openHubLauncher();
}

function updateUserNameLabels() {
  const name = state.profile?.nome || 'Team';
  document.getElementById('launcher-user-name').textContent = name;
  document.getElementById('sidebar-user-name').textContent = name;
}

async function loadAllData({ silent = false } = {}) {
  if (!supabase || isLoadingData) return;
  isLoadingData = true;
  if (!silent) showBrandLoader('SINCRONIZZAZIONE');

  try {
    const [profilesRes, eventsRes, cashRes, reimbRes, payRes, tasksRes, ideasRes, logRes] = await Promise.all([
      supabase.from('profiles').select('*').order('nome', { ascending: true }),
      supabase.from('events').select('*').order('data', { ascending: true }),
      supabase.from('cash_movements').select('*').order('data', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('reimbursements').select('*').order('created_at', { ascending: false }),
      supabase.from('reimbursement_payments').select('*').order('created_at', { ascending: false }),
      supabase.from('tasks').select('*').order('completato', { ascending: true }).order('created_at', { ascending: false }),
      supabase.from('ideas').select('*').order('created_at', { ascending: false }),
      supabase.from('activity_log').select('*').order('created_at', { ascending: false }).limit(15),
    ]);

    const firstError = [profilesRes, eventsRes, cashRes, reimbRes, payRes, tasksRes, ideasRes, logRes].find((r) => r.error)?.error;
    if (firstError) throw firstError;

    state.profiles = profilesRes.data || [];
    state.events = eventsRes.data || [];
    autoCloseEndedEvents();
    state.cashMovements = cashRes.data || [];
    state.reimbursements = reimbRes.data || [];
    state.reimbursementPayments = payRes.data || [];
    state.tasks = tasksRes.data || [];
    state.ideas = ideasRes.data || [];
    state.activityLog = logRes.data || [];

    refreshCarouselData();
    if (!state.launcherOpen) {
      renderCurrentRoute();
    }
  } catch (err) {
    console.error('Load data error:', err);
    showToast(`Errore sincronizzazione: ${err.message || 'verifica connessione'}`, 'danger', 4200);
  } finally {
    isLoadingData = false;
    if (!silent) hideBrandLoader();
  }
}

/* ==========================================================================
   CHROME, NAVIGATION, PRIVACY & GLOBAL SEARCH
   ========================================================================== */
function initChromeBindings() {
  // Login form
  document.getElementById('login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const errEl = document.getElementById('login-error');
    const submitBtn = document.getElementById('login-submit');
    errEl.classList.add('is-hidden');

    try {
      await runButtonProgress(submitBtn, async () => {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await handleAuthenticatedUser(data.user);
      });
    } catch (err) {
      errEl.textContent = err.message === 'Invalid login credentials'
        ? 'Credenziali errate. Controlla email e password.'
        : err.message || 'Impossibile accedere.';
      errEl.classList.remove('is-hidden');
    }
  });

  // First-login name onboarding
  document.getElementById('onboarding-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('onboarding-name').value.trim();
    if (!nome || !state.user) return;
    const submitBtn = document.getElementById('onboarding-submit');

    try {
      await runButtonProgress(submitBtn, async () => {
        const { data, error } = await supabase
          .from('profiles')
          .upsert([{ id: state.user.id, nome }])
          .select()
          .single();
        if (error) throw error;
        state.profile = data;
      });

      updateUserNameLabels();
      document.getElementById('onboarding-screen').classList.add('is-hidden');
      showToast(`Benvenuto in MAGARI. HUB, ${nome}`, 'income');
      await loadAllData();
      subscribeRealtime(() => loadAllData({ silent: true }));
      openHubLauncher();
    } catch (err) {
      showToast(err.message || 'Errore salvataggio profilo', 'danger');
    }
  });

  // Logout buttons
  const doLogout = async () => {
    showBrandLoader('USCITA');
    await supabase?.auth.signOut();
    showAuthScreen();
    hideBrandLoader();
    showToast('Sessione chiusa', 'neon');
  };
  document.getElementById('logout-btn-desktop')?.addEventListener('click', doLogout);
  document.getElementById('logout-btn-mobile')?.addEventListener('click', doLogout);

  // Apertura modale Il tuo account (Cambio nome + Logout a pressione)
  document.getElementById('launcher-profile-btn')?.addEventListener('click', openProfileModal);
  document.getElementById('sidebar-profile-btn')?.addEventListener('click', openProfileModal);
  document.getElementById('mobile-profile-btn')?.addEventListener('click', openProfileModal);

  // Lista a tendina membri del team nel Carousel 3D
  document.getElementById('team-dropdown-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const wrap = document.getElementById('team-dropdown');
    const menu = document.getElementById('team-dropdown-menu');
    const btn = e.currentTarget;
    if (!wrap || !menu) return;

    const willOpen = menu.classList.contains('is-hidden');
    menu.classList.toggle('is-hidden', !willOpen);
    wrap.classList.toggle('is-open', willOpen);
    btn.setAttribute('aria-expanded', String(willOpen));
    vibrate(8);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#team-dropdown')) {
      closeTeamDropdown();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeTeamDropdown();
  });

  // Privacy toggles (Toggle Squash)
  const togglePrivacy = (e) => {
    state.privacyMode = !state.privacyMode;
    localStorage.setItem('magari_privacy_mode', state.privacyMode ? '1' : '0');
    applyPrivacyMode();
    triggerSquash(e.currentTarget);
    showToast(state.privacyMode ? 'Privacy Mode attiva: cifre sfocate' : 'Cifre visibili', 'neon', 1800);
  };
  document.getElementById('privacy-toggle')?.addEventListener('click', togglePrivacy);
  document.getElementById('launcher-privacy-btn')?.addEventListener('click', togglePrivacy);

  // Reopen 3D Carousel Launcher
  const reopenLauncher = () => {
    vibrate(10);
    openHubLauncher();
  };
  document.getElementById('sidebar-logo-btn')?.addEventListener('click', reopenLauncher);
  document.getElementById('sidebar-launcher-btn')?.addEventListener('click', reopenLauncher);
  document.getElementById('mobile-logo-btn')?.addEventListener('click', reopenLauncher);

  // Sidebar & Bottom Nav Routing
  document.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const route = btn.dataset.route;
      if (route) navigateTo(route);
    });
  });

  // Unico pulsante + in alto a destra — 100% contestuale al modulo attivo
  const handleQuickAdd = (e) => {
    const trigger = e.currentTarget;
    if (state.route === 'cash') {
      openOriginMenu(trigger, [
        { label: 'Nuovo Movimento Cassa', color: '#22d39a', onSelect: () => openMovementModal() },
        { label: 'Nuovo Anticipo / Rimborso', color: '#f5a524', onSelect: () => openReimbursementModal() },
      ]);
    } else if (state.route === 'events') {
      openEventFormModal();
    } else if (state.route === 'tasks') {
      openOriginMenu(trigger, [
        { label: 'Nuovo To-Do', color: '#6ea8fe', onSelect: () => openTaskModal('todo') },
        { label: 'Aggiungi a Da Comprare', color: '#ff47b3', onSelect: () => openTaskModal('acquisto') },
      ]);
    } else if (state.route === 'ideas') {
      openIdeaModal();
    }
  };
  document.getElementById('quick-add-btn')?.addEventListener('click', handleQuickAdd);

  // Global Instant Search (Desktop + Lente espandibile Mobile)
  const topbarEl = document.querySelector('.topbar');
  const searchInput = document.getElementById('global-search');
  const searchDropdown = document.getElementById('search-results');

  const closeMobileSearch = () => {
    topbarEl?.classList.remove('is-search-open');
    searchDropdown?.classList.add('is-hidden');
  };

  document.getElementById('mobile-search-toggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    topbarEl?.classList.add('is-search-open');
    vibrate(8);
    setTimeout(() => searchInput?.focus(), 40);
  });

  document.getElementById('mobile-search-close')?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    closeMobileSearch();
  });

  searchInput?.addEventListener('input', () => {
    const q = searchInput.value.trim().toLowerCase();
    if (q.length < 2) {
      searchDropdown.classList.add('is-hidden');
      return;
    }
    renderGlobalSearchResults(q, searchDropdown, searchInput);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrap') && !e.target.closest('#mobile-search-toggle')) {
      closeMobileSearch();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMobileSearch();
  });
}

function applyPrivacyMode() {
  document.body.classList.toggle('privacy-mode', state.privacyMode);
}

function openHubLauncher() {
  state.launcherOpen = true;
  refreshCarouselData();
  document.getElementById('app-shell').classList.add('is-hidden');
  document.getElementById('hub-launcher').classList.remove('is-hidden');
}

function refreshCarouselData() {
  renderTeamDropdown();
  if (!carousel) return;
  const { saldoCassa, daRimborsare } = getCashSummary();
  const nextEv = getNextEvent();
  const openTasksCount = state.tasks.filter((t) => !t.completato).length;

  carousel.setItems([
    {
      route: 'dashboard',
      eyebrow: 'PANORAMICA',
      title: 'Quadro Generale',
      desc: 'Saldi live, prossimo evento, task urgenti e feed attività del team in tempo reale.',
      metricLabel: 'Disponibile netto',
      metricValue: formatCurrency(saldoCassa - daRimborsare),
      metricClass: saldoCassa - daRimborsare >= 0 ? '' : 'text-danger',
      sensitive: true,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></svg>',
    },
    {
      route: 'cash',
      eyebrow: 'CONTABILITÀ',
      title: 'Cassa & Rimborsi',
      desc: 'Saldo unico, movimenti per tag, anticipi del team, rimborsi parziali e compensazioni.',
      metricLabel: 'Saldo in cassa',
      metricValue: formatCurrency(saldoCassa),
      metricClass: saldoCassa >= 0 ? 'text-income' : 'text-danger',
      sensitive: true,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/><path d="M6 15h4"/></svg>',
    },
    {
      route: 'events',
      eyebrow: 'CALENDARIO',
      title: 'Eventi & Note',
      desc: 'Calendario serate, dossier operativi, link utili e debrief post-serata del collettivo.',
      metricLabel: 'Prossima data',
      metricValue: nextEv ? `${formatDate(nextEv.data)}` : 'Nessuna data',
      metricClass: 'text-neon',
      sensitive: false,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
    },
    {
      route: 'tasks',
      eyebrow: 'OPERATIVITÀ',
      title: 'To-Do & Acquisti',
      desc: 'Checklist operative assegnate e lista materiale da comprare collegata alla cassa.',
      metricLabel: 'Voci aperte',
      metricValue: `${openTasksCount}`,
      metricClass: '',
      sensitive: false,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
    },
    {
      route: 'ideas',
      eyebrow: 'BACHECA CREATIVA',
      title: 'Bacheca Idee',
      desc: 'Spazio per format, location, comunicazione e merch con sistema voti del team.',
      metricLabel: 'Idee salvate',
      metricValue: `${state.ideas.length}`,
      metricClass: '',
      sensitive: false,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.3 1 2.3h6c0-1 .3-1.7 1-2.3A7 7 0 0 0 12 2Z"/></svg>',
    },
  ]);
}

function updateTopbarQuickAdd(route) {
  const btn = document.getElementById('quick-add-btn');
  const label = document.getElementById('quick-add-label');
  if (!btn || !label) return;

  const labels = {
    cash: 'Aggiungi',
    events: 'Nuova Serata',
    tasks: 'Aggiungi',
    ideas: 'Nuova Idea',
  };

  if (labels[route]) {
    label.textContent = labels[route];
    btn.classList.remove('is-hidden');
  } else {
    btn.classList.add('is-hidden');
  }
}

function navigateTo(route) {
  closeTeamDropdown();
  state.route = route;

  document.querySelectorAll('.nav-item, .bottom-nav__item').forEach((el) => {
    el.classList.toggle('is-active', el.dataset.route === route);
  });

  document.querySelectorAll('.module-view').forEach((section) => {
    section.classList.toggle('is-hidden', section.id !== `view-${route}`);
  });

  updateTopbarQuickAdd(route);
  renderCurrentRoute();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderCurrentRoute() {
  switch (state.route) {
    case 'dashboard':
      renderDashboard();
      break;
    case 'cash':
      renderCash();
      break;
    case 'events':
      renderEvents();
      break;
    case 'tasks':
      renderTasks();
      break;
    case 'ideas':
      renderIdeas();
      break;
  }
}

function renderGlobalSearchResults(q, dropdown, input) {
  const results = [];

  state.events.forEach((e) => {
    if (`${e.titolo} ${e.location} ${e.note} ${e.debrief}`.toLowerCase().includes(q)) {
      results.push({ type: 'Evento', title: e.titolo, sub: `${formatDate(e.data)} · ${e.location || 'TBD'}`, onClick: () => { navigateTo('events'); openEventDossierModal(e.id); } });
    }
  });

  state.cashMovements.forEach((m) => {
    if (`${m.causale} ${m.categoria} ${m.creato_da}`.toLowerCase().includes(q)) {
      results.push({ type: 'Cassa', title: m.causale, sub: `${m.categoria} · ${formatDate(m.data)}`, onClick: () => { state.cashSubTab = 'movements'; navigateTo('cash'); flashElementBySelector(`.swipe-row[data-swipe-id="${m.id}"]`); } });
    }
  });

  state.reimbursements.forEach((r) => {
    if (`${r.membro} ${r.causale} ${r.categoria}`.toLowerCase().includes(q)) {
      results.push({ type: 'Anticipo', title: `${r.membro} · ${r.causale}`, sub: `${formatCurrency(r.importo_totale)}`, onClick: () => { state.cashSubTab = 'reimbursements'; state.reimbStatusFilter = 'all'; navigateTo('cash'); flashElementBySelector(`.swipe-row[data-swipe-id="${r.id}"]`); } });
    }
  });

  state.tasks.forEach((t) => {
    if (`${t.testo} ${t.assegnato_a}`.toLowerCase().includes(q)) {
      results.push({ type: t.categoria === 'todo' ? 'To-Do' : 'Acquisto', title: t.testo, sub: t.assegnato_a || 'Non assegnato', onClick: () => { state.tasksSubTab = t.categoria; if (t.categoria === 'todo') state.todoFilter = 'all'; navigateTo('tasks'); flashElementBySelector(`.swipe-row[data-swipe-id="${t.id}"]`); } });
    }
  });

  state.ideas.forEach((i) => {
    if (`${i.titolo} ${i.testo} ${i.tag}`.toLowerCase().includes(q)) {
      results.push({ type: 'Idea', title: i.titolo, sub: i.tag, onClick: () => { state.ideaTagFilter = 'all'; navigateTo('ideas'); flashElementBySelector(`[data-idea-id="${i.id}"]`); } });
    }
  });

  if (!results.length) {
    dropdown.innerHTML = `<div style="padding:14px;text-align:center;" class="text-muted">Nessun risultato per "${escapeHtml(q)}"</div>`;
  } else {
    dropdown.innerHTML = results
      .slice(0, 10)
      .map(
        (r, idx) => `
        <button class="search-item" type="button" data-search-idx="${idx}">
          <div>
            <div style="font-weight:600;font-size:0.86rem;">${escapeHtml(r.title)}</div>
            <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(r.sub)}</div>
          </div>
          <span class="badge">${escapeHtml(r.type)}</span>
        </button>
      `
      )
      .join('');

    dropdown.querySelectorAll('.search-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = results[Number(btn.dataset.searchIdx)];
        dropdown.classList.add('is-hidden');
        input.value = '';
        document.querySelector('.topbar')?.classList.remove('is-search-open');
        item?.onClick?.();
      });
    });
  }

  dropdown.classList.remove('is-hidden');
}

/* ==========================================================================
   ACTIVITY LOG DEEP-LINK NAVIGATION
   ========================================================================== */
function isActivityNavigable(log) {
  if (!log) return false;
  if ((log.azione || '').toLowerCase().includes('eliminat')) return false;
  return ['eventi', 'cassa', 'rimborsi', 'operatività', 'idee', 'profilo'].includes(log.modulo);
}

function handleActivityClick(log) {
  if (!log || !isActivityNavigable(log)) return;
  vibrate(10);

  const mod = log.modulo;
  const tid = log.target_id;

  if (mod === 'eventi') {
    if (tid) {
      const exists = state.events.find((e) => String(e.id) === String(tid));
      if (!exists) {
        showToast('Questa serata è stata eliminata.', 'danger');
        return;
      }
      state.eventStatusFilter = exists.stato === 'concluso' ? 'concluso' : 'active';
      navigateTo('events');
      openEventDossierModal(exists.id);
    } else {
      navigateTo('events');
    }
    return;
  }

  if (mod === 'cassa') {
    if (tid) {
      const exists = state.cashMovements.find((m) => String(m.id) === String(tid));
      if (!exists) {
        showToast('Questo movimento è stato eliminato.', 'danger');
        return;
      }
      state.cashSubTab = 'movements';
      state.cashTypeFilter = 'all';
      state.cashCategoryFilter = 'all';
      navigateTo('cash');
      flashElementBySelector(`.swipe-row[data-swipe-id="${exists.id}"]`);
    } else {
      state.cashSubTab = 'movements';
      navigateTo('cash');
    }
    return;
  }

  if (mod === 'rimborsi') {
    if (tid) {
      const exists = state.reimbursements.find((r) => String(r.id) === String(tid));
      if (!exists) {
        showToast('Questo anticipo è stato eliminato.', 'danger');
        return;
      }
      state.cashSubTab = 'reimbursements';
      state.reimbStatusFilter = 'all';
      navigateTo('cash');
      flashElementBySelector(`.swipe-row[data-swipe-id="${exists.id}"]`);
    } else {
      state.cashSubTab = 'reimbursements';
      navigateTo('cash');
    }
    return;
  }

  if (mod === 'operatività') {
    if (tid) {
      const exists = state.tasks.find((t) => String(t.id) === String(tid));
      if (!exists) {
        showToast('Questa voce è stata eliminata.', 'danger');
        return;
      }
      state.tasksSubTab = exists.categoria || log.target_subtab || 'todo';
      if (state.tasksSubTab === 'todo') state.todoFilter = 'all';
      navigateTo('tasks');
      flashElementBySelector(`.swipe-row[data-swipe-id="${exists.id}"]`);
    } else {
      navigateTo('tasks');
    }
    return;
  }

  if (mod === 'idee') {
    if (tid) {
      const exists = state.ideas.find((i) => String(i.id) === String(tid));
      if (!exists) {
        showToast('Questa idea è stata eliminata.', 'danger');
        return;
      }
      state.ideaTagFilter = 'all';
      navigateTo('ideas');
      flashElementBySelector(`[data-idea-id="${exists.id}"]`);
    } else {
      navigateTo('ideas');
    }
    return;
  }

  if (mod === 'profilo') {
    openProfileModal();
  }
}

/* ==========================================================================
   MODULE 1 — DASHBOARD (QUADRO GENERALE)
   ========================================================================== */
function renderDashboard() {
  const container = document.getElementById('view-dashboard');
  const { saldoCassa, daRimborsare, disponibileNetto } = getCashSummary();
  const nextEv = getNextEvent();
  const pendingTodos = state.tasks.filter((t) => !t.completato).slice(0, 5);
  const openReimbsCount = state.reimbursements.filter((r) => r.stato !== 'saldato').length;

  let nextEventHtml = `
    <div class="empty-state" style="padding:26px 16px;">
      <div class="empty-state__square"></div>
      <p class="text-muted">Nessuna serata futura in calendario.</p>
      <button class="btn btn--secondary btn--sm" id="dash-add-event" type="button">Vai al Calendario</button>
    </div>
  `;

  if (nextEv) {
    const days = daysUntil(nextEv.data);
    const countdown = days === 0 ? 'OGGI' : days === 1 ? 'DOMANI' : `TRA ${days} GIORNI`;
    const st = EVENT_STATUSES[nextEv.stato] || EVENT_STATUSES.in_organizzazione;
    nextEventHtml = `
      <div class="card card--interactive" id="dash-next-event" style="cursor:pointer;border-color:var(--border-neon);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
          <span class="badge badge--neon">${countdown}</span>
          <span class="badge ${st.badge}">${st.label}</span>
        </div>
        <h3 class="h2" style="margin-bottom:6px;">${escapeHtml(nextEv.titolo)}</h3>
        <p class="text-muted">${formatDate(nextEv.data, { includeYear: true })}${nextEv.orario ? ` · ${escapeHtml(nextEv.orario)}` : ''}${nextEv.location ? ` · ${escapeHtml(nextEv.location)}` : ''}</p>
        <div style="margin-top:14px;font-size:0.82rem;color:var(--neon);font-weight:600;">Apri dossier serata →</div>
      </div>
    `;
  }

  const visibleLogs = state.activityLog.slice(0, 10);

  container.innerHTML = `
    <div class="page-header">
      <div>
        <p class="eyebrow">MAGARI. HQ · LIVE OVERVIEW</p>
        <h1 class="h1">Quadro Generale</h1>
      </div>
      <div class="page-header__actions">
        <button class="btn btn--secondary btn--sm desktop-only" id="dash-go-cash" type="button">Apri Cassa</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <p class="eyebrow">SALDO CASSA </p>
        <div class="kpi-card__value sensitive-amount ${saldoCassa >= 0 ? 'text-income' : 'text-danger'}">${formatCurrency(saldoCassa)}</div>
        <p class="kpi-card__sub">${state.cashMovements.length} movimenti registrati</p>
      </div>

      <div class="kpi-card">
        <p class="eyebrow">DA RIMBORSARE</p>
        <div class="kpi-card__value sensitive-amount ${daRimborsare > 0 ? 'text-warning' : ''}">${formatCurrency(daRimborsare)}</div>
        <p class="kpi-card__sub">${openReimbsCount} anticipi aperti o parziali</p>
      </div>

      <div class="kpi-card kpi-card--highlight">
        <p class="eyebrow">DISPONIBILE NETTO </p>
        <div class="kpi-card__value sensitive-amount ${disponibileNetto >= 0 ? '' : 'text-danger'}">${formatCurrency(disponibileNetto)}</div>
        <p class="kpi-card__sub">Cassa reale meno anticipi da saldare</p>
      </div>
    </div>

    <div class="dashboard-grid">
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="card">
          <div class="section-card__head">
            <div>
              <p class="eyebrow">NEXT DROP</p>
              <h2 class="h3">Prossimo Evento</h2>
            </div>
            <button class="btn btn--ghost btn--sm" id="dash-all-events" type="button">Calendario</button>
          </div>
          ${nextEventHtml}
        </div>

        <div class="card">
          <div class="section-card__head">
            <div>
              <p class="eyebrow">PRIORITÀ</p>
              <h2 class="h3">Cose da fare &amp; Acquisti aperti</h2>
            </div>
            <button class="btn btn--ghost btn--sm" id="dash-all-tasks" type="button">Vedi tutti</button>
          </div>
          ${
            pendingTodos.length
              ? pendingTodos
                  .map(
                    (t) => `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--border-subtle);">
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                      <button class="check-box" data-dash-toggle="${t.id}" type="button" aria-label="Completa"></button>
                      <div style="min-width:0;">
                        <div style="font-size:0.88rem;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(t.testo)}</div>
                        <div class="text-muted" style="font-size:0.74rem;">
                          ${t.categoria === 'acquisto' ? 'Acquisto' : 'To-Do'}${t.assegnato_a ? ` · ${escapeHtml(t.assegnato_a)}` : ''}${t.scadenza ? ` · Scad. ${formatDate(t.scadenza)}` : ''}
                        </div>
                      </div>
                    </div>
                    ${t.budget_stimato ? `<span class="badge mono sensitive-amount">${formatCurrency(t.budget_stimato)}</span>` : ''}
                  </div>
                `
                  )
                  .join('')
              : `<p class="text-muted" style="padding:8px 0;">Tutto spuntato, nessuna voce in sospeso.</p>`
          }
        </div>
      </div>

      <div class="card">
        <div class="section-card__head">
          <div>
            <p class="eyebrow">TEAM PULSE</p>
            <h2 class="h3">Activity Log Live</h2>
          </div>
          <span class="live-badge"><span class="live-badge__dot"></span> SYNC</span>
        </div>
        <div class="activity-list">
          ${
            visibleLogs.length
              ? visibleLogs
                  .map((log, idx) => {
                    const [subject, diffPart] = String(log.dettaglio || '').split(' || ');
                    const clickable = isActivityNavigable(log);
                    const tagOpen = clickable
                      ? `<button type="button" class="activity-item activity-item--link" data-activity-idx="${idx}">`
                      : `<div class="activity-item">`;
                    const tagClose = clickable ? `</button>` : `</div>`;

                    return `
                      ${tagOpen}
                        <span class="activity-item__dot"></span>
                        <div style="flex:1;min-width:0;">
                          <div style="font-size:0.85rem;line-height:1.35;">
                            <strong>${escapeHtml(log.utente)}</strong>
                            <span class="text-muted"> ${escapeHtml(log.azione)} · </span>
                            <span>${escapeHtml(subject)}</span>
                          </div>
                          ${diffPart ? `<div class="activity-diff">${escapeHtml(diffPart)}</div>` : ''}
                          <div class="mono" style="font-size:0.7rem;color:var(--text-muted);margin-top:4px;">
                            ${escapeHtml(log.modulo.toUpperCase())} · ${formatRelativeTime(log.created_at)}
                          </div>
                        </div>
                        ${clickable ? `<span class="activity-item__arrow">→</span>` : ''}
                      ${tagClose}
                    `;
                  })
                  .join('')
              : `<p class="text-muted">Ancora nessuna attività registrata.</p>`
          }
        </div>
      </div>
    </div>
  `;

  document.getElementById('dash-go-cash')?.addEventListener('click', () => navigateTo('cash'));
  document.getElementById('dash-all-events')?.addEventListener('click', () => navigateTo('events'));
  document.getElementById('dash-all-tasks')?.addEventListener('click', () => navigateTo('tasks'));
  document.getElementById('dash-add-event')?.addEventListener('click', () => navigateTo('events'));
  document.getElementById('dash-next-event')?.addEventListener('click', () => nextEv && openEventDossierModal(nextEv.id));

  container.querySelectorAll('[data-dash-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => toggleTaskCompletion(btn.dataset.dashToggle));
  });

  container.querySelectorAll('[data-activity-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const log = visibleLogs[Number(btn.dataset.activityIdx)];
      handleActivityClick(log);
    });
  });
}

/* ==========================================================================
   MODULE 2 — CASSA & RIMBORSI
   ========================================================================== */
function renderCash() {
  const container = document.getElementById('view-cash');
  const { saldoCassa, daRimborsare, disponibileNetto } = getCashSummary();

  container.innerHTML = `
    <div class="page-header">
      <div>
        <p class="eyebrow">CONTABILITÀ · SALDO UNICO</p>
        <h1 class="h1">Cassa &amp; Rimborsi</h1>
      </div>
      <div class="page-header__actions">
        <button class="btn btn--secondary btn--sm btn-progress" id="cash-export-csv" type="button">
          <span class="btn-progress__label">Export CSV</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <p class="eyebrow">SALDO CASSA</p>
        <div class="kpi-card__value sensitive-amount ${saldoCassa >= 0 ? 'text-income' : 'text-danger'}">${formatCurrency(saldoCassa)}</div>
      </div>
      <div class="kpi-card">
        <p class="eyebrow">DA RIMBORSARE</p>
        <div class="kpi-card__value sensitive-amount text-warning">${formatCurrency(daRimborsare)}</div>
      </div>
      <div class="kpi-card kpi-card--highlight">
        <p class="eyebrow">NETTO DISPONIBILE</p>
        <div class="kpi-card__value sensitive-amount">${formatCurrency(disponibileNetto)}</div>
      </div>
    </div>

    <div style="margin-bottom:18px;">
      <div class="segmented" id="cash-subtab-switch">
       <button class="segmented__btn ${state.cashSubTab === 'movements' ? 'is-active' : ''}" data-subtab="movements" type="button">Movimenti (${state.cashMovements.length})</button>
      <button class="segmented__btn ${state.cashSubTab === 'reimbursements' ? 'is-active' : ''}" data-subtab="reimbursements" type="button">Rimborsi (${state.reimbursements.filter((r) => r.stato !== 'saldato').length})</button> 
      </div>
    </div>

    <div id="cash-subview"></div>
  `;

  document.getElementById('cash-export-csv')?.addEventListener('click', (e) => exportCashCsv(e.currentTarget));

  container.querySelectorAll('#cash-subtab-switch .segmented__btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cashSubTab = btn.dataset.subtab;
      vibrate(8);
      renderCash();
    });
  });

  const subview = document.getElementById('cash-subview');
  if (state.cashSubTab === 'movements') {
    renderCashMovementsSubview(subview);
  } else {
    renderReimbursementsSubview(subview);
  }
}

function renderCashMovementsSubview(subview) {
  const outflowByTag = {};
  let totalOutflow = 0;
  state.cashMovements
    .filter((m) => m.tipo === 'uscita')
    .forEach((m) => {
      const cat = m.categoria || 'Altro';
      const val = Number(m.importo) || 0;
      outflowByTag[cat] = round2((outflowByTag[cat] || 0) + val);
      totalOutflow += val;
    });

  const breakdownEntries = Object.entries(outflowByTag).sort((a, b) => b[1] - a[1]);

  const filtered = state.cashMovements.filter((m) => {
    if (state.cashTypeFilter !== 'all' && m.tipo !== state.cashTypeFilter) return false;
    if (state.cashCategoryFilter !== 'all' && m.categoria !== state.cashCategoryFilter) return false;
    return true;
  });

  subview.innerHTML = `
    ${
      breakdownEntries.length
        ? `
        <div class="tag-breakdown">
          ${breakdownEntries
            .map(([cat, val]) => {
              const pct = totalOutflow > 0 ? Math.round((val / totalOutflow) * 100) : 0;
              return `
                <div class="tag-stat">
                  <div class="tag-stat__head">
                    <span style="font-weight:600;">${escapeHtml(cat)}</span>
                    <span class="mono sensitive-amount text-danger">${formatCurrency(val)} (${pct}%)</span>
                  </div>
                  <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
        : ''
    }

    <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <div class="chip-bar">
        ${['all', 'entrata', 'uscita']
          .map(
            (t) =>
              `<button class="chip ${state.cashTypeFilter === t ? 'is-active' : ''}" data-type-filter="${t}" type="button">${t === 'all' ? 'Tutti' : t === 'entrata' ? 'Entrate' : 'Uscite'}</button>`
          )
          .join('')}
      </div>
      <div class="chip-bar">
        <button class="chip ${state.cashCategoryFilter === 'all' ? 'is-active' : ''}" data-cat-filter="all" type="button">Tutti i tag</button>
        ${CASH_CATEGORIES.map(
          (cat) =>
            `<button class="chip ${state.cashCategoryFilter === cat ? 'is-active' : ''}" data-cat-filter="${escapeHtml(cat)}" type="button">${escapeHtml(cat)}</button>`
        ).join('')}
      </div>
    </div>

    <div>
      ${
        filtered.length
          ? filtered
              .map((m) => {
                const ev = m.event_id ? getEventById(m.event_id) : null;
                const isIncome = m.tipo === 'entrata';
                return `
                  <div class="swipe-row" data-swipe-id="${m.id}">
                    <div class="swipe-row__actions">
                      <div class="swipe-row__left"></div>
                      <div class="swipe-row__right">
                        <button class="btn btn--secondary btn--sm" data-edit-mov="${m.id}" type="button">Modifica</button>
                        <button class="hold-btn" data-hold-action="delete-movement" data-hold-id="${m.id}" type="button">
                          <span class="hold-btn__fill"></span>
                          <span class="hold-btn__text">Elimina</span>
                        </button>
                      </div>
                    </div>

                    <div class="swipe-row__content">
                      <div style="min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                          <span style="font-weight:600;font-size:0.93rem;">${escapeHtml(m.causale)}</span>
                          <span class="badge">${escapeHtml(m.categoria || 'Altro')}</span>
                          ${ev ? `<span class="badge badge--neon">${escapeHtml(ev.titolo)}</span>` : ''}
                        </div>
                        <div class="text-muted" style="font-size:0.76rem;">
                          ${formatDate(m.data, { includeYear: true })} · Inserito da ${escapeHtml(m.creato_da)}
                        </div>
                      </div>

                      <div style="display:flex;align-items:center;gap:12px;">
                        <div class="mono sensitive-amount ${isIncome ? 'text-income' : 'text-danger'}" style="font-weight:700;font-size:1rem;white-space:nowrap;">
                          ${isIncome ? '+' : '-'}${formatCurrency(m.importo)}
                        </div>
                        <div class="row-desktop-actions desktop-only">
                          <button class="btn btn--ghost btn--sm" data-edit-mov="${m.id}" type="button">Modifica</button>
                          <button class="hold-btn" data-hold-action="delete-movement" data-hold-id="${m.id}" type="button">
                            <span class="hold-btn__fill"></span>
                            <span class="hold-btn__text">Elimina</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')
          : `
            <div class="empty-state">
              <div class="empty-state__square"></div>
              <p class="text-muted">Nessun movimento corrisponde ai filtri selezionati.</p>
            </div>
          `
      }
    </div>
  `;

  subview.querySelectorAll('[data-type-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cashTypeFilter = btn.dataset.typeFilter;
      renderCashMovementsSubview(subview);
    });
  });

  subview.querySelectorAll('[data-cat-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cashCategoryFilter = btn.dataset.catFilter;
      renderCashMovementsSubview(subview);
    });
  });

  subview.querySelectorAll('[data-edit-mov]').forEach((btn) => {
    btn.addEventListener('click', () => openMovementModal(btn.dataset.editMov));
  });
}

function renderReimbursementsSubview(subview) {
  const byPerson = new Map();
  state.reimbursements.forEach((r) => {
    const key = r.membro.trim().toLowerCase();
    if (!byPerson.has(key)) {
      byPerson.set(key, { name: r.membro.trim(), totale: 0, saldato: 0, residuo: 0, countOpen: 0 });
    }
    const entry = byPerson.get(key);
    const tot = Number(r.importo_totale) || 0;
    const paid = Number(r.importo_saldato) || 0;
    const res = Math.max(0, round2(tot - paid));
    entry.totale = round2(entry.totale + tot);
    entry.saldato = round2(entry.saldato + paid);
    entry.residuo = round2(entry.residuo + res);
    if (r.stato !== 'saldato') entry.countOpen += 1;
  });

  const personSummaries = Array.from(byPerson.values()).sort((a, b) => b.residuo - a.residuo);

  const filtered = state.reimbursements.filter((r) => {
    if (state.reimbStatusFilter === 'open') return r.stato !== 'saldato';
    if (state.reimbStatusFilter === 'saldato') return r.stato === 'saldato';
    return true;
  });

  subview.innerHTML = `
    ${
      personSummaries.length
        ? `
        <div class="person-summary-grid">
          ${personSummaries
            .map((p) => {
              const pct = p.totale > 0 ? Math.min(100, Math.round((p.saldato / p.totale) * 100)) : 100;
              return `
                <div class="card" style="padding:15px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <strong style="font-size:0.95rem;">${escapeHtml(p.name)}</strong>
                    <span class="badge ${p.residuo > 0 ? 'badge--warning' : 'badge--income'}">${p.residuo > 0 ? `${p.countOpen} aperti` : 'Pari'}</span>
                  </div>
                  <div class="mono sensitive-amount ${p.residuo > 0 ? 'text-warning' : 'text-income'}" style="font-size:1.25rem;font-weight:700;margin-bottom:8px;">
                    ${p.residuo > 0 ? `${formatCurrency(p.residuo)} da avere` : '0,00 €'}
                  </div>
                  <div class="progress-track"><div class="progress-fill progress-fill--income" style="width:${pct}%;"></div></div>
                  <div class="text-muted" style="font-size:0.72rem;margin-top:6px;">Saldato ${pct}% su <span class="mono sensitive-amount">${formatCurrency(p.totale)}</span></div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
        : ''
    }

    <div class="chip-bar" style="margin-bottom:14px;">
      <button class="chip ${state.reimbStatusFilter === 'open' ? 'is-active' : ''}" data-reimb-filter="open" type="button">Aperti &amp; Parziali</button>
      <button class="chip ${state.reimbStatusFilter === 'saldato' ? 'is-active' : ''}" data-reimb-filter="saldato" type="button">Saldati</button>
      <button class="chip ${state.reimbStatusFilter === 'all' ? 'is-active' : ''}" data-reimb-filter="all" type="button">Tutti</button>
    </div>

    <div>
      ${
        filtered.length
          ? filtered
              .map((r) => {
                const tot = Number(r.importo_totale) || 0;
                const paid = Number(r.importo_saldato) || 0;
                const residuo = Math.max(0, round2(tot - paid));
                const pct = tot > 0 ? Math.min(100, Math.round((paid / tot) * 100)) : 0;
                const ev = r.event_id ? getEventById(r.event_id) : null;
                const payments = state.reimbursementPayments.filter((p) => p.reimbursement_id === r.id);
                const statusBadge =
                  r.stato === 'saldato'
                    ? 'badge--income'
                    : r.stato === 'parziale'
                    ? 'badge--warning'
                    : 'badge--danger';

                return `
                  <div class="swipe-row" data-swipe-id="${r.id}" ${r.stato !== 'saldato' ? 'data-swipe-right-action="settle-reimbursement"' : ''}>
                    <div class="swipe-row__actions">
                      <div class="swipe-row__left">${r.stato !== 'saldato' ? 'Rimborsa →' : ''}</div>
                      <div class="swipe-row__right">
                        <button class="btn btn--secondary btn--sm" data-edit-reimb="${r.id}" type="button">Modifica</button>
                        <button class="hold-btn" data-hold-action="delete-reimbursement" data-hold-id="${r.id}" type="button">
                          <span class="hold-btn__fill"></span>
                          <span class="hold-btn__text">Elimina</span>
                        </button>
                      </div>
                    </div>

                    <div class="swipe-row__content" style="flex-direction:column;align-items:stretch;">
                      <div class="reimb-row__top">
                        <div class="reimb-row__info">
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                            <strong style="font-size:0.95rem;">${escapeHtml(r.membro)}</strong>
                            <span class="text-muted">·</span>
                            <span>${escapeHtml(r.causale)}</span>
                            <span class="badge ${statusBadge}">${r.stato.toUpperCase()}</span>
                            <span class="badge">${escapeHtml(r.categoria || 'Altro')}</span>
                            ${ev ? `<span class="badge badge--neon">${escapeHtml(ev.titolo)}</span>` : ''}
                          </div>
                          <div class="text-muted" style="font-size:0.75rem;">
                            ${formatDate(r.data, { includeYear: true })} · Segnato da ${escapeHtml(r.creato_da)}
                          </div>
                        </div>

                        <div class="reimb-row__right">
                          <div class="reimb-row__amounts">
                            <div class="mono sensitive-amount ${residuo > 0 ? 'text-warning' : 'text-income'}" style="font-weight:700;font-size:1rem;">
                              ${residuo > 0 ? `Residuo ${formatCurrency(residuo)}` : 'SALDATO'}
                            </div>
                            <div class="mono sensitive-amount text-muted" style="font-size:0.72rem;">
                              ${formatCurrency(paid)} / ${formatCurrency(tot)}
                            </div>
                          </div>

                          ${
                            r.stato !== 'saldato'
                              ? `<button class="btn btn--income btn--sm" data-settle-reimb="${r.id}" type="button">Rimborsa / Compensa</button>`
                              : ''
                          }
                          <div class="row-desktop-actions desktop-only">
                            <button class="btn btn--ghost btn--sm" data-edit-reimb="${r.id}" type="button">Modifica</button>
                            <button class="hold-btn" data-hold-action="delete-reimbursement" data-hold-id="${r.id}" type="button">
                              <span class="hold-btn__fill"></span>
                              <span class="hold-btn__text">Elimina</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      <div style="margin-top:8px;">
                        <div class="progress-track"><div class="progress-fill progress-fill--income" style="width:${pct}%;"></div></div>
                      </div>

                      ${
                        payments.length
                          ? `
                          <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:6px;">
                            <p class="eyebrow">STORICO RIMBORSI / COMPENSAZIONI</p>
                            ${payments
                              .map(
                                (p) => `
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.78rem;">
                                  <div>
                                    <span class="mono sensitive-amount text-income" style="font-weight:600;">${formatCurrency(p.importo)}</span>
                                    <span class="badge" style="margin:0 6px;">${p.modalita === 'cassa' ? 'Da Cassa' : 'Compensazione'}</span>
                                    <span class="text-muted">${escapeHtml(p.nota || formatDate(p.created_at))} · ${escapeHtml(p.creato_da)}</span>
                                  </div>
                                  <button class="hold-btn" style="height:26px;padding:0 9px;font-size:0.72rem;" data-hold-action="delete-payment" data-hold-id="${p.id}" data-hold-extra="${r.id}" type="button">
                                    <span class="hold-btn__fill"></span>
                                    <span class="hold-btn__text">Annulla</span>
                                  </button>
                                </div>
                              `
                              )
                              .join('')}
                          </div>
                        `
                          : ''
                      }
                    </div>
                  </div>
                `;
              })
              .join('')
          : `
            <div class="empty-state">
              <div class="empty-state__square"></div>
              <p class="text-muted">Nessun anticipo in questa sezione.</p>
            </div>
          `
      }
    </div>
  `;

  subview.querySelectorAll('[data-reimb-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.reimbStatusFilter = btn.dataset.reimbFilter;
      renderReimbursementsSubview(subview);
    });
  });

  subview.querySelectorAll('[data-settle-reimb]').forEach((btn) => {
    btn.addEventListener('click', () => openSettleModal(btn.dataset.settleReimb));
  });

  subview.querySelectorAll('[data-edit-reimb]').forEach((btn) => {
    btn.addEventListener('click', () => openReimbursementModal(btn.dataset.editReimb));
  });
}

/* --- CASH MODALS --- */
function eventOptionsHtml(selectedId = '') {
  return `<option value="">Nessun evento collegato</option>` +
    state.events
      .map((e) => `<option value="${e.id}" ${e.id === selectedId ? 'selected' : ''}>${escapeHtml(e.titolo)} (${formatDate(e.data)})</option>`)
      .join('');
}

function openMovementModal(editId = null, prefill = null) {
  const existing = editId ? state.cashMovements.find((m) => m.id === editId) : null;
  let currentType = existing?.tipo || prefill?.tipo || 'uscita';

  openModal({
    eyebrow: existing ? 'MODIFICA MOVIMENTO' : 'NUOVO MOVIMENTO CASSA',
    title: existing ? 'Modifica movimento' : 'Registra in Cassa',
    html: `
      <form id="movement-form" class="form-stack">
        <div class="segmented segmented--full" id="mov-type-switch">
          <button type="button" class="segmented__btn ${currentType === 'entrata' ? 'is-active' : ''}" data-type="entrata" data-tone="income">+ Entrata</button>
          <button type="button" class="segmented__btn ${currentType === 'uscita' ? 'is-active' : ''}" data-type="uscita" data-tone="danger">- Uscita</button>
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="mov-importo">Importo (€)</label>
            <input id="mov-importo" type="number" step="0.01" min="0.01" class="input mono" placeholder="0.00" value="${existing?.importo ?? prefill?.importo ?? ''}" required />
          </div>
          <div class="field">
            <label class="field__label" for="mov-data">Data</label>
            <input id="mov-data" type="date" class="input mono" value="${existing?.data || todayISO()}" required />
          </div>
        </div>

        <div class="field">
          <label class="field__label" for="mov-causale">Causale</label>
          <input id="mov-causale" type="text" class="input" placeholder="Es. Incasso ingressi / Affitto casse" value="${escapeHtml(existing?.causale || prefill?.causale || '')}" required />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="mov-categoria">Tag Categoria</label>
            <select id="mov-categoria" class="select">
              ${CASH_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${(existing?.categoria || prefill?.categoria || 'Altro') === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="mov-event">Evento (opzionale)</label>
            <select id="mov-event" class="select">${eventOptionsHtml(existing?.event_id || prefill?.event_id || '')}</select>
          </div>
        </div>

        <button id="mov-submit" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">${existing ? 'Aggiorna movimento' : 'Salva movimento'}</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>
    `,
    onMount: (body) => {
      body.querySelectorAll('#mov-type-switch .segmented__btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentType = btn.dataset.type;
          body.querySelectorAll('#mov-type-switch .segmented__btn').forEach((b) => b.classList.toggle('is-active', b === btn));
          vibrate(8);
        });
      });

      body.querySelector('#movement-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const importo = round2(body.querySelector('#mov-importo').value);
        const dataVal = body.querySelector('#mov-data').value;
        const causale = body.querySelector('#mov-causale').value.trim();
        const categoria = body.querySelector('#mov-categoria').value;
        const event_id = body.querySelector('#mov-event').value || null;
        if (!importo || importo <= 0 || !causale) return;

        const submitBtn = body.querySelector('#mov-submit');
        try {
          await runButtonProgress(submitBtn, async () => {
            if (existing) {
              const changes = [];
              if (existing.tipo !== currentType) changes.push(`Tipo: ${existing.tipo} → ${currentType}`);
              if (round2(existing.importo) !== importo) changes.push(`Importo: ${formatCurrency(existing.importo)} → ${formatCurrency(importo)}`);
              if (existing.causale !== causale) changes.push(`Causale: "${existing.causale}" → "${causale}"`);
              if ((existing.categoria || 'Altro') !== categoria) changes.push(`Tag: ${existing.categoria || 'Altro'} → ${categoria}`);
              if (existing.data !== dataVal) changes.push(`Data: ${formatDate(existing.data)} → ${formatDate(dataVal)}`);
              if ((existing.event_id || null) !== event_id) {
                const evName = event_id ? getEventById(event_id)?.titolo || 'Evento' : 'Nessuno';
                changes.push(`Evento: ${evName}`);
              }

              const { error } = await supabase
                .from('cash_movements')
                .update({ tipo: currentType, importo, data: dataVal, causale, categoria, event_id })
                .eq('id', existing.id);
              if (error) throw error;

              if (changes.length) {
                await logActivity({
                  azione: 'ha modificato movimento',
                  dettaglio: formatLogDetail(causale, changes),
                  modulo: 'cassa',
                  utente: state.profile.nome,
                  target_id: existing.id,
                  target_subtab: 'movements',
                });
              }
            } else {
              const { data: created, error } = await supabase
                .from('cash_movements')
                .insert([{ tipo: currentType, importo, data: dataVal, causale, categoria, event_id, creato_da: state.profile.nome }])
                .select()
                .single();
              if (error) throw error;
              await logActivity({
                azione: currentType === 'entrata' ? 'ha registrato entrata' : 'ha registrato uscita',
                dettaglio: `${currentType === 'entrata' ? '+' : '-'}${formatCurrency(importo)} · ${causale}`,
                modulo: 'cassa',
                utente: state.profile.nome,
                target_id: created?.id,
                target_subtab: 'movements',
              });
            }
          });
          closeModal();
          showToast(existing ? 'Movimento aggiornato' : 'Movimento salvato in cassa', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore salvataggio movimento', 'danger');
        }
      });
    },
  });
}

function openReimbursementModal(editId = null, prefill = null) {
  const existing = editId ? state.reimbursements.find((r) => r.id === editId) : null;
  const knownNames = [...new Set([...state.profiles.map((p) => p.nome), ...state.reimbursements.map((r) => r.membro)])];

  openModal({
    eyebrow: existing ? 'MODIFICA ANTICIPO' : 'NUOVO ANTICIPO TEAM',
    title: existing ? 'Modifica anticipo' : 'Chi ha anticipato i soldi?',
    html: `
      <form id="reimb-form" class="form-stack">
        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="reimb-membro">Membro che ha anticipato</label>
            <input id="reimb-membro" list="team-names-list" type="text" class="input" placeholder="Es. Matteo" value="${escapeHtml(existing?.membro || prefill?.membro || state.profile?.nome || '')}" required />
            <datalist id="team-names-list">
              ${knownNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="field">
            <label class="field__label" for="reimb-importo">Importo anticipato (€)</label>
            <input id="reimb-importo" type="number" step="0.01" min="0.01" class="input mono" placeholder="0.00" value="${existing?.importo_totale ?? prefill?.importo ?? ''}" required />
          </div>
        </div>

        <div class="field">
          <label class="field__label" for="reimb-causale">Causale spesa</label>
          <input id="reimb-causale" type="text" class="input" placeholder="Es. Stampa poster / Braccialetti" value="${escapeHtml(existing?.causale || prefill?.causale || '')}" required />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="reimb-categoria">Tag Categoria</label>
            <select id="reimb-categoria" class="select">
              ${CASH_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${(existing?.categoria || prefill?.categoria || 'Materiale') === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="reimb-data">Data</label>
            <input id="reimb-data" type="date" class="input mono" value="${existing?.data || todayISO()}" required />
          </div>
        </div>

        <div class="field">
          <label class="field__label" for="reimb-event">Evento (opzionale)</label>
          <select id="reimb-event" class="select">${eventOptionsHtml(existing?.event_id || prefill?.event_id || '')}</select>
        </div>

        <button id="reimb-submit" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">${existing ? 'Aggiorna anticipo' : 'Salva anticipo'}</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>
    `,
    onMount: (body) => {
      body.querySelector('#reimb-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const membro = body.querySelector('#reimb-membro').value.trim();
        const importo_totale = round2(body.querySelector('#reimb-importo').value);
        const causale = body.querySelector('#reimb-causale').value.trim();
        const categoria = body.querySelector('#reimb-categoria').value;
        const dataVal = body.querySelector('#reimb-data').value;
        const event_id = body.querySelector('#reimb-event').value || null;
        if (!membro || !importo_totale || !causale) return;

        if (existing && importo_totale < Number(existing.importo_saldato)) {
          showToast('Il totale non può essere inferiore a quanto già rimborsato.', 'danger');
          return;
        }

        const submitBtn = body.querySelector('#reimb-submit');
        try {
          await runButtonProgress(submitBtn, async () => {
            if (existing) {
              const changes = [];
              if (existing.membro !== membro) changes.push(`Membro: ${existing.membro} → ${membro}`);
              if (round2(existing.importo_totale) !== importo_totale) changes.push(`Importo: ${formatCurrency(existing.importo_totale)} → ${formatCurrency(importo_totale)}`);
              if (existing.causale !== causale) changes.push(`Causale: "${existing.causale}" → "${causale}"`);
              if ((existing.categoria || 'Altro') !== categoria) changes.push(`Tag: ${existing.categoria || 'Altro'} → ${categoria}`);
              if (existing.data !== dataVal) changes.push(`Data: ${formatDate(existing.data)} → ${formatDate(dataVal)}`);

              const paid = Number(existing.importo_saldato) || 0;
              const stato = paid >= importo_totale - 0.005 ? 'saldato' : paid > 0 ? 'parziale' : 'aperto';
              const { error } = await supabase
                .from('reimbursements')
                .update({ membro, importo_totale, causale, categoria, data: dataVal, event_id, stato })
                .eq('id', existing.id);
              if (error) throw error;

              if (changes.length) {
                await logActivity({
                  azione: 'ha modificato anticipo',
                  dettaglio: formatLogDetail(`${membro} · ${causale}`, changes),
                  modulo: 'rimborsi',
                  utente: state.profile.nome,
                  target_id: existing.id,
                  target_subtab: 'reimbursements',
                });
              }
            } else {
              const { data: created, error } = await supabase
                .from('reimbursements')
                .insert([{ membro, importo_totale, causale, categoria, data: dataVal, event_id, creato_da: state.profile.nome }])
                .select()
                .single();
              if (error) throw error;
              await logActivity({
                azione: 'ha segnato anticipo',
                dettaglio: `${membro} +${formatCurrency(importo_totale)} (${causale})`,
                modulo: 'rimborsi',
                utente: state.profile.nome,
                target_id: created?.id,
                target_subtab: 'reimbursements',
              });
            }
          });
          closeModal();
          showToast(existing ? 'Anticipo aggiornato' : 'Anticipo registrato', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore salvataggio anticipo', 'danger');
        }
      });
    },
  });
}

function openSettleModal(reimbId) {
  const r = state.reimbursements.find((item) => item.id === reimbId);
  if (!r) return;

  const residuo = Math.max(0, round2(Number(r.importo_totale) - Number(r.importo_saldato)));
  if (residuo <= 0) return;

  let modalita = 'cassa';

  openModal({
    eyebrow: `RIMBORSO A ${r.membro.toUpperCase()}`,
    title: 'Rimborsa o Compensa',
    html: `
      <div class="card" style="margin-bottom:14px;padding:14px;">
        <div style="font-weight:600;">${escapeHtml(r.causale)}</div>
        <div class="text-muted" style="font-size:0.8rem;margin-top:4px;">
          Residuo aperto: <strong class="mono text-warning sensitive-amount">${formatCurrency(residuo)}</strong>
          su <span class="mono sensitive-amount">${formatCurrency(r.importo_totale)}</span>
        </div>
      </div>

      <form id="settle-form" class="form-stack">
        <div class="field">
          <label class="field__label">Modalità</label>
          <div class="segmented segmented--full" id="settle-mode-switch">
            <button type="button" class="segmented__btn is-active" data-mode="cassa" data-tone="income">Paga da Cassa</button>
            <button type="button" class="segmented__btn" data-mode="compensazione">Compensazione</button>
          </div>
          <p id="settle-mode-hint" class="text-muted" style="font-size:0.76rem;margin-top:4px;">
            Crea automaticamente una voce in uscita nella Cassa collegata a questo rimborso.
          </p>
        </div>

        <div class="field">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <label class="field__label" for="settle-amount">Importo da saldare (€)</label>
            <button type="button" class="btn btn--ghost btn--sm" id="settle-full-btn" style="height:26px;font-size:0.74rem;">Salda tutto (${formatCurrency(residuo)})</button>
          </div>
          <input id="settle-amount" type="number" step="0.01" min="0.01" max="${residuo}" class="input mono" value="${residuo}" required />
        </div>

        <div class="field">
          <label class="field__label" for="settle-note">Nota (opzionale)</label>
          <input id="settle-note" type="text" class="input" placeholder="Es. Bonifico / Compensato con incasso serata" />
        </div>

        <button id="settle-submit" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">Conferma operazione</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>
    `,
    onMount: (body) => {
      const hint = body.querySelector('#settle-mode-hint');
      body.querySelectorAll('#settle-mode-switch .segmented__btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          modalita = btn.dataset.mode;
          body.querySelectorAll('#settle-mode-switch .segmented__btn').forEach((b) => b.classList.toggle('is-active', b === btn));
          hint.textContent =
            modalita === 'cassa'
              ? 'Crea automaticamente una voce in uscita nella Cassa collegata a questo rimborso.'
              : 'Riduce o chiude il debito per compensazione interna senza alterare il saldo di Cassa.';
          vibrate(8);
        });
      });

      body.querySelector('#settle-full-btn').addEventListener('click', () => {
        body.querySelector('#settle-amount').value = residuo;
      });

      body.querySelector('#settle-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const importo = round2(body.querySelector('#settle-amount').value);
        const nota = body.querySelector('#settle-note').value.trim();

        if (!importo || importo <= 0 || importo > residuo + 0.005) {
          showToast(`Inserisci un importo tra 0,01 € e ${formatCurrency(residuo)}`, 'danger');
          return;
        }

        const submitBtn = body.querySelector('#settle-submit');
        try {
          await runButtonProgress(submitBtn, async () => {
            let cashMovementId = null;

            if (modalita === 'cassa') {
              const { data: mov, error: movErr } = await supabase
                .from('cash_movements')
                .insert([
                  {
                    tipo: 'uscita',
                    importo,
                    categoria: r.categoria || 'Altro',
                    causale: `Rimborso ${r.membro}: ${r.causale}${nota ? ` (${nota})` : ''}`,
                    data: todayISO(),
                    event_id: r.event_id || null,
                    creato_da: state.profile.nome,
                  },
                ])
                .select()
                .single();
              if (movErr) throw movErr;
              cashMovementId = mov.id;
            }

            const { error: payErr } = await supabase.from('reimbursement_payments').insert([
              {
                reimbursement_id: r.id,
                importo,
                modalita,
                nota,
                cash_movement_id: cashMovementId,
                creato_da: state.profile.nome,
              },
            ]);
            if (payErr) throw payErr;

            const newPaid = round2(Number(r.importo_saldato) + importo);
            const newStatus = newPaid >= Number(r.importo_totale) - 0.005 ? 'saldato' : 'parziale';

            const { error: updErr } = await supabase
              .from('reimbursements')
              .update({ importo_saldato: Math.min(Number(r.importo_totale), newPaid), stato: newStatus })
              .eq('id', r.id);
            if (updErr) throw updErr;

            await logActivity({
              azione: modalita === 'cassa' ? 'ha rimborsato da cassa' : 'ha compensato',
              dettaglio: formatLogDetail(`${r.membro} · ${r.causale}`, [`Importo: ${formatCurrency(importo)}`, nota ? `Nota: ${nota}` : '']),
              modulo: 'rimborsi',
              utente: state.profile.nome,
              target_id: r.id,
              target_subtab: 'reimbursements',
            });
          });

          closeModal();
          showToast(modalita === 'cassa' ? 'Rimborso registrato e scalato dalla cassa' : 'Compensazione registrata', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore durante il rimborso', 'danger');
        }
      });
    },
  });
}

async function exportCashCsv(btn) {
  await runButtonProgress(btn, async () => {
    const header = ['Data', 'Tipo', 'Categoria', 'Causale', 'Importo_EUR', 'Evento', 'Inserito_Da'];
    const rows = state.cashMovements.map((m) => {
      const ev = m.event_id ? getEventById(m.event_id)?.titolo || '' : '';
      const signed = m.tipo === 'entrata' ? Number(m.importo) : -Number(m.importo);
      return [
        m.data,
        m.tipo,
        m.categoria || 'Altro',
        `"${String(m.causale || '').replaceAll('"', '""')}"`,
        signed.toFixed(2).replace('.', ','),
        `"${ev.replaceAll('"', '""')}"`,
        `"${String(m.creato_da || '').replaceAll('"', '""')}"`,
      ].join(';');
    });

    const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MAGARI_Cassa_${todayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
  showToast('Estratto conto CSV scaricato', 'income');
}

/* ==========================================================================
   MODULE 3 — EVENTI & NOTE
   ========================================================================== */
function renderEvents() {
  autoCloseEndedEvents();
  const container = document.getElementById('view-events');
  const activeEvents = state.events.filter((e) => e.stato !== 'concluso');
  const closedEvents = state.events.filter((e) => e.stato === 'concluso');

  let filtered = state.events.filter((e) => {
    if (state.eventStatusFilter === 'active') return e.stato !== 'concluso';
    return e.stato === state.eventStatusFilter;
  });

  if (state.eventStatusFilter === 'concluso') {
    filtered = [...filtered].sort((a, b) => b.data.localeCompare(a.data));
  }

  container.innerHTML = `
    <div class="page-header">
      <div>
        <p class="eyebrow">CALENDARIO SERATE · DOSSIER</p>
        <h1 class="h1">Eventi &amp; Note</h1>
      </div>
    </div>

    <div class="chip-bar" style="margin-bottom:18px;">
      <button class="chip ${state.eventStatusFilter === 'active' ? 'is-active' : ''}" data-ev-filter="active" type="button">In programma (${activeEvents.length})</button>
      ${Object.entries(EVENT_STATUSES)
        .map(([key, cfg]) => {
          const count = key === 'concluso' ? ` (${closedEvents.length})` : '';
          return `<button class="chip ${state.eventStatusFilter === key ? 'is-active' : ''}" data-ev-filter="${key}" type="button">${cfg.label}${count}</button>`;
        })
        .join('')}
    </div>

    <div class="cards-grid">
      ${
        filtered.length
          ? filtered
              .map((ev) => {
                const st = EVENT_STATUSES[ev.stato] || EVENT_STATUSES.in_organizzazione;
                const links = Array.isArray(ev.link_utili) ? ev.link_utili : [];

                return `
                  <article class="card card--interactive" data-open-event="${ev.id}" style="cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
                    <div>
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
                        <span class="mono" style="font-size:0.8rem;color:var(--neon);font-weight:600;">${formatDate(ev.data, { includeYear: true })}${ev.orario ? ` · ${escapeHtml(ev.orario)}` : ''}</span>
                        <span class="badge ${st.badge}">${st.label}</span>
                      </div>
                      <h3 class="h2" style="margin-bottom:6px;">${escapeHtml(ev.titolo)}</h3>
                      <p class="text-muted">${escapeHtml(ev.location || 'Location da definire')}</p>
                      ${
                        ev.note
                          ? `<p class="text-muted" style="margin-top:10px;font-size:0.82rem;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(ev.note)}</p>`
                          : ''
                      }
                    </div>

                    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--border-subtle);font-size:0.78rem;">
                      <div class="event-links-bar">
                        ${
                          links.length
                            ? links
                                .map(
                                  (l) => `
                                  <a class="event-link-pill" href="${escapeHtml(sanitizeUrl(l.url))}" target="_blank" rel="noopener noreferrer">
                                    ${escapeHtml(l.label || 'Link')} ↗
                                  </a>
                                `
                                )
                                .join('')
                            : `<span class="text-muted" style="font-size:0.75rem;">Nessun link</span>`
                        }
                      </div>
                      <span style="color:var(--neon);font-weight:600;margin-left:auto;">Apri dossier →</span>
                    </div>
                  </article>
                `;
              })
              .join('')
          : `
            <div class="empty-state" style="grid-column:1/-1;">
              <div class="empty-state__square"></div>
             <p class="text-muted">
              ${
                state.eventStatusFilter === 'active' && closedEvents.length
                  ? `Nessuna serata in programma. Premi <strong>+</strong> per crearne una o apri <strong>Concluso (${closedEvents.length})</strong>.`
                  : 'Nessun evento in questa vista. Premi <strong>+</strong> in alto per aggiungerne uno.'
              }
            </p>
            </div>
          `
      }
    </div>
  `;

  container.querySelectorAll('[data-ev-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.eventStatusFilter = btn.dataset.evFilter;
      renderEvents();
    });
  });

  container.querySelectorAll('[data-open-event]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      openEventDossierModal(card.dataset.openEvent);
    });
  });
}

function openEventFormModal(editId = null) {
  const existing = editId ? state.events.find((e) => e.id === editId) : null;

  openModal({
    eyebrow: existing ? 'MODIFICA SERATA' : 'NUOVO EVENTO',
    title: existing ? existing.titolo : 'Aggiungi al Calendario',
    html: `
      <form id="event-form" class="form-stack">
        <div class="field">
          <label class="field__label" for="ev-titolo">Nome serata / Format</label>
          <input id="ev-titolo" type="text" class="input" placeholder="Es. MAGARI. 00:00 — NO PHONE" value="${escapeHtml(existing?.titolo || '')}" required />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="ev-data">Data</label>
            <input id="ev-data" type="date" class="input mono" value="${existing?.data || todayISO()}" required />
          </div>
          <div class="field">
            <label class="field__label" for="ev-orario">Orario</label>
            <input id="ev-orario" type="text" class="input mono" placeholder="Es. 23:00 - 04:00" value="${escapeHtml(existing?.orario || '')}" />
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="ev-location">Location</label>
            <input id="ev-location" type="text" class="input" placeholder="Es. Via del Sale / Zenith" value="${escapeHtml(existing?.location || '')}" />
          </div>
          <div class="field">
            <label class="field__label" for="ev-stato">Stato</label>
            <select id="ev-stato" class="select">
              ${Object.entries(EVENT_STATUSES)
                .map(([k, cfg]) => `<option value="${k}" ${(existing?.stato || 'in_organizzazione') === k ? 'selected' : ''}>${cfg.label}</option>`)
                .join('')}
            </select>
          </div>
        </div>

        ${
          !existing
            ? `
            <div class="field">
              <label class="field__label">Link utile (opzionale — es. Xceed, Drive, Liste)</label>
              <div class="form-grid-2">
                <input id="ev-link-label" type="text" class="input" placeholder="Nome (es. Xceed)" />
                <input id="ev-link-url" type="text" class="input" placeholder="https://..." />
              </div>
            </div>
          `
            : ''
        }

        <div class="field">
          <label class="field__label" for="ev-note">Note operative iniziali</label>
          <textarea id="ev-note" class="textarea" placeholder="Line-up, accordi locale, logistica...">${escapeHtml(existing?.note || '')}</textarea>
        </div>

        <button id="ev-submit" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">${existing ? 'Salva modifiche' : 'Crea serata'}</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>
    `,
    onMount: (body) => {
      body.querySelector('#event-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          titolo: body.querySelector('#ev-titolo').value.trim(),
          data: body.querySelector('#ev-data').value,
          orario: body.querySelector('#ev-orario').value.trim(),
          location: body.querySelector('#ev-location').value.trim(),
          stato: body.querySelector('#ev-stato').value,
          note: body.querySelector('#ev-note').value,
        };
        if (!payload.titolo || !payload.data) return;

        let initialLinks = [];
        if (!existing) {
          const rawUrl = body.querySelector('#ev-link-url')?.value || '';
          const rawLabel = body.querySelector('#ev-link-label')?.value || '';
          const cleanUrl = sanitizeUrl(rawUrl);
          if (cleanUrl) {
            initialLinks = [{ label: inferLinkLabel(cleanUrl, rawLabel), url: cleanUrl }];
          }
        }

        const submitBtn = body.querySelector('#ev-submit');
        try {
          await runButtonProgress(submitBtn, async () => {
            if (existing) {
              const { error } = await supabase.from('events').update(payload).eq('id', existing.id);
              if (error) throw error;
              await logActivity({
                azione: 'ha aggiornato serata',
                dettaglio: payload.titolo,
                modulo: 'eventi',
                utente: state.profile.nome,
                target_id: existing.id,
              });
            } else {
              const { data: created, error } = await supabase
                .from('events')
                .insert([{ ...payload, link_utili: initialLinks, creato_da: state.profile.nome }])
                .select()
                .single();
              if (error) throw error;
              const extras = [];
              if (payload.location) extras.push(`Location: ${payload.location}`);
              if (initialLinks.length) extras.push(`Link: ${initialLinks[0].label}`);
              await logActivity({
                azione: 'ha creato serata',
                dettaglio: formatLogDetail(`${payload.titolo} (${formatDate(payload.data)})`, extras),
                modulo: 'eventi',
                utente: state.profile.nome,
                target_id: created?.id,
              });
            }
          });
          closeModal();
          showToast(existing ? 'Serata aggiornata' : 'Evento aggiunto al calendario', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore salvataggio evento', 'danger');
        }
      });
    },
  });
}

function openEventDossierModal(eventId) {
  const ev = state.events.find((e) => e.id === eventId);
  if (!ev) return;

  const links = Array.isArray(ev.link_utili) ? [...ev.link_utili] : [];

  openModal({
    eyebrow: `DOSSIER SERATA · ${formatDate(ev.data, { includeYear: true }).toUpperCase()}`,
    title: ev.titolo,
    wide: true,
    html: `
      <div class="form-stack">
        <div class="form-grid-2">
          <div class="field">
            <label class="field__label">Location</label>
            <input id="dossier-location" type="text" class="input" value="${escapeHtml(ev.location || '')}" placeholder="Location" />
          </div>
          <div class="field">
            <label class="field__label">Orario &amp; Stato</label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="dossier-orario" type="text" class="input mono" value="${escapeHtml(ev.orario || '')}" placeholder="23:00" />
              <select id="dossier-stato" class="select">
                ${Object.entries(EVENT_STATUSES)
                  .map(([k, cfg]) => `<option value="${k}" ${ev.stato === k ? 'selected' : ''}>${cfg.label}</option>`)
                  .join('')}
              </select>
            </div>
          </div>
        </div>

        <div class="card" style="padding:14px;">
          <p class="eyebrow" style="margin-bottom:10px;">LINK UTILI (XCEED, DRIVE, GRAFICHE)</p>
          <div id="dossier-links-list" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
            ${
              links.length
                ? links
                    .map(
                      (l, idx) => `
                    <span class="badge badge--neon" style="padding:5px 10px;">
                      <a href="${escapeHtml(sanitizeUrl(l.url))}" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:none;">${escapeHtml(l.label)} ↗</a>
                      <button type="button" data-remove-link="${idx}" style="background:none;border:none;color:inherit;cursor:pointer;margin-left:4px;font-weight:700;">×</button>
                    </span>
                  `
                    )
                    .join('')
                : `<span class="text-muted" style="font-size:0.8rem;">Nessun link ancora salvato.</span>`
            }
          </div>
          <div style="display:grid;grid-template-columns:1fr 1.5fr auto;gap:8px;">
            <input id="new-link-label" type="text" class="input" placeholder="Etichetta (es. Xceed)" style="padding:8px 10px;font-size:0.84rem;" />
            <input id="new-link-url" type="text" class="input" placeholder="https://..." style="padding:8px 10px;font-size:0.84rem;" />
            <button id="add-link-btn" type="button" class="btn btn--secondary btn--sm" style="height:auto;">+ Link</button>
          </div>
        </div>

        <div class="field">
          <label class="field__label" for="dossier-note">Note Operative (pre-serata, logistica, line-up)</label>
          <textarea id="dossier-note" class="textarea" style="min-height:110px;" placeholder="Segna tutto quello che serve per preparare la serata...">${escapeHtml(ev.note || '')}</textarea>
        </div>

        <div class="field">
          <label class="field__label" for="dossier-debrief">Debrief Post-Serata (cosa ha funzionato / cosa migliorare)</label>
          <textarea id="dossier-debrief" class="textarea" style="min-height:95px;" placeholder="Feedback affluenza, audio, gestione ingresso, miglioramenti per la prossima...">${escapeHtml(ev.debrief || '')}</textarea>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-top:6px;">
          <button class="hold-btn" data-hold-action="delete-event" data-hold-id="${ev.id}" type="button">
            <span class="hold-btn__fill"></span>
            <span class="hold-btn__text">Elimina serata</span>
          </button>

          <button id="dossier-save-btn" type="button" class="btn btn--primary btn-progress">
            <span class="btn-progress__label">Salva Dossier</span>
            <span class="btn-progress__spinner"></span>
            <span class="btn-progress__check">✓</span>
          </button>
        </div>
      </div>
    `,
    onMount: (body) => {
      const saveLinksToDb = async (updatedLinks, logInfo = null) => {
        const { error } = await supabase.from('events').update({ link_utili: updatedLinks }).eq('id', ev.id);
        if (error) throw error;
        if (logInfo) {
          await logActivity({
            azione: logInfo.azione,
            dettaglio: formatLogDetail(ev.titolo, [logInfo.diff]),
            modulo: 'eventi',
            utente: state.profile.nome,
            target_id: ev.id,
          });
        }
        await loadAllData({ silent: true });
        openEventDossierModal(ev.id);
      };

      body.querySelector('#add-link-btn').addEventListener('click', async () => {
        const url = sanitizeUrl(body.querySelector('#new-link-url').value);
        if (!url) {
          showToast('Inserisci un URL valido', 'danger');
          return;
        }
        const label = inferLinkLabel(url, body.querySelector('#new-link-label').value);
        try {
          await saveLinksToDb([...links, { label, url }], {
            azione: 'ha aggiunto un link',
            diff: `Link aggiunto: ${label}`,
          });
          showToast('Link aggiunto al dossier', 'income');
        } catch (err) {
          showToast(err.message || 'Errore salvataggio link', 'danger');
        }
      });

      body.querySelectorAll('[data-remove-link]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const idx = Number(btn.dataset.removeLink);
          const removed = links[idx];
          const next = links.filter((_, i) => i !== idx);
          try {
            await saveLinksToDb(next, {
              azione: 'ha rimosso un link',
              diff: `Link rimosso: ${removed?.label || 'Link'}`,
            });
            showToast('Link rimosso', 'neon');
          } catch (err) {
            showToast(err.message || 'Errore rimozione link', 'danger');
          }
        });
      });

      body.querySelector('#dossier-save-btn').addEventListener('click', async (e) => {
        const payload = {
          location: body.querySelector('#dossier-location').value.trim(),
          orario: body.querySelector('#dossier-orario').value.trim(),
          stato: body.querySelector('#dossier-stato').value,
          note: body.querySelector('#dossier-note').value,
          debrief: body.querySelector('#dossier-debrief').value,
        };

        const changes = [];
        if ((ev.location || '') !== payload.location) {
          changes.push(`Location: ${payload.location || 'rimossa'}`);
        }
        if ((ev.orario || '') !== payload.orario) {
          changes.push(`Orario: ${payload.orario || 'rimosso'}`);
        }
        if (ev.stato !== payload.stato) {
          const oldLbl = EVENT_STATUSES[ev.stato]?.label || ev.stato;
          const newLbl = EVENT_STATUSES[payload.stato]?.label || payload.stato;
          changes.push(`Stato: ${oldLbl} → ${newLbl}`);
        }
        if ((ev.note || '') !== payload.note) {
          changes.push(`Note: "${snippet(payload.note)}"`);
        }
        if ((ev.debrief || '') !== payload.debrief) {
          changes.push(`Debrief: "${snippet(payload.debrief)}"`);
        }

        try {
          await runButtonProgress(e.currentTarget, async () => {
            const { error } = await supabase.from('events').update(payload).eq('id', ev.id);
            if (error) throw error;
            if (changes.length) {
              await logActivity({
                azione: 'ha modificato il dossier',
                dettaglio: formatLogDetail(ev.titolo, changes),
                modulo: 'eventi',
                utente: state.profile.nome,
                target_id: ev.id,
              });
            }
          });
          showToast(changes.length ? 'Dossier salvato' : 'Nessuna modifica da salvare', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore salvataggio dossier', 'danger');
        }
      });
    },
  });
}

/* ==========================================================================
   MODULE 4 — TO-DO & LISTA ACQUISTI
   ========================================================================== */
function renderTasks() {
  const container = document.getElementById('view-tasks');
  const todos = state.tasks.filter((t) => t.categoria === 'todo');
  const buys = state.tasks.filter((t) => t.categoria === 'acquisto');
  const pendingBuyBudget = round2(buys.filter((b) => !b.completato).reduce((acc, b) => acc + (Number(b.budget_stimato) || 0), 0));

  let visible = state.tasksSubTab === 'todo' ? todos : buys;
  if (state.tasksSubTab === 'todo') {
    const myName = (state.profile?.nome || '').toLowerCase();
    visible = visible.filter((t) => {
      if (state.todoFilter === 'open') return !t.completato;
      if (state.todoFilter === 'done') return t.completato;
      if (state.todoFilter === 'mine') return (t.assegnato_a || '').toLowerCase() === myName;
      return true;
    });
  }

  container.innerHTML = `
    <div class="page-header">
      <div>
        <p class="eyebrow">OPERATIONS · CHECKLIST</p>
        <h1 class="h1">To-Do &amp; Acquisti</h1>
      </div>
    </div>

    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;">
      <div class="segmented" id="tasks-subtab-switch">
        <button class="segmented__btn ${state.tasksSubTab === 'todo' ? 'is-active' : ''}" data-subtab="todo" type="button">To-Do (${todos.filter((t) => !t.completato).length})</button>
        <button class="segmented__btn ${state.tasksSubTab === 'acquisto' ? 'is-active' : ''}" data-subtab="acquisto" type="button">Da Comprare (${buys.filter((t) => !t.completato).length})</button>
      </div>

      ${
        state.tasksSubTab === 'acquisto'
          ? `<div class="badge badge--neon" style="padding:7px 12px;font-size:0.78rem;">Budget stimato da comprare: <span class="mono sensitive-amount" style="margin-left:5px;">${formatCurrency(pendingBuyBudget)}</span></div>`
          : `
            <div class="chip-bar">
              ${[
                ['open', 'Da fare'],
                ['mine', 'I miei'],
                ['all', 'Tutti'],
                ['done', 'Completati'],
              ]
                .map(([k, lbl]) => `<button class="chip ${state.todoFilter === k ? 'is-active' : ''}" data-todo-filter="${k}" type="button">${lbl}</button>`)
                .join('')}
            </div>
          `
      }
    </div>

    <div>
      ${
        visible.length
          ? visible
              .map((t) => {
                const ev = t.event_id ? getEventById(t.event_id) : null;
                const isOverdue = !t.completato && t.scadenza && t.scadenza < todayISO();
                return `
                  <div class="swipe-row" data-swipe-id="${t.id}" data-swipe-right-action="toggle-task">
                    <div class="swipe-row__actions">
                      <div class="swipe-row__left">${t.completato ? 'Riapri →' : t.categoria === 'acquisto' ? 'Preso →' : 'Completa →'}</div>
                      <div class="swipe-row__right">
                        <button class="btn btn--secondary btn--sm" data-edit-task="${t.id}" type="button">Modifica</button>
                        <button class="hold-btn" data-hold-action="delete-task" data-hold-id="${t.id}" type="button">
                          <span class="hold-btn__fill"></span>
                          <span class="hold-btn__text">Elimina</span>
                        </button>
                      </div>
                    </div>

                    <div class="swipe-row__content">
                      <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
                        <button class="check-box ${t.completato ? 'is-checked' : ''}" data-toggle-task="${t.id}" type="button" aria-label="Spunta">${t.completato ? '✓' : ''}</button>
                        <div style="min-width:0;">
                          <div style="font-weight:600;font-size:0.93rem;${t.completato ? 'text-decoration:line-through;color:var(--text-muted);' : ''}">
                            ${escapeHtml(t.testo)}
                          </div>
                          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px;">
                            ${t.assegnato_a ? `<span class="badge">${escapeHtml(t.assegnato_a)}</span>` : ''}
                            ${t.scadenza ? `<span class="badge ${isOverdue ? 'badge--danger' : ''}">Scad. ${formatDate(t.scadenza)}</span>` : ''}
                            ${t.budget_stimato ? `<span class="badge badge--warning mono sensitive-amount">~${formatCurrency(t.budget_stimato)}</span>` : ''}
                            ${ev ? `<span class="badge badge--neon">${escapeHtml(ev.titolo)}</span>` : ''}
                            <span class="text-muted" style="font-size:0.72rem;">da ${escapeHtml(t.creato_da)}</span>
                          </div>
                        </div>
                      </div>

                      <div class="row-desktop-actions desktop-only">
                        <button class="btn btn--ghost btn--sm" data-edit-task="${t.id}" type="button">Modifica</button>
                        <button class="hold-btn" data-hold-action="delete-task" data-hold-id="${t.id}" type="button">
                          <span class="hold-btn__fill"></span>
                          <span class="hold-btn__text">Elimina</span>
                        </button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')
          : `
            <div class="empty-state">
              <div class="empty-state__square"></div>
             <p class="text-muted">${state.tasksSubTab === 'todo' ? 'Nessun To-Do in questa vista. Premi <strong>+</strong> per aggiungerne uno.' : 'Lista acquisti vuota. Premi <strong>+</strong> per aggiungere materiale.'}</p>
            </div>
          `
      }
    </div>
  `;

  container.querySelectorAll('#tasks-subtab-switch .segmented__btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tasksSubTab = btn.dataset.subtab;
      vibrate(8);
      renderTasks();
    });
  });

  container.querySelectorAll('[data-todo-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.todoFilter = btn.dataset.todoFilter;
      renderTasks();
    });
  });

  container.querySelectorAll('[data-toggle-task]').forEach((btn) => {
    btn.addEventListener('click', () => toggleTaskCompletion(btn.dataset.toggleTask));
  });

  container.querySelectorAll('[data-edit-task]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((x) => x.id === btn.dataset.editTask);
      if (task) openTaskModal(task.categoria, task.id);
    });
  });
}

function openTaskModal(defaultCategory = 'todo', editId = null, prefillEventId = '') {
  const existing = editId ? state.tasks.find((t) => t.id === editId) : null;
  let categoria = existing?.categoria || defaultCategory;
  const knownNames = state.profiles.map((p) => p.nome);

  openModal({
    eyebrow: existing ? 'MODIFICA VOCE' : categoria === 'acquisto' ? 'LISTA ACQUISTI' : 'NUOVO TO-DO',
    title: existing ? 'Modifica voce' : categoria === 'acquisto' ? 'Cosa bisogna comprare?' : 'Aggiungi cosa da fare',
    html: `
      <form id="task-form" class="form-stack">
        <div class="segmented segmented--full" id="task-cat-switch">
          <button type="button" class="segmented__btn ${categoria === 'todo' ? 'is-active' : ''}" data-cat="todo">To-Do</button>
          <button type="button" class="segmented__btn ${categoria === 'acquisto' ? 'is-active' : ''}" data-cat="acquisto">Da Comprare</button>
        </div>

        <div class="field">
          <label class="field__label" for="task-testo">Descrizione</label>
          <input id="task-testo" type="text" class="input" placeholder="Es. Confermare fonico / Comprare fascette e nastro" value="${escapeHtml(existing?.testo || '')}" required />
        </div>

        <div class="form-grid-2">
          <div class="field" id="task-assignee-wrap">
            <label class="field__label" for="task-assegnato">Assegnato a (opzionale)</label>
            <input id="task-assegnato" list="task-names-list" type="text" class="input" placeholder="Chi se ne occupa" value="${escapeHtml(existing?.assegnato_a || '')}" />
            <datalist id="task-names-list">${knownNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
          </div>
          <div class="field" id="task-deadline-wrap">
            <label class="field__label" for="task-scadenza">Scadenza (opzionale)</label>
            <input id="task-scadenza" type="date" class="input mono" value="${existing?.scadenza || ''}" />
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field" id="task-budget-wrap" style="${categoria === 'acquisto' ? '' : 'display:none;'}">
            <label class="field__label" for="task-budget">Budget stimato (€)</label>
            <input id="task-budget" type="number" step="0.01" min="0" class="input mono" placeholder="Es. 45.00" value="${existing?.budget_stimato ?? ''}" />
          </div>
          <div class="field">
            <label class="field__label" for="task-event">Evento collegato</label>
            <select id="task-event" class="select">${eventOptionsHtml(existing?.event_id || prefillEventId)}</select>
          </div>
        </div>

        <button id="task-submit" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">${existing ? 'Salva modifiche' : 'Aggiungi'}</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>
    `,
    onMount: (body) => {
      const budgetWrap = body.querySelector('#task-budget-wrap');
      body.querySelectorAll('#task-cat-switch .segmented__btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          categoria = btn.dataset.cat;
          body.querySelectorAll('#task-cat-switch .segmented__btn').forEach((b) => b.classList.toggle('is-active', b === btn));
          budgetWrap.style.display = categoria === 'acquisto' ? '' : 'none';
          vibrate(8);
        });
      });

      body.querySelector('#task-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const testo = body.querySelector('#task-testo').value.trim();
        const assegnato_a = body.querySelector('#task-assegnato').value.trim();
        const scadenza = body.querySelector('#task-scadenza').value || null;
        const rawBudget = body.querySelector('#task-budget').value;
        const budget_stimato = categoria === 'acquisto' && rawBudget !== '' ? round2(rawBudget) : null;
        const event_id = body.querySelector('#task-event').value || null;
        if (!testo) return;

        const submitBtn = body.querySelector('#task-submit');
        try {
          await runButtonProgress(submitBtn, async () => {
            if (existing) {
              const changes = [];
              if (existing.categoria !== categoria) changes.push(`Lista: ${categoria === 'acquisto' ? 'Da Comprare' : 'To-Do'}`);
              if (existing.testo !== testo) changes.push(`Testo: "${snippet(testo)}"`);
              if ((existing.assegnato_a || '') !== assegnato_a) changes.push(`Assegnato: ${assegnato_a || 'nessuno'}`);
              if ((existing.scadenza || null) !== scadenza) changes.push(`Scadenza: ${scadenza ? formatDate(scadenza) : 'rimossa'}`);
              if ((existing.budget_stimato ?? null) !== budget_stimato) {
                changes.push(`Budget: ${budget_stimato !== null ? formatCurrency(budget_stimato) : 'rimosso'}`);
              }

              const { error } = await supabase
                .from('tasks')
                .update({ categoria, testo, assegnato_a, scadenza, budget_stimato, event_id })
                .eq('id', existing.id);
              if (error) throw error;

              if (changes.length) {
                await logActivity({
                  azione: categoria === 'acquisto' ? 'ha modificato acquisto' : 'ha modificato task',
                  dettaglio: formatLogDetail(testo, changes),
                  modulo: 'operatività',
                  utente: state.profile.nome,
                  target_id: existing.id,
                  target_subtab: categoria,
                });
              }
            } else {
              const { data: created, error } = await supabase
                .from('tasks')
                .insert([{ categoria, testo, assegnato_a, scadenza, budget_stimato, event_id, creato_da: state.profile.nome }])
                .select()
                .single();
              if (error) throw error;
              const extras = [];
              if (assegnato_a) extras.push(`Per: ${assegnato_a}`);
              if (budget_stimato !== null) extras.push(`Budget: ~${formatCurrency(budget_stimato)}`);
              await logActivity({
                azione: categoria === 'acquisto' ? 'ha aggiunto da comprare' : 'ha aggiunto task',
                dettaglio: formatLogDetail(testo, extras),
                modulo: 'operatività',
                utente: state.profile.nome,
                target_id: created?.id,
                target_subtab: categoria,
              });
            }
          });
          closeModal();
          showToast(existing ? 'Voce aggiornata' : 'Aggiunto alla lista', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore salvataggio', 'danger');
        }
      });
    },
  });
}

async function toggleTaskCompletion(taskId, { reopenEventId = null } = {}) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;

  if (task.categoria === 'acquisto' && !task.completato) {
    openPurchasePurchasedModal(task, reopenEventId);
    return;
  }

  const nextState = !task.completato;
  vibrate(12);
  try {
    const { error } = await supabase.from('tasks').update({ completato: nextState }).eq('id', task.id);
    if (error) throw error;
    if (nextState) {
      await logActivity({
        azione: 'ha completato',
        dettaglio: task.testo,
        modulo: 'operatività',
        utente: state.profile.nome,
        target_id: task.id,
        target_subtab: task.categoria,
      });
    }
    await loadAllData({ silent: true });
    if (reopenEventId) openEventDossierModal(reopenEventId);
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento spunta', 'danger');
  }
}

function openPurchasePurchasedModal(task, reopenEventId = null) {
  openModal({
    eyebrow: 'ACQUISTO COMPLETATO',
    title: 'Segna subito questa spesa?',
    html: `
      <div class="form-stack">
        <p class="text-muted">Hai spuntato <strong style="color:var(--text-primary);">${escapeHtml(task.testo)}</strong> come preso. Vuoi registrare subito l'importo in Cassa o come Anticipo a tuo nome?</p>

        <div class="form-grid-2">
          <div class="field">
            <label class="field__label" for="buy-final-amount">Importo speso (€)</label>
            <input id="buy-final-amount" type="number" step="0.01" min="0.01" class="input mono" placeholder="0.00" value="${task.budget_stimato ?? ''}" />
          </div>
          <div class="field">
            <label class="field__label" for="buy-final-cat">Tag Categoria</label>
            <select id="buy-final-cat" class="select">
              ${CASH_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${c === 'Materiale' ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
        </div>

        <button id="buy-via-cash" type="button" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">Pagato dalla Cassa</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>

        <button id="buy-via-reimb" type="button" class="btn btn--secondary btn--full btn-progress">
          <span class="btn-progress__label">Anticipato da me (${escapeHtml(state.profile?.nome || 'Me')})</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>

        <button id="buy-only-check" type="button" class="btn btn--ghost btn--full">
          Solo spunta (nessun movimento)
        </button>
      </div>
    `,
    onMount: (body) => {
      const completeTaskOnly = async () => {
        const { error } = await supabase.from('tasks').update({ completato: true }).eq('id', task.id);
        if (error) throw error;
      };

      body.querySelector('#buy-via-cash').addEventListener('click', async (e) => {
        const amount = round2(body.querySelector('#buy-final-amount').value);
        const categoria = body.querySelector('#buy-final-cat').value;
        if (!amount || amount <= 0) {
          showToast('Inserisci l\'importo speso per registrarlo in cassa', 'danger');
          return;
        }
        try {
          await runButtonProgress(e.currentTarget, async () => {
            await completeTaskOnly();
            const { data: created, error } = await supabase
              .from('cash_movements')
              .insert([
                {
                  tipo: 'uscita',
                  importo: amount,
                  categoria,
                  causale: task.testo,
                  data: todayISO(),
                  event_id: task.event_id || null,
                  creato_da: state.profile.nome,
                },
              ])
              .select()
              .single();
            if (error) throw error;
            await logActivity({
              azione: 'ha comprato (da cassa)',
              dettaglio: `${task.testo} · -${formatCurrency(amount)}`,
              modulo: 'cassa',
              utente: state.profile.nome,
              target_id: created?.id,
              target_subtab: 'movements',
            });
          });
          closeModal();
          showToast('Spuntato e scalato dalla cassa', 'income');
          await loadAllData({ silent: true });
          if (reopenEventId) openEventDossierModal(reopenEventId);
        } catch (err) {
          showToast(err.message || 'Errore registrazione spesa', 'danger');
        }
      });

      body.querySelector('#buy-via-reimb').addEventListener('click', async (e) => {
        const amount = round2(body.querySelector('#buy-final-amount').value);
        const categoria = body.querySelector('#buy-final-cat').value;
        if (!amount || amount <= 0) {
          showToast('Inserisci l\'importo anticipato', 'danger');
          return;
        }
        try {
          await runButtonProgress(e.currentTarget, async () => {
            await completeTaskOnly();
            const { data: created, error } = await supabase
              .from('reimbursements')
              .insert([
                {
                  membro: state.profile.nome,
                  importo_totale: amount,
                  categoria,
                  causale: task.testo,
                  data: todayISO(),
                  event_id: task.event_id || null,
                  creato_da: state.profile.nome,
                },
              ])
              .select()
              .single();
            if (error) throw error;
            await logActivity({
              azione: 'ha comprato (anticipo)',
              dettaglio: `${task.testo} · ${formatCurrency(amount)}`,
              modulo: 'rimborsi',
              utente: state.profile.nome,
              target_id: created?.id,
              target_subtab: 'reimbursements',
            });
          });
          closeModal();
          showToast('Spuntato e aggiunto ai tuoi rimborsi', 'income');
          await loadAllData({ silent: true });
          if (reopenEventId) openEventDossierModal(reopenEventId);
        } catch (err) {
          showToast(err.message || 'Errore registrazione anticipo', 'danger');
        }
      });

      body.querySelector('#buy-only-check').addEventListener('click', async () => {
        try {
          await completeTaskOnly();
          await logActivity({
            azione: 'ha spuntato acquisto',
            dettaglio: task.testo,
            modulo: 'operatività',
            utente: state.profile.nome,
            target_id: task.id,
            target_subtab: 'acquisto',
          });
          closeModal();
          showToast('Acquisto segnato come preso', 'neon');
          await loadAllData({ silent: true });
          if (reopenEventId) openEventDossierModal(reopenEventId);
        } catch (err) {
          showToast(err.message || 'Errore', 'danger');
        }
      });
    },
  });
}

/* ==========================================================================
   MODULE 5 — BACHECA IDEE
   ========================================================================== */
function renderIdeas() {
  const container = document.getElementById('view-ideas');
  const myName = state.profile?.nome || '';
  const filtered = state.ideas.filter((i) => state.ideaTagFilter === 'all' || i.tag === state.ideaTagFilter);

  container.innerHTML = `
    <div class="page-header">
      <div>
        <p class="eyebrow">CREATIVE BOARD · TEAM VOTES</p>
        <h1 class="h1">Bacheca Idee</h1>
      </div>
    </div>

    <div class="chip-bar" style="margin-bottom:18px;">
      <button class="chip ${state.ideaTagFilter === 'all' ? 'is-active' : ''}" data-idea-tag="all" type="button">Tutte (${state.ideas.length})</button>
      ${IDEA_TAGS.map(
        (tag) => `<button class="chip ${state.ideaTagFilter === tag ? 'is-active' : ''}" data-idea-tag="${escapeHtml(tag)}" type="button">${escapeHtml(tag)}</button>`
      ).join('')}
    </div>

    <div class="cards-grid">
      ${
        filtered.length
          ? filtered
              .map((idea) => {
                const votes = Array.isArray(idea.voti) ? idea.voti : [];
                const hasVoted = votes.includes(myName);
                return `
                  <article class="card" data-idea-id="${idea.id}" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
                    <div>
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
                        <span class="badge badge--neon">${escapeHtml(idea.tag || 'Format')}</span>
                        <span class="text-muted" style="font-size:0.74rem;">${escapeHtml(idea.creato_da)} · ${formatDate(idea.created_at)}</span>
                      </div>
                      <h3 class="h3" style="margin-bottom:8px;">${escapeHtml(idea.titolo)}</h3>
                      <p class="text-muted" style="white-space:pre-line;">${escapeHtml(idea.testo || '')}</p>
                    </div>

                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:12px;border-top:1px solid var(--border-subtle);">
                      <button class="vote-btn toggle-squash ${hasVoted ? 'is-voted' : ''}" data-vote-idea="${idea.id}" type="button" title="${votes.length ? `Votata da: ${escapeHtml(votes.join(', '))}` : 'Approva questa idea'}">
                        <span>■</span>
                        <span>${votes.length}</span>
                      </button>

                      <div style="display:flex;gap:6px;">
                        <button class="btn btn--ghost btn--sm" data-edit-idea="${idea.id}" type="button">Modifica</button>
                        <button class="hold-btn" data-hold-action="delete-idea" data-hold-id="${idea.id}" type="button">
                          <span class="hold-btn__fill"></span>
                          <span class="hold-btn__text">Elimina</span>
                        </button>
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('')
          : `
            <div class="empty-state" style="grid-column:1/-1;">
              <div class="empty-state__square"></div>
              <p class="text-muted">Nessuna idea con questo tag. Premi <strong>+</strong> in alto per proporne una.</p>
            </div>
          `
      }
    </div>
  `;

  container.querySelectorAll('[data-idea-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ideaTagFilter = btn.dataset.ideaTag;
      renderIdeas();
    });
  });

  container.querySelectorAll('[data-vote-idea]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      triggerSquash(btn);
      await toggleIdeaVote(btn.dataset.voteIdea);
    });
  });

  container.querySelectorAll('[data-edit-idea]').forEach((btn) => {
    btn.addEventListener('click', () => openIdeaModal(btn.dataset.editIdea));
  });
}

function openIdeaModal(editId = null) {
  const existing = editId ? state.ideas.find((i) => i.id === editId) : null;

  openModal({
    eyebrow: existing ? 'MODIFICA IDEA' : 'BACHECA CREATIVA',
    title: existing ? 'Modifica idea' : 'Butta giù un\'idea',
    html: `
      <form id="idea-form" class="form-stack">
        <div class="field">
          <label class="field__label" for="idea-titolo">Titolo</label>
          <input id="idea-titolo" type="text" class="input" placeholder="Es. Serata Secret Location 00:00" value="${escapeHtml(existing?.titolo || '')}" required />
        </div>

        <div class="field">
          <label class="field__label" for="idea-tag">Tag</label>
          <select id="idea-tag" class="select">
            ${IDEA_TAGS.map((t) => `<option value="${escapeHtml(t)}" ${(existing?.tag || 'Format') === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
          </select>
        </div>

        <div class="field">
          <label class="field__label" for="idea-testo">Dettagli</label>
          <textarea id="idea-testo" class="textarea" placeholder="Spiega il concept, i riferimenti, le potenzialità...">${escapeHtml(existing?.testo || '')}</textarea>
        </div>

        <button id="idea-submit" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">${existing ? 'Aggiorna idea' : 'Pubblica idea'}</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>
    `,
    onMount: (body) => {
      body.querySelector('#idea-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const titolo = body.querySelector('#idea-titolo').value.trim();
        const tag = body.querySelector('#idea-tag').value;
        const testo = body.querySelector('#idea-testo').value.trim();
        if (!titolo) return;

        const submitBtn = body.querySelector('#idea-submit');
        try {
          await runButtonProgress(submitBtn, async () => {
            if (existing) {
              const changes = [];
              if (existing.titolo !== titolo) changes.push(`Titolo: "${existing.titolo}" → "${titolo}"`);
              if ((existing.tag || 'Format') !== tag) changes.push(`Tag: ${existing.tag || 'Format'} → ${tag}`);
              if ((existing.testo || '').trim() !== testo) changes.push(`Dettagli: "${snippet(testo)}"`);

              const { error } = await supabase.from('ideas').update({ titolo, tag, testo }).eq('id', existing.id);
              if (error) throw error;

              if (changes.length) {
                await logActivity({
                  azione: 'ha modificato idea',
                  dettaglio: formatLogDetail(titolo, changes),
                  modulo: 'idee',
                  utente: state.profile.nome,
                  target_id: existing.id,
                });
              }
            } else {
              const { data: created, error } = await supabase
                .from('ideas')
                .insert([{ titolo, tag, testo, voti: [state.profile.nome], creato_da: state.profile.nome }])
                .select()
                .single();
              if (error) throw error;
              await logActivity({
                azione: 'ha proposto un\'idea',
                dettaglio: formatLogDetail(titolo, [testo ? snippet(testo) : '']),
                modulo: 'idee',
                utente: state.profile.nome,
                target_id: created?.id,
              });
            }
          });
          closeModal();
          showToast(existing ? 'Idea aggiornata' : 'Idea pubblicata in bacheca', 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore salvataggio idea', 'danger');
        }
      });
    },
  });
}

async function toggleIdeaVote(ideaId) {
  const idea = state.ideas.find((i) => i.id === ideaId);
  if (!idea || !state.profile) return;

  const current = Array.isArray(idea.voti) ? [...idea.voti] : [];
  const me = state.profile.nome;
  const next = current.includes(me) ? current.filter((n) => n !== me) : [...current, me];

  try {
    const { error } = await supabase.from('ideas').update({ voti: next }).eq('id', ideaId);
    if (error) throw error;
    await loadAllData({ silent: true });
  } catch (err) {
    showToast(err.message || 'Errore voto', 'danger');
  }
}

/* ==========================================================================
   GLOBAL SWIPE-RIGHT & HOLD-TO-CONFIRM HANDLERS
   ========================================================================== */
function handleSwipeRight({ action, id }) {
  if (action === 'toggle-task') {
    toggleTaskCompletion(id);
  } else if (action === 'settle-reimbursement') {
    openSettleModal(id);
  }
}

async function handleHoldConfirmed({ action, id, extra }) {
  try {
    if (action === 'logout') {
      closeModal();
      showBrandLoader('USCITA');
      await supabase?.auth.signOut();
      showAuthScreen();
      hideBrandLoader();
      showToast('Sessione chiusa', 'neon');
      return;
    }
    if (action === 'delete-movement') {
      const target = state.cashMovements.find((m) => m.id === id);
      const { error } = await supabase.from('cash_movements').delete().eq('id', id);
      if (error) throw error;
      if (target) {
        await logActivity({ azione: 'ha eliminato movimento', dettaglio: target.causale, modulo: 'cassa', utente: state.profile.nome });
      }
      showToast('Movimento eliminato', 'danger');
    } else if (action === 'delete-reimbursement') {
      const target = state.reimbursements.find((r) => r.id === id);
      const linkedCashIds = state.reimbursementPayments
        .filter((p) => p.reimbursement_id === id && p.cash_movement_id)
        .map((p) => p.cash_movement_id);

      const { error } = await supabase.from('reimbursements').delete().eq('id', id);
      if (error) throw error;

      if (linkedCashIds.length) {
        await supabase.from('cash_movements').delete().in('id', linkedCashIds);
      }

      if (target) {
        await logActivity({ azione: 'ha eliminato anticipo', dettaglio: `${target.membro} · ${target.causale}`, modulo: 'rimborsi', utente: state.profile.nome });
      }
      showToast('Anticipo eliminato (e cassa riallineata)', 'danger');
    } else if (action === 'delete-payment') {
      const payment = state.reimbursementPayments.find((p) => p.id === id);
      const reimb = state.reimbursements.find((r) => r.id === extra);
      if (!payment || !reimb) return;

      const { error } = await supabase.from('reimbursement_payments').delete().eq('id', id);
      if (error) throw error;

      if (payment.cash_movement_id) {
        await supabase.from('cash_movements').delete().eq('id', payment.cash_movement_id);
      }

      const newPaid = Math.max(0, round2(Number(reimb.importo_saldato) - Number(payment.importo)));
      const newStatus = newPaid <= 0.005 ? 'aperto' : newPaid >= Number(reimb.importo_totale) - 0.005 ? 'saldato' : 'parziale';
      await supabase.from('reimbursements').update({ importo_saldato: newPaid, stato: newStatus }).eq('id', reimb.id);

      await logActivity({
        azione: 'ha annullato rimborso',
        dettaglio: `${reimb.membro} · ${formatCurrency(payment.importo)}`,
        modulo: 'rimborsi',
        utente: state.profile.nome,
        target_id: reimb.id,
        target_subtab: 'reimbursements',
      });
      showToast('Rimborso annullato e saldo riallineato', 'danger');
    } else if (action === 'delete-event') {
      const ev = state.events.find((e) => e.id === id);
      const { error } = await supabase.from('events').delete().eq('id', id);
      if (error) throw error;
      closeModal();
      if (ev) {
        await logActivity({ azione: 'ha eliminato serata', dettaglio: ev.titolo, modulo: 'eventi', utente: state.profile.nome });
      }
      showToast('Serata eliminata', 'danger');
    } else if (action === 'delete-task') {
      const { error } = await supabase.from('tasks').delete().eq('id', id);
      if (error) throw error;
      showToast('Voce eliminata', 'danger');
    } else if (action === 'delete-idea') {
      const { error } = await supabase.from('ideas').delete().eq('id', id);
      if (error) throw error;
      showToast('Idea eliminata', 'danger');
    }

    await loadAllData({ silent: true });
  } catch (err) {
    showToast(err.message || 'Errore durante l\'eliminazione', 'danger');
  }
}

/* ==========================================================================
   IL TUO ACCOUNT — CAMBIO NOME CON AGGIORNAMENTO STORICO AUTOMATICO
   ========================================================================== */
function openProfileModal() {
  if (!state.user || !state.profile) return;
  const oldName = state.profile.nome;

  openModal({
    eyebrow: 'IL TUO ACCOUNT',
    title: 'Nome nel team',
    html: `
      <form id="profile-name-form" class="form-stack">
        <div class="field">
          <label class="field__label">Email account</label>
          <input type="text" class="input mono" value="${escapeHtml(state.user.email || '')}" disabled style="opacity:0.6;cursor:not-allowed;" />
        </div>

        <div class="field">
          <label class="field__label" for="profile-new-name">Nome visibile nel team</label>
          <input id="profile-new-name" type="text" class="input" value="${escapeHtml(oldName)}" maxlength="28" required />
          <p class="text-muted" style="font-size:0.76rem;margin-top:4px;">
            Cambiando nome verranno aggiornati in automatico anche i tuoi movimenti, rimborsi, task e voti passati.
          </p>
        </div>

        <button id="profile-save-btn" type="submit" class="btn btn--primary btn--full btn-progress">
          <span class="btn-progress__label">Salva nuovo nome</span>
          <span class="btn-progress__spinner"></span>
          <span class="btn-progress__check">✓</span>
        </button>
      </form>

      <div class="profile-divider">
        <p class="eyebrow">SESSIONE</p>
        <button class="hold-btn hold-btn--full" data-hold-action="logout" type="button">
          <span class="hold-btn__fill"></span>
          <span class="hold-btn__text">Tieni premuto per uscire</span>
        </button>
      </div>
    `,
    onMount: (body) => {
      const input = body.querySelector('#profile-new-name');
      input?.focus();
      input?.select();

      body.querySelector('#profile-name-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const newName = input.value.trim();
        if (!newName) return;

        if (newName === oldName) {
          closeModal();
          return;
        }

        const nameTaken = state.profiles.some(
          (p) => p.id !== state.user.id && p.nome.trim().toLowerCase() === newName.toLowerCase()
        );
        if (nameTaken) {
          showToast('Questo nome è già usato da un altro membro del team.', 'danger');
          return;
        }

        const submitBtn = body.querySelector('#profile-save-btn');
        try {
          await runButtonProgress(submitBtn, async () => {
            const { error: profErr } = await supabase
              .from('profiles')
              .update({ nome: newName })
              .eq('id', state.user.id);
            if (profErr) throw profErr;

            const updates = await Promise.all([
              supabase.from('events').update({ creato_da: newName }).eq('creato_da', oldName),
              supabase.from('cash_movements').update({ creato_da: newName }).eq('creato_da', oldName),
              supabase.from('reimbursements').update({ membro: newName }).eq('membro', oldName),
              supabase.from('reimbursements').update({ creato_da: newName }).eq('creato_da', oldName),
              supabase.from('reimbursement_payments').update({ creato_da: newName }).eq('creato_da', oldName),
              supabase.from('tasks').update({ creato_da: newName }).eq('creato_da', oldName),
              supabase.from('tasks').update({ assegnato_a: newName }).eq('assegnato_a', oldName),
              supabase.from('ideas').update({ creato_da: newName }).eq('creato_da', oldName),
              supabase.from('activity_log').update({ utente: newName }).eq('utente', oldName),
            ]);

            const firstErr = updates.find((r) => r.error)?.error;
            if (firstErr) throw firstErr;

            const { data: votedIdeas, error: ideasErr } = await supabase
              .from('ideas')
              .select('id, voti')
              .contains('voti', [oldName]);
            if (ideasErr) throw ideasErr;

            if (votedIdeas?.length) {
              await Promise.all(
                votedIdeas.map((idea) => {
                  const nextVotes = [...new Set((idea.voti || []).map((v) => (v === oldName ? newName : v)))];
                  return supabase.from('ideas').update({ voti: nextVotes }).eq('id', idea.id);
                })
              );
            }

            state.profile.nome = newName;
            updateUserNameLabels();

            await logActivity({
              azione: 'ha cambiato nome',
              dettaglio: `${oldName} → ${newName}`,
              modulo: 'profilo',
              utente: newName,
            });
          });

          closeModal();
          showToast(`Nome aggiornato in ${newName}`, 'income');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Errore aggiornamento nome', 'danger');
        }
      });
    },
  });
}

/* ==========================================================================
   TEAM MEMBERS DROPDOWN RENDERER
   ========================================================================== */
function closeTeamDropdown() {
  const wrap = document.getElementById('team-dropdown');
  const menu = document.getElementById('team-dropdown-menu');
  const btn = document.getElementById('team-dropdown-btn');
  if (!wrap || !menu) return;
  menu.classList.add('is-hidden');
  wrap.classList.remove('is-open');
  btn?.setAttribute('aria-expanded', 'false');
}

function renderTeamDropdown() {
  const countEl = document.getElementById('team-dropdown-count');
  const menuEl = document.getElementById('team-dropdown-menu');
  if (!countEl || !menuEl) return;

  const members = [...state.profiles].sort((a, b) => {
    if (a.id === state.user?.id) return -1;
    if (b.id === state.user?.id) return 1;
    return (a.nome || '').localeCompare(b.nome || '', 'it');
  });

  countEl.textContent = String(members.length);

  const labelCount = members.length === 1 ? '1 membro' : `${members.length} membri`;

  menuEl.innerHTML = `
    <div class="team-dropdown__head">
      <span class="eyebrow">TEAM MAGARI.</span>
      <span class="live-badge"><span class="live-badge__dot"></span> ${labelCount}</span>
    </div>
    <div class="team-dropdown__list">
      ${
        members.length
          ? members
              .map((m) => {
                const isMe = m.id === state.user?.id;
                const initial = (m.nome || '?').trim().charAt(0).toUpperCase();
                return `
                  <div class="team-member-row">
                    <div class="team-member-row__left">
                      <span class="team-member-avatar">${escapeHtml(initial)}</span>
                      <span class="team-member-name">${escapeHtml(m.nome)}</span>
                    </div>
                    ${isMe ? '<span class="badge badge--neon">TU</span>' : ''}
                  </div>
                `;
              })
              .join('')
          : `<p class="text-muted" style="padding:8px;font-size:0.8rem;">Nessun membro registrato.</p>`
      }
    </div>
    ${
      members.length < 5
        ? `<div class="team-dropdown__foot">Gli altri compariranno qui in tempo reale appena fanno il primo accesso.</div>`
        : ''
    }
  `;
}