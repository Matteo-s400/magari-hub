/* ==========================================================================
   MAGARI. HUB — SUPABASE CLIENT, REALTIME & SHARED UTILITIES
   ========================================================================== */

// CREDENZIALI SUPABASE (Project Settings → API)
export const SUPABASE_URL = 'https://dgywxwfgfoeqbleakfrz.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_ZDsEVUspVhAjUDfExpvfiQ_vSer_bNn';

export const isSupabaseConfigured =
  SUPABASE_URL.startsWith('https://') &&
  !SUPABASE_URL.includes('INCOLLA_QUI') &&
  !SUPABASE_ANON_KEY.includes('INCOLLA_QUI');

export const supabase = isSupabaseConfigured
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;

/* ==========================================================================
   REALTIME SUBSCRIPTION (LIVE SYNC TRA TUTTI I DISPOSITIVI DEL TEAM)
   ========================================================================== */
const REALTIME_TABLES = [
  'profiles',
  'events',
  'cash_movements',
  'reimbursements',
  'reimbursement_payments',
  'tasks',
  'ideas',
  'activity_log',
];

let realtimeChannel = null;
let realtimeDebounceTimer = null;

export function subscribeRealtime(onSyncNeeded) {
  if (!supabase) return null;

  if (realtimeChannel) {
    supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  const channel = supabase.channel('magari-hub-live');

  REALTIME_TABLES.forEach((table) => {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table },
      () => {
        clearTimeout(realtimeDebounceTimer);
        realtimeDebounceTimer = setTimeout(() => {
          onSyncNeeded(table);
        }, 220);
      }
    );
  });

  channel.subscribe();
  realtimeChannel = channel;
  return channel;
}

export function unsubscribeRealtime() {
  if (supabase && realtimeChannel) {
    supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
}

/* ==========================================================================
   ACTIVITY LOG HELPER
   ========================================================================== */
export async function logActivity({ azione, dettaglio = '', modulo = 'generale', utente = 'Team', target_id = null, target_subtab = null }) {
  if (!supabase) return;
  const { error } = await supabase
    .from('activity_log')
    .insert([{ azione, dettaglio, modulo, utente, target_id: target_id ? String(target_id) : null, target_subtab }]);
  if (error) {
    console.warn('Activity log error:', error.message);
  }
}

/* ==========================================================================
   SECURITY & FORMATTING UTILITIES
   ========================================================================== */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatCurrency(amount, { showPlus = false } = {}) {
  const num = Number(amount) || 0;
  const formatted = new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(num));

  if (num < 0) return `-${formatted}`;
  if (showPlus && num > 0) return `+${formatted}`;
  return formatted;
}

export function formatDate(dateStr, { includeYear = false } = {}) {
  if (!dateStr) return '—';
  const d = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;

  const opts = { day: 'numeric', month: 'short' };
  if (includeYear) opts.year = 'numeric';
  return new Intl.DateTimeFormat('it-IT', opts).format(d);
}

export function formatRelativeTime(isoStr) {
  if (!isoStr) return '';
  const diffSec = Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000);
  if (diffSec < 45) return 'ora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min fa`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} h fa`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} g fa`;
  return formatDate(isoStr);
}

export function todayISO() {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  const local = new Date(now.getTime() - offset * 60000);
  return local.toISOString().slice(0, 10);
}