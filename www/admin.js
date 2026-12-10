(function () {
  const SESSION_KEY = 'diy_gd_admin_token_v1';
  const $ = (id) => document.getElementById(id);

  let adminToken = '';
  let currentDraft = null;
  let hasPasscode = false;

  function getToken() {
    return adminToken || sessionStorage.getItem(SESSION_KEY) || '';
  }

  function setToken(tok) {
    adminToken = tok;
    if (tok) {
      sessionStorage.setItem(SESSION_KEY, tok);
    } else {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }

  async function apiRequest(url, method = 'GET', body = null) {
    const token = getToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
      headers['X-Admin-Key'] = token;
    }
    const opts = { method, headers };
    if (body !== null) opts.body = JSON.stringify(body);
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  }

  function updateLockUI() {
    if (hasPasscode) {
      $('lockStateLabel').textContent = 'محمية برقم سري';
      $('lockStateLabel').className = 'class-positive';
      $('clearPasscodeBtn').classList.remove('hidden');
      $('logoutBtn').classList.remove('hidden');
    } else {
      $('lockStateLabel').textContent = 'مفتوحة (بدون رقم سري)';
      $('lockStateLabel').className = 'class-negative';
      $('clearPasscodeBtn').classList.add('hidden');
      $('logoutBtn').classList.add('hidden');
    }
  }

  async function initAdmin() {
    const check = await apiRequest('/api/admin-auth', 'GET');
    hasPasscode = Boolean(check.data && check.data.hasPasscode);

    if (!hasPasscode || (check.ok && check.data && check.data.authenticated)) {
      openDashboard();
    } else {
      $('loginPanel').classList.remove('hidden');
      $('dashboardPanel').classList.add('hidden');
    }
  }

  async function attemptLogin(keyValue) {
    const cleanKey = String(keyValue || '').trim();
    if (!cleanKey) {
      $('loginMsg').textContent = 'يرجى إدخال الرقم السري.';
      return;
    }
    setToken(cleanKey);
    const check = await apiRequest('/api/admin-auth', 'GET');
    if (!check.ok || !check.data || !check.data.authenticated) {
      setToken('');
      $('loginMsg').textContent = 'الرقم السري غير صحيح.';
      return;
    }
    $('loginMsg').textContent = '';
    openDashboard();
  }

  async function openDashboard() {
    $('loginPanel').classList.add('hidden');
    $('dashboardPanel').classList.remove('hidden');
    updateLockUI();

    const ann = await apiRequest('/api/announcement', 'GET');
    if (ann.ok) fillAnnouncementForm(ann.data);
    loadStats();
  }

  async function savePasscode() {
    const newPass = $('newPasscodeInput').value.trim();
    if (!newPass) {
      $('passcodeStatus').textContent = 'اكتب رقماً سرياً أولاً في الخانة.';
      return;
    }
    $('passcodeStatus').textContent = 'جاري حفظ الرقم السري...';
    const res = await apiRequest('/api/admin-auth', 'POST', { passcode: newPass });
    if (!res.ok) {
      $('passcodeStatus').textContent = res.data.error || 'تعذر حفظ الرقم السري.';
      return;
    }
    setToken(newPass);
    hasPasscode = true;
    $('newPasscodeInput').value = '';
    updateLockUI();
    $('passcodeStatus').textContent = 'تم حفظ الرقم السري وتفعيل القفل بنجاح.';
  }

  async function clearPasscode() {
    $('passcodeStatus').textContent = 'جاري إلغاء الرقم السري...';
    const res = await apiRequest('/api/admin-auth', 'POST', { passcode: '' });
    if (!res.ok) {
      $('passcodeStatus').textContent = res.data.error || 'تعذر إلغاء الرقم السري.';
      return;
    }
    setToken('');
    hasPasscode = false;
    updateLockUI();
    $('passcodeStatus').textContent = 'تم إلغاء الرقم السري؛ اللوحة تفتح الآن بدون قفل.';
  }

  function fillAnnouncementForm(data) {
    $('msgEnabled').checked = Boolean(data && data.enabled);
    $('msgId').value = (data && data.id) ? String(data.id) : `msg-${Date.now()}`;
    $('msgText').value = (data && data.text) ? String(data.text) : '';
    $('msgThumb').value = (data && data.imageUrl) ? String(data.imageUrl) : '';
    $('msgUrl').value = (data && data.url) ? String(data.url) : '';
  }

  async function saveAnnouncement() {
    $('announcementStatus').textContent = 'جاري الحفظ في ANNOUNCEMENTS_KV...';
    const payload = {
      enabled: $('msgEnabled').checked,
      id: $('msgId').value.trim() || `msg-${Date.now()}`,
      text: $('msgText').value.trim(),
      imageUrl: $('msgThumb').value.trim(),
      url: $('msgUrl').value.trim()
    };

    const res = await apiRequest('/api/announcement', 'POST', payload);
    if (!res.ok) {
      $('announcementStatus').textContent = res.data.error || 'تعذر حفظ الرسالة.';
      return;
    }
    $('announcementStatus').textContent = 'تم حفظ الرسالة وتحديثها فوراً.';
  }

  async function loadStats() {
    const res = await apiRequest('/api/stats', 'GET');
    if (!res.ok || !res.data) return;
    const s = res.data;
    $('statAppOpen').textContent = Number(s.app_open || 0);
    $('statAppInstalled').textContent = Number(s.app_installed || 0);
    $('statMeasureStart').textContent = Number(s.measure_start || 0);
    $('statYtClick').textContent = Number(s.youtube_click || 0);
    const byMode = s.by_mode || {};
    $('statBreakdown').textContent =
      `أصلي: ${Number(byMode.classic || 0)} | مرئي: ${Number(byMode.visual || 0)} | تتبع: ${Number(byMode.tracking || 0)}`;
  }

  async function askGemini() {
    const filePath = $('geminiFilePath').value.trim();
    const autoFind = $('geminiAutoFind').checked;
    const prompt = $('geminiPrompt').value.trim();

    if (!prompt) {
      $('geminiStatus').textContent = 'اكتب وصف التعديل أو سؤالك أولاً.';
      return;
    }

    $('geminiQuestionBox').classList.add('hidden');
    $('geminiStatus').textContent = 'جاري التواصل مع Gemini...';
    currentDraft = null;
    $('draftPreviewWrap').classList.add('hidden');

    const res = await apiRequest('/api/gemini-edit', 'POST', {
      action: 'draft',
      filePath,
      autoFind,
      prompt
    });

    if (!res.ok) {
      $('geminiStatus').textContent = res.data.error || 'حدث خطأ أثناء الاتصال بـ Gemini.';
      return;
    }

    if (res.data.clarificationQuestion) {
      $('geminiQuestionBox').textContent = `سؤال استيضاح من Gemini: ${res.data.clarificationQuestion}`;
      $('geminiQuestionBox').classList.remove('hidden');
      $('geminiStatus').textContent = 'يرجى توضيح المطلوب في خانة الوصف ثم إعادة الإرسال.';
      return;
    }

    currentDraft = res.data.draft;
    $('draftTargetPath').textContent = currentDraft.path;
    $('draftCodeView').textContent = currentDraft.proposedContent || '';
    $('draftPreviewWrap').classList.remove('hidden');
    $('geminiStatus').textContent = 'تم تجهيز المسودة. راجع الكود ثم اضغط «اعتماد ورفع إلى GitHub».';
  }

  async function approveAndPushDraft() {
    if (!currentDraft) return;
    $('geminiStatus').textContent = 'جاري التحقق ورفع التعديل إلى GitHub...';

    const res = await apiRequest('/api/gemini-edit', 'POST', {
      action: 'commit',
      draft: currentDraft
    });

    if (!res.ok) {
      $('geminiStatus').textContent = res.data.error || 'تعذر رفع التعديل إلى GitHub.';
      return;
    }

    $('geminiStatus').textContent = `تم اعتماد ورفع التعديل بنجاح إلى ${currentDraft.path}.`;
    currentDraft = null;
    $('draftPreviewWrap').classList.add('hidden');
  }

  function discardDraft() {
    currentDraft = null;
    $('draftPreviewWrap').classList.add('hidden');
    $('geminiStatus').textContent = 'تم إلغاء المسودة ولم يتم رفع أي شيء.';
  }

  function switchTab(tabName) {
    ['tabAnnouncement', 'tabStats', 'tabGemini'].forEach((id) => $(id).classList.remove('tab-active'));
    ['panelAnnouncement', 'panelStats', 'panelGemini'].forEach((id) => $(id).classList.add('hidden'));

    if (tabName === 'announcement') {
      $('tabAnnouncement').classList.add('tab-active');
      $('panelAnnouncement').classList.remove('hidden');
    } else if (tabName === 'stats') {
      $('tabStats').classList.add('tab-active');
      $('panelStats').classList.remove('hidden');
      loadStats();
    } else if (tabName === 'gemini') {
      $('tabGemini').classList.add('tab-active');
      $('panelGemini').classList.remove('hidden');
    }
  }

  $('loginBtn').addEventListener('click', () => attemptLogin($('adminKeyInput').value));
  $('adminKeyInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptLogin($('adminKeyInput').value);
  });

  $('logoutBtn').addEventListener('click', () => {
    setToken('');
    $('dashboardPanel').classList.add('hidden');
    $('logoutBtn').classList.add('hidden');
    $('loginPanel').classList.remove('hidden');
    $('adminKeyInput').value = '';
  });

  $('savePasscodeBtn').addEventListener('click', savePasscode);
  $('clearPasscodeBtn').addEventListener('click', clearPasscode);
  $('tabAnnouncement').addEventListener('click', () => switchTab('announcement'));
  $('tabStats').addEventListener('click', () => switchTab('stats'));
  $('tabGemini').addEventListener('click', () => switchTab('gemini'));

  $('saveAnnouncementBtn').addEventListener('click', saveAnnouncement);
  $('refreshStatsBtn').addEventListener('click', loadStats);
  $('askGeminiBtn').addEventListener('click', askGemini);
  $('approvePushBtn').addEventListener('click', approveAndPushDraft);
  $('discardDraftBtn').addEventListener('click', discardDraft);

  initAdmin();
})();
