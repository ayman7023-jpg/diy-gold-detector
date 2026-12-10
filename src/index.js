const PROTECTED_PREFIXES = ['functions/', '.github/', '.env', 'src/'];
const PROTECTED_EXACT = new Set([
  'wrangler.toml',
  'www/admin.html',
  'www/admin.js'
]);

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
    return Response.json(raw ? JSON.parse(raw) : { enabled: false, id: '', text: '', imageUrl: '', url: '' });
  }
  if (request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const payload = {
      enabled: Boolean(body.enabled),
      id: String(body.id || `msg-${Date.now()}`),
      text: String(body.text || ''),
      imageUrl: String(body.imageUrl || ''),
      url: String(body.url || ''),
      updatedAt: new Date().toISOString()
    };
    if (kv) await kv.put('announcement_data', JSON.stringify(payload));
    return Response.json({ ok: true, data: payload });
  }
  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}

function applyStatItem(base, item) {
  if (!item || typeof item !== 'object') return;
  const eventName = item.type || item.event;
  const mode = (item.meta && item.meta.system) || (item.meta && item.meta.mode) || item.mode;

  if (eventName) {
    base[eventName] = Number(base[eventName] || 0) + 1;
  }
  if (mode && ['classic', 'visual', 'tracking'].includes(mode)) {
    base.by_mode[mode] = Number(base.by_mode[mode] || 0) + 1;
  }
}

async function handleStats(request, env) {
  const kv = env && env.ANNOUNCEMENTS_KV;
  if (request.method === 'GET') {
    const raw = kv ? await kv.get('stats_data') : null;
    const base = raw ? JSON.parse(raw) : {};
    return Response.json({
      app_open: Number(base.app_open || 0),
      app_installed: Number(base.app_installed || 0),
      measure_start: Number(base.measure_start || 0),
      youtube_click: Number(base.youtube_click || 0),
      by_mode: {
        classic: Number(base.by_mode?.classic || 0),
        visual: Number(base.by_mode?.visual || 0),
        tracking: Number(base.by_mode?.tracking || 0)
      }
    });
  }
  if (request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const raw = kv ? await kv.get('stats_data') : null;
    const base = raw ? JSON.parse(raw) : {};
    base.by_mode = base.by_mode || { classic: 0, visual: 0, tracking: 0 };

    if (Array.isArray(body.events)) {
      for (const ev of body.events) {
        applyStatItem(base, ev);
      }
    } else {
      applyStatItem(base, body);
    }

    if (kv) await kv.put('stats_data', JSON.stringify(base));
    return Response.json({ ok: true, data: base });
  }
  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}

async function handleAdminAuth(request, env) {
  const kv = env && env.ANNOUNCEMENTS_KV;
  if (request.method === 'GET') {
    const passcode = kv ? await kv.get('admin_passcode') : null;
    const authHeader = request.headers.get('Authorization') || '';
    const customKey = request.headers.get('X-Admin-Key') || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const provided = (customKey || bearerToken).trim();
    const authenticated = !passcode || provided === passcode;
    return Response.json({ hasPasscode: Boolean(passcode), authenticated });
  }
  if (request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const nextCode = String(body.passcode ?? '').trim();
    if (kv) {
      if (nextCode) await kv.put('admin_passcode', nextCode);
      else await kv.delete('admin_passcode');
    }
    return Response.json({ ok: true, hasPasscode: Boolean(nextCode) });
  }
  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}

async function handleGeminiEdit(request, env) {
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  try {
    const body = await request.json().catch(() => ({}));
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
