import { verifyAdminRequest } from './admin-auth.js';

const STATS_KEY = 'app_stats_summary_v1';
const SEEN_IDS_KEY = 'app_stats_seen_ids_v1';
const ALLOWED_TYPES = new Set(['app_open', 'app_installed', 'measure_start', 'youtube_click']);

function defaultStats() {
  return {
    app_open: 0,
    app_installed: 0,
    measure_start: 0,
    youtube_click: 0,
    by_mode: {
      classic: 0,
      visual: 0,
      tracking: 0
    }
  };
}

export async function onRequestGet(context) {
  const auth = await verifyAdminRequest(context.request, context.env);
  if (!auth.ok) {
    return Response.json({ error: 'غير مصرح بعرض الإحصاءات.' }, { status: 401 });
  }

  if (!context.env || !context.env.ANNOUNCEMENTS_KV) {
    return Response.json(defaultStats());
  }

  const raw = await context.env.ANNOUNCEMENTS_KV.get(STATS_KEY);
  if (!raw) return Response.json(defaultStats());
  try {
    return Response.json({ ...defaultStats(), ...JSON.parse(raw) });
  } catch (_) {
    return Response.json(defaultStats());
  }
}

export async function onRequestPost(context) {
  if (!context.env || !context.env.ANNOUNCEMENTS_KV) {
    return Response.json({ error: 'ANNOUNCEMENTS_KV غير متاح.' }, { status: 500 });
  }

  const body = await context.request.json().catch(() => ({}));
  const incoming = Array.isArray(body.events) ? body.events : [body];

  let stats = defaultStats();
  const rawStats = await context.env.ANNOUNCEMENTS_KV.get(STATS_KEY);
  if (rawStats) {
    try { stats = { ...stats, ...JSON.parse(rawStats) }; } catch (_) {}
  }

  let seen = [];
  const rawSeen = await context.env.ANNOUNCEMENTS_KV.get(SEEN_IDS_KEY);
  if (rawSeen) {
    try { seen = JSON.parse(rawSeen); } catch (_) { seen = []; }
  }
  const seenSet = new Set(seen);

  for (const ev of incoming) {
    if (!ev || !ALLOWED_TYPES.has(ev.type)) continue;
    const evId = String(ev.id || '');
    if (evId && seenSet.has(evId)) continue;
    if (evId) seenSet.add(evId);

    stats[ev.type] = (Number(stats[ev.type]) || 0) + 1;
    if (ev.type === 'measure_start') {
      const m = ev.meta && ev.meta.system;
      if (m === 'classic' || m === 'visual' || m === 'tracking') {
        stats.by_mode[m] = (Number(stats.by_mode[m]) || 0) + 1;
      }
    }
  }

  const trimmedSeen = Array.from(seenSet).slice(-500);
  await context.env.ANNOUNCEMENTS_KV.put(STATS_KEY, JSON.stringify(stats));
  await context.env.ANNOUNCEMENTS_KV.put(SEEN_IDS_KEY, JSON.stringify(trimmedSeen));

  return Response.json({ ok: true });
}
