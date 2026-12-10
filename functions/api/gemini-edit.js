import { verifyAdminRequest } from './admin-auth.js';

const PROTECTED_PREFIXES = ['functions/', '.github/', '.env'];
const PROTECTED_EXACT = new Set([
  'wrangler.toml',
  'www/admin.html',
  'www/admin.js'
]);

const KNOWN_WWW_FILES = [
  'www/index.html',
  'www/styles.css',
  'www/audio-engine.js',
  'www/app.js',
  'www/manifest.json',
  'www/sw.js'
];

function isProtectedPath(filePath) {
  const clean = String(filePath || '').replace(/^\/+/, '').trim();
  if (!clean) return true;
  if (PROTECTED_EXACT.has(clean)) return true;
  return PROTECTED_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

function guessTargetFile(prompt, requestedPath) {
  const cleanReq = String(requestedPath || '').replace(/^\/+/, '').trim();
  if (cleanReq) return cleanReq;

  const p = String(prompt || '').toLowerCase();
  if (p.includes('css') || p.includes('لون') || p.includes('الوان') || p.includes('تصميم') || p.includes('كاميرا') || p.includes('حجم')) {
    return 'www/styles.css';
  }
  if (p.includes('تردد') || p.includes('صوت') || p.includes('hann') || p.includes('نغمة') || p.includes('عينات')) {
    return 'www/audio-engine.js';
  }
  if (p.includes('html') || p.includes('زر') || p.includes('واجهة') || p.includes('عنوان')) {
    return 'www/index.html';
  }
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
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function decodeBase64Utf8(b64) {
  const bin = atob(String(b64 || '').replace(/\n/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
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
    const errTxt = await res.text().catch(() => '');
    throw new Error(`تعذر قراءة الملف ${filePath} من GitHub (${res.status}): ${errTxt.slice(0, 120)}`);
  }
  const json = await res.json();
  return {
    sha: json.sha,
    content: decodeBase64Utf8(json.content || '')
  };
}

async function commitGithubFile(env, filePath, newContent, expectedSha, message) {
  const { owner, repo, branch } = getRepoInfo(env);
  if (!env || !env.GITHUB_TOKEN) {
    throw new Error('مفتاح GITHUB_TOKEN غير مضبوط في بيئة الخادم.');
  }

  const current = await fetchGithubFile(env, filePath);
  if (expectedSha && current.sha !== expectedSha) {
    throw new Error('تغيرت نسخة الملف في مستودع GitHub منذ توليد المسودة؛ يرجى إعادة توليد المسودة أولاً.');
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

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`فشل رفع التعديل إلى GitHub (${res.status}): ${errTxt.slice(0, 140)}`);
  }
  return await res.json();
}

async function callGeminiForDraft(env, filePath, originalContent, prompt, autoFind) {
  if (!env || !env.GEMINI_API_KEY) {
    throw new Error('مفتاح GEMINI_API_KEY غير مضبوط في بيئة الخادم.');
  }

  const model = (env.GEMINI_MODEL && String(env.GEMINI_MODEL).trim()) || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(String(env.GEMINI_API_KEY).trim())}`;

  const systemInstruction = [
    'أنت مساعد برمجي دقيق لمشروع كاشف المعادن (DIY GOLD DETECTOR).',
    'إذا كان طلب المستخدم غامضاً أو يحتمل أكثر من معنى، أعد JSON فقط بالشكل: {"clarificationQuestion":"سؤال واضح ومختصر"} دون تخمين.',
    'إذا كان الطلب واضحاً، أعد JSON فقط بالشكل: {"proposedContent":"الكود الكامل المحدث للملف"} دون أي شرح خارج JSON.'
  ].join('\n');

  const userPayload = [
    `الملف المستهدف: ${filePath}`,
    `البحث التلقائي مفعّل: ${autoFind ? 'نعم' : 'لا'}`,
    `قائمة ملفات الواجهة المعروفة: ${KNOWN_WWW_FILES.join(', ')}`,
    `طلب المستخدم:\n${prompt}`,
    `المحتوى الحالي للملف:\n${originalContent}`
  ].join('\n---\n');

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: userPayload }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`فشل طلب Gemini (${res.status}): ${errTxt.slice(0, 140)}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) {
    throw new Error('لم يرسل Gemini رداً صالحاً.');
  }

  const parsed = JSON.parse(rawText);
  return parsed;
}

export async function onRequestPost(context) {
  const auth = await verifyAdminRequest(context.request, context.env);
  if (!auth.ok) {
    return Response.json({ error: 'غير مصرح باستخدام محرر Gemini.' }, { status: 401 });
  }

  try {
    const body = await context.request.json().catch(() => ({}));
    const action = body.action || 'draft';

    if (action === 'commit') {
      const draft = body.draft;
      if (!draft || !draft.path || typeof draft.proposedContent !== 'string') {
        return Response.json({ error: 'المسودة غير صالحة أو ناقصة.' }, { status: 400 });
      }
      if (isProtectedPath(draft.path)) {
        return Response.json({ error: 'هذا الملف محمي ولا يُسمح بتعديله آلياً.' }, { status: 403 });
      }
      const commitRes = await commitGithubFile(
        context.env,
        draft.path,
        draft.proposedContent,
        draft.baseSha,
        `Update ${draft.path} from /admin`
      );
      return Response.json({ ok: true, commit: commitRes.commit?.sha || '' });
    }

    const autoFind = body.autoFind !== false;
    const targetPath = guessTargetFile(body.prompt, body.filePath);

    if (isProtectedPath(targetPath)) {
      return Response.json({
        error: `المسار (${targetPath}) محمي من التعديل الآلي لحماية الإدارة والبيئة.`
      }, { status: 403 });
    }

    const fileData = await fetchGithubFile(context.env, targetPath);
    const geminiResult = await callGeminiForDraft(
      context.env,
      targetPath,
      fileData.content,
      body.prompt,
      autoFind
    );

    if (geminiResult.clarificationQuestion) {
      return Response.json({
        ok: true,
        clarificationQuestion: String(geminiResult.clarificationQuestion)
      });
    }

    if (typeof geminiResult.proposedContent !== 'string' || !geminiResult.proposedContent.trim()) {
      return Response.json({ error: 'لم يولّد Gemini محتوى برمجياً صالحاً.' }, { status: 400 });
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
    return Response.json({
      error: err && err.message ? err.message : 'حدث خطأ غير متوقع.'
    }, { status: 500 });
  }
}
