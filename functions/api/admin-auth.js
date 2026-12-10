const PASSCODE_KEY = 'admin_passcode_v1';

async function getStoredPasscode(env) {
  if (env && env.ADMIN_ACCESS_KEY && String(env.ADMIN_ACCESS_KEY).trim()) {
    return String(env.ADMIN_ACCESS_KEY).trim();
  }
  if (env && env.ANNOUNCEMENTS_KV) {
    const val = await env.ANNOUNCEMENTS_KV.get(PASSCODE_KEY);
    return val ? String(val).trim() : '';
  }
  return '';
}

function extractToken(request) {
  const headerKey = request.headers.get('X-Admin-Key');
  if (headerKey) return String(headerKey).trim();
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

export async function verifyAdminRequest(request, env) {
  const stored = await getStoredPasscode(env);
  if (!stored) {
    return { ok: true, hasPasscode: false };
  }
  const provided = extractToken(request);
  return {
    ok: provided === stored,
    hasPasscode: true
  };
}

export async function onRequestGet(context) {
  const stored = await getStoredPasscode(context.env);
  if (!stored) {
    return Response.json({ authenticated: true, hasPasscode: false });
  }
  const provided = extractToken(context.request);
  return Response.json({
    authenticated: provided === stored,
    hasPasscode: true
  });
}

export async function onRequestPost(context) {
  const auth = await verifyAdminRequest(context.request, context.env);
  if (!auth.ok) {
    return Response.json({ error: 'غير مصرح بتغيير الرقم السري.' }, { status: 401 });
  }

  const body = await context.request.json().catch(() => ({}));
  const newPass = String(body.passcode || '').trim();

  if (!context.env || !context.env.ANNOUNCEMENTS_KV) {
    return Response.json({ error: 'مساحة التخزين ANNOUNCEMENTS_KV غير مرتبطة.' }, { status: 500 });
  }

  if (!newPass) {
    await context.env.ANNOUNCEMENTS_KV.delete(PASSCODE_KEY);
    return Response.json({ ok: true, hasPasscode: false });
  }

  await context.env.ANNOUNCEMENTS_KV.put(PASSCODE_KEY, newPass);
  return Response.json({ ok: true, hasPasscode: true });
}
