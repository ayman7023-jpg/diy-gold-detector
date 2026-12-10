import { verifyAdminRequest } from './admin-auth.js';

const ANNOUNCEMENT_KEY = 'floating_announcement_v1';

export async function onRequestGet(context) {
  if (!context.env || !context.env.ANNOUNCEMENTS_KV) {
    return Response.json({ enabled: false, id: '', text: '', imageUrl: '', url: '' });
  }
  const raw = await context.env.ANNOUNCEMENTS_KV.get(ANNOUNCEMENT_KEY);
  if (!raw) {
    return Response.json({ enabled: false, id: '', text: '', imageUrl: '', url: '' });
  }
  try {
    return Response.json(JSON.parse(raw));
  } catch (_) {
    return Response.json({ enabled: false, id: '', text: '', imageUrl: '', url: '' });
  }
}

export async function onRequestPost(context) {
  const auth = await verifyAdminRequest(context.request, context.env);
  if (!auth.ok) {
    return Response.json({ error: 'مطلوب رمز الدخول الصحيح لحفظ الإعلان.' }, { status: 401 });
  }

  if (!context.env || !context.env.ANNOUNCEMENTS_KV) {
    return Response.json({ error: 'ANNOUNCEMENTS_KV غير متاح.' }, { status: 500 });
  }

  const body = await context.request.json().catch(() => ({}));
  const payload = {
    enabled: Boolean(body.enabled),
    id: String(body.id || `msg-${Date.now()}`).trim(),
    text: String(body.text || '').trim(),
    imageUrl: String(body.imageUrl || '').trim(),
    url: String(body.url || '').trim(),
    updatedAt: new Date().toISOString()
  };

  await context.env.ANNOUNCEMENTS_KV.put(ANNOUNCEMENT_KEY, JSON.stringify(payload));
  return Response.json({ ok: true, announcement: payload });
}
