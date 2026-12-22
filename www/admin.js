(function () {
  'use strict';

  const OWNER_EMAIL = 'AYMAN7023@GMAIL.COM';
  const SESSION_KEY = 'diy_gd_admin_session_v2';
  const $ = (id) => document.getElementById(id);

  let ownerEmail = '';
  let adminToken = '';
  let passwordEnabled = false;
  let hasPassword = false;
  let currentDraft = null;

  function saveSession() {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        email: ownerEmail,
        passcode: adminToken
      }));
    } catch (_) {}
  }

  function clearSession() {
    ownerEmail = '';
    adminToken = '';
    try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
  }

  function restoreSession() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || '{}');
      ownerEmail = String(saved.email || '');
      adminToken = String(saved.passcode || '');
    } catch (_) {
      clearSession();
    }
  }

  async function apiRequest(url, method = 'GET', body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (ownerEmail) headers['X-Admin-Email'] = ownerEmail;
    if (adminToken) headers['X-Admin-Key'] = adminToken;

    const options = { method, headers };
    if (body !== null) options.body = JSON.stringify(body);

    try {
      const response = await fetch(url, options);
      const data = await response.json().catch(() => ({}));
      return { status: response.status, ok: response.ok, data };
    } catch (_) {
      return { status: 0, ok: false, data: { error: 'تعذر الاتصال بالخادم.' } };
    }
  }

  function setStatus(id, message, warning = false) {
    const element = $(id);
    if (!element) return;
    element.textContent = message || '';
    element.classList.toggle('status-warning', Boolean(warning));
  }

  function updateProtectionUI() {
    if ($('loginPasswordWrap')) {
      $('loginPasswordWrap').classList.toggle('hidden', !passwordEnabled);
    }
    if ($('protectionEnabledToggle')) {
      $('protectionEnabledToggle').checked = passwordEnabled;
    }
    if ($('protectionSummary')) {
      $('protectionSummary').textContent = passwordEnabled
        ? 'الحماية مفعّلة: يلزم البريد المعتمد وكلمة المرور.'
        : 'الحماية معطّلة: لا يتحقق الخادم من ملكية البريد؛ فعّل كلمة المرور لحماية لوحة الإدارة.';
    }
    if ($('protectionStateNote')) {
      $('protectionStateNote').textContent = passwordEnabled
        ? 'الحماية مفعّلة؛ أدخل كلمة المرور.'
        : 'الحماية متوقفة؛ البريد وحده لا يثبت هوية صاحبه.';
    }
  }

  function showLogin(message = '') {
    $('loginPanel').classList.remove('hidden');
    $('dashboardPanel').classList.add('hidden');
    $('logoutBtn').classList.add('hidden');
    if ($('adminEmailInput')) $('adminEmailInput').value = ownerEmail || '';
    if ($('adminKeyInput')) $('adminKeyInput').value = '';
    updateProtectionUI();
    setStatus('loginMsg', message);
  }

  async function verifyCurrentLogin() {
    const response = await apiRequest('/api/admin-auth', 'GET');
    passwordEnabled = Boolean(response.data && response.data.passwordEnabled);
    hasPassword = Boolean(response.data && response.data.hasPassword);
    return response.ok && Boolean(response.data && response.data.authenticated);
  }

  async function openDashboard() {
    $('loginPanel').classList.add('hidden');
    $('dashboardPanel').classList.remove('hidden');
    $('logoutBtn').classList.remove('hidden');
    updateProtectionUI();
    await loadAnnouncement();
    await loadStats();
  }

  async function initAdmin() {
    restoreSession();

    // Read only the protection state first. No admin data is exposed by this request.
    const config = await apiRequest('/api/admin-auth', 'GET');
    passwordEnabled = Boolean(config.data && config.data.passwordEnabled);
    hasPassword = Boolean(config.data && config.data.hasPassword);
    updateProtectionUI();

    if (ownerEmail) {
      const authenticated = await verifyCurrentLogin();
      if (authenticated) {
        await openDashboard();
        return;
      }
      clearSession();
    }

    showLogin();
  }

  async function login() {
    const email = String($('adminEmailInput').value || '').trim();
    const password = String($('adminKeyInput').value || '');
    ownerEmail = email;
    adminToken = passwordEnabled ? password : '';
    if (email.toLowerCase() !== OWNER_EMAIL.toLowerCase()) {
      setStatus('loginMsg', 'هذا البريد غير مصرح له بالدخول.', true);
      return;
    }
    if (passwordEnabled && !password) {
      setStatus('loginMsg', 'أدخل كلمة المرور.', true);
      return;
    }

    setStatus('loginMsg', 'جاري التحقق من بيانات الدخول...');
    const authenticated = await verifyCurrentLogin();
    if (!authenticated) {
      adminToken = '';
      setStatus('loginMsg', passwordEnabled ? 'البريد أو كلمة المرور غير صحيحة.' : 'تعذر التحقق من البريد.', true);
      return;
    }

    saveSession();
    setStatus('loginMsg', '');
    await openDashboard();
  }

  async function logout() {
    clearSession();
    currentDraft = null;
    showLogin('تم تسجيل الخروج.');
  }

  async function savePasscode() {
    const newPassword = String($('newPasscodeInput').value || '');
    if (newPassword.length < 6) {
      setStatus('passcodeStatus', 'كلمة المرور يجب أن تتكون من 6 أحرف أو أرقام على الأقل.', true);
      return;
    }

    setStatus('passcodeStatus', 'جاري حفظ كلمة المرور...');
    const result = await apiRequest('/api/admin-auth', 'POST', {
      action: 'set_password',
      newPasscode: newPassword
    });
    if (!result.ok) {
      setStatus('passcodeStatus', result.data.error || 'تعذر حفظ كلمة المرور.', true);
      return;
    }

    adminToken = newPassword;
    hasPassword = true;
    saveSession();
    $('newPasscodeInput').value = '';
    setStatus('passcodeStatus', 'تم حفظ كلمة المرور. لم يتم تغيير حالة الحماية.');
  }

  async function toggleProtection() {
    const requested = Boolean($('protectionEnabledToggle').checked);
    let enteredConfirmation = false;

    // When protection is off, the login form does not ask for the saved password.
    // Reuse the password field in the protection panel to confirm re-enabling it.
    if (requested && !adminToken && hasPassword) {
      const savedPassword = String($('newPasscodeInput').value || '');
      if (!savedPassword) {
        $('protectionEnabledToggle').checked = passwordEnabled;
        setStatus('passcodeStatus', 'أدخل كلمة المرور المحفوظة في الحقل أعلاه لتأكيد تفعيل الحماية.', true);
        return;
      }
      adminToken = savedPassword;
      enteredConfirmation = true;
    }

    setStatus('passcodeStatus', requested
      ? 'جاري التحقق من كلمة المرور وتفعيل الحماية...'
      : 'جاري إيقاف طلب كلمة المرور...');

    const result = await apiRequest('/api/admin-auth', 'POST', {
      action: 'set_protection',
      enabled: requested
    });

    if (!result.ok) {
      if (enteredConfirmation) adminToken = '';
      $('protectionEnabledToggle').checked = passwordEnabled;
      setStatus('passcodeStatus', result.data.error || 'تعذر تغيير حالة الحماية.', true);
      return;
    }

    passwordEnabled = Boolean(result.data.passwordEnabled);
    hasPassword = Boolean(result.data.hasPassword);
    if (enteredConfirmation) $('newPasscodeInput').value = '';
    updateProtectionUI();
    setStatus('passcodeStatus', passwordEnabled
      ? 'تم تفعيل الحماية. ستحتاج إلى البريد وكلمة المرور في الدخول التالي.'
      : 'تم إيقاف طلب كلمة المرور. بقيت كلمة المرور محفوظة.');
    saveSession();
  }

  function switchTab(name) {
    const tabs = [
      ['announcement', 'tabAnnouncement', 'panelAnnouncement'],
      ['stats', 'tabStats', 'panelStats'],
      ['gemini', 'tabGemini', 'panelGemini']
    ];
    for (const [key, tabId, panelId] of tabs) {
      $(tabId).classList.toggle('tab-active', key === name);
      $(panelId).classList.toggle('hidden', key !== name);
    }
  }

  async function loadAnnouncement() {
    const result = await apiRequest('/api/announcement', 'GET');
    if (!result.ok) {
      setStatus('announcementStatus', 'تعذر قراءة الرسالة الحالية.', true);
      return;
    }
    const data = result.data || {};
    $('msgEnabled').checked = Boolean(data.enabled ?? data.active);
    $('msgId').value = String(data.id || '');
    $('msgText').value = String(data.text || '');
    $('msgThumb').value = String(data.imageUrl || '');
    $('msgUrl').value = String(data.url || '');
    setStatus('announcementStatus', 'تم تحميل الرسالة الحالية.');
  }

  async function saveAnnouncement() {
    const payload = {
      enabled: Boolean($('msgEnabled').checked),
      id: String($('msgId').value || '').trim() || ('msg-' + Date.now()),
      text: String($('msgText').value || '').trim(),
      imageUrl: String($('msgThumb').value || '').trim(),
      url: String($('msgUrl').value || '').trim()
    };

    setStatus('announcementStatus', 'جاري حفظ الرسالة...');
    const result = await apiRequest('/api/announcement', 'POST', payload);
    if (!result.ok) {
      setStatus('announcementStatus', result.data.error || 'تعذر حفظ الرسالة.', true);
      return;
    }
    $('msgId').value = payload.id;
    setStatus('announcementStatus', payload.enabled
      ? 'تم حفظ الرسالة ونشرها للمستخدمين.'
      : 'تم حفظ الرسالة وهي متوقفة.');
  }

  async function loadStats() {
    const result = await apiRequest('/api/stats', 'GET');
    if (!result.ok) {
      setStatus('statBreakdown', result.data.error || 'تعذر تحميل الإحصاءات.', true);
      return;
    }

    const stats = result.data || {};
    $('statAppOpen').textContent = Number(stats.app_open || 0).toLocaleString('en-US');
    $('statAppInstalled').textContent = Number(stats.app_installed || 0).toLocaleString('en-US');
    $('statMeasureStart').textContent = Number(stats.measure_start || 0).toLocaleString('en-US');
    const modes = stats.by_mode || {};
    $('statBreakdown').textContent =
      'بدون كاميرا: ' + Number(modes.off || 0).toLocaleString('en-US') +
      ' · الكاميرا: ' + Number(modes.camera || 0).toLocaleString('en-US') +
      ' · كاميرا + 3D: ' + Number(modes['3d'] || 0).toLocaleString('en-US');
  }

  async function askGemini() {
    const prompt = String($('geminiPrompt').value || '').trim();
    if (!prompt) {
      setStatus('geminiStatus', 'اكتب وصف التعديل أولاً.', true);
      return;
    }

    $('draftPreviewWrap').classList.add('hidden');
    $('geminiQuestionBox').classList.add('hidden');
    setStatus('geminiStatus', 'جاري إعداد المسودة...');
    const result = await apiRequest('/api/gemini-edit', 'POST', {
      prompt,
      filePath: String($('geminiFilePath').value || '').trim(),
      autoFind: Boolean($('geminiAutoFind').checked)
    });

    if (!result.ok) {
      setStatus('geminiStatus', result.data.error || 'تعذر إعداد المسودة.', true);
      return;
    }
    if (result.data.clarificationQuestion) {
      $('geminiQuestionBox').textContent = result.data.clarificationQuestion;
      $('geminiQuestionBox').classList.remove('hidden');
      setStatus('geminiStatus', '');
      return;
    }

    currentDraft = result.data.draft || null;
    if (!currentDraft) {
      setStatus('geminiStatus', 'لم تصل مسودة صالحة.', true);
      return;
    }
    $('draftTargetPath').textContent = currentDraft.path;
    $('draftCodeView').textContent = currentDraft.proposedContent;
    $('draftPreviewWrap').classList.remove('hidden');
    setStatus('geminiStatus', 'تم إعداد المسودة. راجعها قبل الاعتماد.');
  }

  async function approveAndPushDraft() {
    if (!currentDraft) return;
    setStatus('geminiStatus', 'جاري رفع المسودة إلى GitHub...');
    const result = await apiRequest('/api/gemini-edit', 'POST', {
      action: 'commit',
      draft: currentDraft
    });
    if (!result.ok) {
      setStatus('geminiStatus', result.data.error || 'فشل رفع التعديل.', true);
      return;
    }
    currentDraft = null;
    $('draftPreviewWrap').classList.add('hidden');
    setStatus('geminiStatus', 'تم رفع التعديل إلى الفرع المحدد في إعدادات Worker.');
  }

  function discardDraft() {
    currentDraft = null;
    $('draftPreviewWrap').classList.add('hidden');
    setStatus('geminiStatus', 'تم إلغاء المسودة.');
  }

  function bindEvents() {
    $('loginBtn').addEventListener('click', login);
    $('logoutBtn').addEventListener('click', logout);
    $('savePasscodeBtn').addEventListener('click', savePasscode);
    $('protectionEnabledToggle').addEventListener('change', toggleProtection);

    $('tabAnnouncement').addEventListener('click', () => switchTab('announcement'));
    $('tabStats').addEventListener('click', () => switchTab('stats'));
    $('tabGemini').addEventListener('click', () => switchTab('gemini'));

    $('saveAnnouncementBtn').addEventListener('click', saveAnnouncement);
    $('refreshStatsBtn').addEventListener('click', loadStats);
    $('askGeminiBtn').addEventListener('click', askGemini);
    $('approvePushBtn').addEventListener('click', approveAndPushDraft);
    $('discardDraftBtn').addEventListener('click', discardDraft);

    $('adminKeyInput').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') login();
    });
  }

  async function init() {
    bindEvents();
    await initAdmin();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
