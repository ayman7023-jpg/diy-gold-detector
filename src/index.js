const PROTECTED_PREFIXES = ['functions/', '.github/', '.env', 'src/'];
const PROTECTED_EXACT = new Set([
  'wrangler.toml',
  'www/admin.html',
  'www/admin.js'
]);


const ADMIN_EMAIL = 'ayman7023@gmail.com';
const ADMIN_PASSWORD_HASH_KEY = 'admin_passcode_hash_v1';
const ADMIN_PASSWORD_ENABLED_KEY = 'admin_password_enabled_v1';
const ADMIN_SEEN_STATS_KEY = 'stats_seen_ids_v2';
const PUBLIC_STAT_TYPES = new Set(['app_open', 'app_installed', 'measure_start']);

function getAdminEmail(request, body = {}) {
  return String(request.headers.get('X-Admin-Email') || body.email || '').trim().toLowerCase();
}

function getSuppliedAdminPassword(request) {
  const customKey = request.headers.get('X-Admin-Key') || '';
  const authHeader = request.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return String(customKey || bearer).trim();
}

async function hashAdminPassword(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

async function getAdminPasswordConfig(env) {
  const kv = env && env.ANNOUNCEMENTS_KV;
  if (!kv) return { enabled: false, hasPassword: false, hash: '' };

  let hash = await kv.get(ADMIN_PASSWORD_HASH_KEY);
  if (!hash) {
    // One-time migration for an older passcode stored by the previous admin panel.
    const legacy = await kv.get('admin_passcode') || await kv.get('admin_passcode_v1');
    if (legacy) {
      hash = await hashAdminPassword(legacy);
      await kv.put(ADMIN_PASSWORD_HASH_KEY, hash);
    }
  }

  // Remove obsolete plaintext values after a hash is safely present.
  if (hash && typeof kv.delete === 'function') {
    await Promise.all([
      kv.delete('admin_passcode'),
      kv.delete('admin_passcode_v1')
    ]);
  }

  const enabledValue = await kv.get(ADMIN_PASSWORD_ENABLED_KEY);
  return {
    enabled: enabledValue === 'true',
    hasPassword: Boolean(hash),
    hash: hash || ''
  };
}

async function authenticateAdmin(request, env, body = {}) {
  if (getAdminEmail(request, body) !== ADMIN_EMAIL) {
    return { ok: false, reason: 'owner_email', enabled: false, hasPassword: false };
  }
  const config = await getAdminPasswordConfig(env);
  if (!config.enabled) {
    return { ok: true, enabled: false, hasPassword: config.hasPassword };
  }
  if (!config.hash) {
    return { ok: false, reason: 'password_not_set', enabled: true, hasPassword: false };
  }
  const provided = getSuppliedAdminPassword(request);
  if (!provided) {
    return { ok: false, reason: 'password_required', enabled: true, hasPassword: true };
  }
  const providedHash = await hashAdminPassword(provided);
  return {
    ok: constantTimeEqual(providedHash, config.hash),
    reason: 'password_invalid',
    enabled: true,
    hasPassword: true
  };
}

function safeExternalUrl(value, requireHttps = false) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const allowed = requireHttps
      ? url.protocol === 'https:'
      : url.protocol === 'https:' || url.protocol === 'http:';
    return allowed ? url.href : null;
  } catch (_) {
    return null;
  }
}

function defaultStats() {
  return {
    app_open: 0,
    app_installed: 0,
    measure_start: 0,
    by_mode: { off: 0, camera: 0, '3d': 0 }
  };
}

function isProtectedPath(filePath) {
  const clean = String(filePath || '').replace(/^\/+/, '').trim();
  if (!clean) return true;
  if (PROTECTED_EXACT.has(clean)) return true;
  return PROTECTED_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

function guessTargetFile(prompt, requestedPath, autoFind) {
  const cleanReq = String(requestedPath || '').replace(/^\/+/, '').trim();
  if (cleanReq && autoFind === false) return cleanReq;
  if (cleanReq) return cleanReq;
  const p = String(prompt || '').toLowerCase();
  if (p.includes('css') || p.includes('لون') || p.includes('تصميم') || p.includes('كاميرا')) return 'www/styles.css';
  if (p.includes('تردد') || p.includes('صوت') || p.includes('hann') || p.includes('نغمة')) return 'www/audio-engine.js';
  if (p.includes('html') || p.includes('زر') || p.includes('واجهة') || p.includes('عنوان')) return 'www/index.html';
  return 'www/app.js';
}

function getRepoInfo(env) {
  const repoFull = (env && env.GITHUB_REPO) ? String(env.GITHUB_REPO).trim() : 'ayman7023-jpg/diy-gold-detector';
  const branch = (env && env.GITHUB_BRANCH) ? String(env.GITHUB_BRANCH).trim() : 'main';
  const [owner, repo] = repoFull.split('/');
  return { owner, repo, branch };
}

function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeBase64Utf8(b64) {
  const bin = atob(String(b64 || '').replace(/\n/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function fetchGithubFile(env, filePath) {
  const { owner, repo, branch } = getRepoInfo(env);
  const headers = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'DIY-Gold-Detector-Admin'
  };
  if (env && env.GITHUB_TOKEN) {
    headers['Authorization'] = `Bearer ${String(env.GITHUB_TOKEN).trim()}`;
  }
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(filePath).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`تعذر قراءة ${filePath} من GitHub (${res.status})`);
  }
  const json = await res.json();
  return { sha: json.sha, content: decodeBase64Utf8(json.content || '') };
}

async function commitGithubFile(env, filePath, newContent, expectedSha, message) {
  const { owner, repo, branch } = getRepoInfo(env);
  if (!env || !env.GITHUB_TOKEN) throw new Error('مفتاح GITHUB_TOKEN غير مضبوط.');
  const current = await fetchGithubFile(env, filePath);
  if (expectedSha && current.sha !== expectedSha) {
    throw new Error('تغيرت نسخة الملف في GitHub؛ أعد توليد المسودة.');
  }
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(filePath).replace(/%2F/g, '/')}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${String(env.GITHUB_TOKEN).trim()}`,
      'Content-Type': 'application/json',
      'User-Agent': 'DIY-Gold-Detector-Admin'
    },
    body: JSON.stringify({
      message: message || `Update ${filePath} via Gemini Admin`,
      content: encodeUtf8Base64(newContent),
      sha: current.sha,
      branch
    })
  });
  if (!res.ok) throw new Error(`فشل رفع التعديل إلى GitHub (${res.status})`);
  return await res.json();
}

async function listSupportedGeminiModels(apiKey) {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models : [];
    return models
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => name.includes('gemini') && name.includes('flash'));
  } catch (_) {
    return [];
  }
}

async function callGeminiDraft(env, filePath, originalContent, prompt) {
  if (!env || !env.GEMINI_API_KEY) throw new Error('مفتاح GEMINI_API_KEY غير مضبوط.');
  const apiKey = String(env.GEMINI_API_KEY).trim();
  const preferredModel = (env.GEMINI_MODEL && String(env.GEMINI_MODEL).trim()) || 'gemini-2.5-flash';
  const dynamicModels = await listSupportedGeminiModels(apiKey);

  const candidates = Array.from(new Set([
    preferredModel,
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro',
    ...dynamicModels
  ])).filter(Boolean);

  const systemInstruction = [
    'أنت مساعد برمجي دقيق لمشروع كاشف المعادن.',
    'إذا كان الطلب غامضاً أعد JSON فقط: {"clarificationQuestion":"سؤال مختصر"}',
    'إذا كان الطلب واضحاً أعد JSON فقط: {"proposedContent":"الكود الكامل المحدث"}'
  ].join('\n');

  let lastErrorText = '';
  for (const model of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: `الملف: ${filePath}\nالطلب:\n${prompt}\nالمحتوى الحالي:\n${originalContent}` }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
      })
    });
    if (res.ok) {
      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return JSON.parse(rawText);
    }
    const errBody = await res.text().catch(() => '');
    lastErrorText = `(${res.status}) [${model}] ${errBody.slice(0, 140)}`;
    if (res.status !== 404) {
      throw new Error(`فشل طلب Gemini ${lastErrorText}`);
    }
  }
  throw new Error(`فشل طلب Gemini ${lastErrorText || '(404)'}`);
}


async function handleAnnouncement(request, env) {
  const kv = env && env.ANNOUNCEMENTS_KV;
  if (request.method === 'GET') {
    const raw = kv ? await kv.get('announcement_data') : null;
    return Response.json(raw ? JSON.parse(raw) : {
      enabled: false, id: '', text: '', imageUrl: '', url: ''
    });
  }
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const auth = await authenticateAdmin(request, env);
  if (!auth.ok) return Response.json({ error: 'غير مصرح بإدارة الرسائل.' }, { status: 401 });
  if (!kv) return Response.json({ error: 'ANNOUNCEMENTS_KV غير متاح.' }, { status: 500 });

  const body = await request.json().catch(() => ({}));
  const url = safeExternalUrl(body.url, false);
  const imageUrl = safeExternalUrl(body.imageUrl, true);
  if (url === null || imageUrl === null) {
    return Response.json({ error: 'يجب أن تكون الروابط http/https، والصور https.' }, { status: 400 });
  }

  const payload = {
    enabled: Boolean(body.enabled),
    id: String(body.id || ('msg-' + Date.now())).trim().slice(0, 100),
    text: String(body.text || '').trim().slice(0, 2000),
    imageUrl,
    url,
    updatedAt: new Date().toISOString()
  };
  await kv.put('announcement_data', JSON.stringify(payload));
  return Response.json({ ok: true, data: payload });
}

async function handleStats(request, env) {
  const kv = env && env.ANNOUNCEMENTS_KV;
  if (!kv) {
    return request.method === 'POST'
      ? Response.json({ error: 'ANNOUNCEMENTS_KV غير متاح.' }, { status: 500 })
      : Response.json(defaultStats());
  }

  if (request.method === 'GET') {
    const auth = await authenticateAdmin(request, env);
    if (!auth.ok) return Response.json({ error: 'غير مصرح بعرض الإحصاءات.' }, { status: 401 });

    const raw = await kv.get('stats_data');
    let stats = defaultStats();
    if (raw) {
      try {
        const saved = JSON.parse(raw);
        stats = {
          ...stats,
          app_open: Number(saved.app_open) || 0,
          app_installed: Number(saved.app_installed) || 0,
          measure_start: Number(saved.measure_start) || 0,
          by_mode: {
            off: Number(saved.by_mode && saved.by_mode.off) || 0,
            camera: Number(saved.by_mode && saved.by_mode.camera) || 0,
            '3d': Number(saved.by_mode && saved.by_mode['3d']) || 0
          }
        };
      } catch (_) {}
    }
    return Response.json(stats);
  }

  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  // This endpoint is intentionally public for aggregate telemetry. Only a fixed
  // event allowlist is accepted; it never accepts arbitrary counter names.
  const body = await request.json().catch(() => ({}));
  const incoming = Array.isArray(body.events) ? body.events.slice(0, 100) : [body];
  const rawStats = await kv.get('stats_data');
  let stats = defaultStats();
  if (rawStats) {
    try {
      const saved = JSON.parse(rawStats);
      stats = { ...stats, ...saved, by_mode: { ...stats.by_mode, ...(saved.by_mode || {}) } };
    } catch (_) {}
  }

  delete stats.youtube_click;
  const rawSeen = await kv.get(ADMIN_SEEN_STATS_KEY);
  let seen = [];
  if (rawSeen) {
    try { seen = JSON.parse(rawSeen); } catch (_) { seen = []; }
  }
  const seenSet = new Set(Array.isArray(seen) ? seen : []);

  for (const event of incoming) {
    if (!event || typeof event !== 'object' || !PUBLIC_STAT_TYPES.has(event.type)) continue;
    const id = String(event.id || '').trim().slice(0, 128);
    if (!id || seenSet.has(id)) continue;
    seenSet.add(id);

    stats[event.type] = (Number(stats[event.type]) || 0) + 1;
    if (event.type === 'measure_start') {
      const mode = String((event.meta && event.meta.cameraMode) || 'off');
      if (['off', 'camera', '3d'].includes(mode)) {
        stats.by_mode[mode] = (Number(stats.by_mode[mode]) || 0) + 1;
      }
    }
  }

  const trimmedSeen = Array.from(seenSet).slice(-1000);
  await kv.put('stats_data', JSON.stringify(stats));
  await kv.put(ADMIN_SEEN_STATS_KEY, JSON.stringify(trimmedSeen));
  return Response.json({ ok: true });
}

async function handleAdminAuth(request, env) {
  if (request.method === 'GET') {
    const auth = await authenticateAdmin(request, env);
    const config = await getAdminPasswordConfig(env);
    return Response.json({
      authenticated: auth.ok,
      passwordEnabled: config.enabled,
      hasPassword: config.hasPassword,
      ownerEmail: ADMIN_EMAIL
    });
  }

  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const body = await request.json().catch(() => ({}));
  const auth = await authenticateAdmin(request, env, body);
  if (!auth.ok) {
    return Response.json({
      error: auth.reason === 'password_required'
        ? 'أدخل كلمة مرور المالك.'
        : auth.reason === 'password_not_set'
          ? 'يجب تعيين كلمة المرور أولاً.'
          : 'بيانات دخول المالك غير صحيحة.'
    }, { status: 401 });
  }

  const kv = env && env.ANNOUNCEMENTS_KV;
  if (!kv) return Response.json({ error: 'ANNOUNCEMENTS_KV غير متاح.' }, { status: 500 });

  if (body.action === 'set_password') {
    const nextPassword = String(body.newPasscode || '');
    if (nextPassword.length < 6) {
      return Response.json({ error: 'كلمة المرور يجب أن تتكون من 6 أحرف أو أرقام على الأقل.' }, { status: 400 });
    }
    const hash = await hashAdminPassword(nextPassword);
    await kv.put(ADMIN_PASSWORD_HASH_KEY, hash);
    return Response.json({ ok: true, hasPassword: true });
  }

  if (body.action === 'set_protection') {
    const enabled = Boolean(body.enabled);
    const config = await getAdminPasswordConfig(env);
    if (enabled && !config.hasPassword) {
      return Response.json({ error: 'عيّن كلمة مرور أولاً قبل تفعيل الحماية.' }, { status: 400 });
    }
    if (enabled && config.hasPassword) {
      const supplied = getSuppliedAdminPassword(request);
      if (!supplied || !constantTimeEqual(await hashAdminPassword(supplied), config.hash)) {
        return Response.json({ error: 'أدخل كلمة المرور المحفوظة لتأكيد تفعيل الحماية.' }, { status: 401 });
      }
    }
    // Disabling protection changes only the toggle; the password hash is retained.
    await kv.put(ADMIN_PASSWORD_ENABLED_KEY, enabled ? 'true' : 'false');
    return Response.json({ ok: true, passwordEnabled: enabled, hasPassword: config.hasPassword });
  }

  return Response.json({ error: 'طلب إدارة غير معروف.' }, { status: 400 });
}

async function handleGeminiEdit(request, env) {
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  try {
    const body = await request.json().catch(() => ({}));
    const auth = await authenticateAdmin(request, env, body);
    if (!auth.ok) return Response.json({ error: 'غير مصرح باستخدام أدوات التعديل.' }, { status: 401 });
    if (body.action === 'commit') {
      const draft = body.draft;
      if (!draft || !draft.path || typeof draft.proposedContent !== 'string') {
        return Response.json({ error: 'المسودة غير صالحة.' }, { status: 400 });
      }
      if (isProtectedPath(draft.path)) {
        return Response.json({ error: 'هذا الملف محمي من التعديل الآلي.' }, { status: 403 });
      }
      const commitRes = await commitGithubFile(env, draft.path, draft.proposedContent, draft.baseSha, `Update ${draft.path} via Gemini Admin`);
      return Response.json({ ok: true, commit: commitRes.commit?.sha || '' });
    }
    const targetPath = guessTargetFile(body.prompt, body.filePath, body.autoFind);
    if (isProtectedPath(targetPath)) {
      return Response.json({ error: `المسار (${targetPath}) محمي من التعديل الآلي.` }, { status: 403 });
    }
    const fileData = await fetchGithubFile(env, targetPath);
    const geminiResult = await callGeminiDraft(env, targetPath, fileData.content, body.prompt);
    if (geminiResult.clarificationQuestion) {
      return Response.json({ ok: true, clarificationQuestion: String(geminiResult.clarificationQuestion) });
    }
    if (typeof geminiResult.proposedContent !== 'string' || !geminiResult.proposedContent.trim()) {
      return Response.json({ error: 'لم يولّد Gemini محتوى صالحاً.' }, { status: 400 });
    }
    return Response.json({
      ok: true,
      draft: {
        path: targetPath,
        baseSha: fileData.sha,
        originalContent: fileData.content,
        proposedContent: geminiResult.proposedContent
      }
    });
  } catch (err) {
    return Response.json({ error: err && err.message ? err.message : 'حدث خطأ غير متوقع.' }, { status: 500 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/admin/' || url.pathname === '/owner-stats/') {
      url.pathname = url.pathname.slice(0, -1);
      return Response.redirect(url.toString(), 308);
    }

    // Keep the management page available only through its non-file route.
    if (url.pathname === '/admin.html') {
      return new Response('Not Found', { status: 404 });
    }

    if (url.pathname === '/admin' || url.pathname === '/owner-stats') {
      if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405 });
      url.pathname = '/admin.html';
      return env && env.ASSETS
        ? env.ASSETS.fetch(new Request(url.toString(), { headers: request.headers }))
        : new Response('Not Found', { status: 404 });
    }

    if (url.pathname === '/api/announcement' || url.pathname === '/api/announcements') {
      return handleAnnouncement(request, env);
    }
    if (url.pathname === '/api/stats') return handleStats(request, env);
    if (url.pathname === '/api/admin-auth') return handleAdminAuth(request, env);
    if (url.pathname === '/api/gemini-edit') return handleGeminiEdit(request, env);
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not Found', { status: 404 });
  }
};
