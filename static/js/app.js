(function () {
  var BASE = '/api/v1/jsplugin/mfplus';

  // ===== 主题跟随：读取 songloft 的主题设置并同步到本插件页面 =====
  // 插件设置页与 songloft 主站同源，可直接读取 localStorage 中的主题配置。
  // 同时兼容宿主通过 postMessage 下发主题，以及系统 prefers-color-scheme 兜底。
  function detectSongloftTheme() {
    // 1. 常见的 songloft / 通用主题存储键
    var keys = ['theme', 'songloft-theme', 'theme-mode', 'app-theme', 'color-theme', 'settings'];
    for (var i = 0; i < keys.length; i++) {
      var raw = null;
      try { raw = localStorage.getItem(keys[i]); } catch (e) {}
      if (!raw) continue;
      var val = String(raw).toLowerCase();
      // settings 可能是 JSON 对象
      if (val.charAt(0) === '{') {
        try {
          var obj = JSON.parse(raw);
          var mode = (obj.theme || obj.themeMode || obj.mode || obj.appearance || '').toString().toLowerCase();
          if (mode === 'dark' || mode === 'light') return mode;
        } catch (e) {}
      }
      if (val.indexOf('dark') !== -1) return 'dark';
      if (val.indexOf('light') !== -1) return 'light';
    }
    // 2. 兜底：跟随系统
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'light';
  }

  function applyTheme(theme) {
    var isDark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', isDark);
  }

  function syncTheme() {
    applyTheme(detectSongloftTheme());
  }

  // 初始化时立即应用，避免闪白
  syncTheme();

  // 监听其他标签页中 localStorage 的变化（用户在设置中切换主题）
  window.addEventListener('storage', function (e) {
    if (e.key && /theme|appearance|settings/i.test(e.key)) syncTheme();
  });

  // 监听宿主通过 postMessage 下发的主题（若插件运行在 iframe 中）
  window.addEventListener('message', function (e) {
    var data = e.data;
    if (!data || typeof data !== 'object') return;
    var theme = data.theme || data.themeMode || (data.payload && data.payload.theme);
    if (theme === 'dark' || theme === 'light') applyTheme(theme);
  });

  // 监听系统主题变化（仅当未存储显式偏好时生效）
  if (window.matchMedia) {
    var mql = window.matchMedia('(prefers-color-scheme: dark)');
    if (mql.addEventListener) {
      mql.addEventListener('change', syncTheme);
    } else if (mql.addListener) {
      mql.addListener(syncTheme);
    }
  }
  // ===== 主题跟随结束 =====

  function getToken() {
    var auth = JSON.parse(localStorage.getItem('songloft-auth') || '{}');
    return auth.accessToken || '';
  }

  function apiUrl(path, params) {
    var url = BASE + path;
    var token = getToken();
    if (token) {
      url += (url.indexOf('?') === -1 ? '?' : '&') + 'access_token=' + encodeURIComponent(token);
    }
    if (params) {
      url += (url.indexOf('?') === -1 ? '?' : '&') + params;
    }
    return url;
  }

  function ajax(method, path, body, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, apiUrl(path), true);
    xhr.setRequestHeader('Accept', 'application/json');
    if (body) {
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify(body));
    } else {
      xhr.send();
    }
    xhr.onload = function () {
      try {
        callback(null, JSON.parse(xhr.responseText));
      } catch (e) {
        callback(e, null);
      }
    };
    xhr.onerror = function () {
      callback(new Error('Network error'), null);
    };
  }

  function showStatus(el, msg, isError) {
    el.innerHTML = '<div class="message ' + (isError ? 'error-message' : 'success-message') + '">' + msg + '</div>';
  }

  // --- 顶部导航标签切换 ---
  var navTabs = document.querySelectorAll('.nav-tab');
  var tabPages = document.querySelectorAll('.tab-page');

  function getActiveTab() {
    var active = document.querySelector('.nav-tab.active');
    return active ? active.getAttribute('data-tab') : 'home';
  }

  // 只切换 tab 的激活态，不做详情/搜索清理，供“返回上一页”精确还原视图用
  function applyTab(name) {
    navTabs.forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-tab') === name); });
    tabPages.forEach(function (p) {
      p.classList.toggle('active', p.getAttribute('data-page') === name);
    });
  }

  function switchTab(name) {
    applyTab(name);
    if (name !== 'home') hideSearchPage();
    if (name === 'rank') loadRankLists();
    if (name === 'hotsheet') loadHotSheetLists();
    if (name === 'thirdparty') switchToTpTab();
    if (name === 'home') {
      // 直接点导航回首页时，详情/搜索都是“丢弃”而不是“返回上一页”
      hideRankDetail(true);
      hideHotSheetDetail(true);
      homeShowMain();
      hideSearchPage();
      searchState.end = true;
      loadHomeData();
    }
  }
  navTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      switchTab(tab.getAttribute('data-tab'));
    });
  });

  // 宽屏（>750px）时把左侧导航移到顶部搜索栏右侧，窄屏保持左侧竖排。
  // 注意：跨断点时会真正移动节点（而非仅 CSS 定位），这样导航和搜索栏能在同一行
  // 且一起吸顶；navTabs 是 NodeList，移动节点不会丢失已绑定的事件。
  var sideRailEl = document.querySelector('.side-rail');
  var contentRootEl = document.querySelector('.content');
  var wideRailQuery = window.matchMedia('(min-width: 751px)');
  function applyRailPlacement() {
    if (!sideRailEl || !contentRootEl) return;
    var searchBarEl = document.getElementById('search-bar');
    if (wideRailQuery.matches) {
      if (searchBarEl && sideRailEl.parentNode !== searchBarEl) searchBarEl.appendChild(sideRailEl);
      document.body.classList.add('nav-in-topbar');
    } else {
      if (sideRailEl.parentNode !== document.body) document.body.insertBefore(sideRailEl, contentRootEl);
      document.body.classList.remove('nav-in-topbar');
    }
    // 导航移入/移出会改变搜索栏内容高度，重新同步吸顶偏移
    if (typeof syncSearchBarHeight === 'function') syncSearchBarHeight();
  }
  applyRailPlacement();
  if (wideRailQuery.addEventListener) {
    wideRailQuery.addEventListener('change', applyRailPlacement);
  } else if (wideRailQuery.addListener) {
    wideRailQuery.addListener(applyRailPlacement);
  }

  // 跳转到设置页
  window.goToSettings = function () {
    switchTab('settings');
  };

  // --- Load plugin list ---
  var pluginListEl = document.getElementById('plugin-list');
  var noPluginTip = document.getElementById('no-plugin-tip');
  // 更新首页无插件提示的显示状态
  function updateNoPluginTip(plugins) {
    if (!noPluginTip) return;
    var hasEnabled = (plugins || []).some(function (p) { return p.enabled !== false; });
    noPluginTip.style.display = hasEnabled ? 'none' : '';
  }
  function loadPluginList() {
    ajax('GET', '/plugins', null, function (err, data) {
      if (err || !data) {
        pluginListEl.innerHTML = '<div class="message error-message">加载插件列表失败</div>';
        return;
      }
      var plugins = data.plugins || [];
      window._allPlugins = plugins;
      updateNoPluginTip(plugins);
      renderPluginTable(plugins);
    });
  }

  function renderPluginTable(plugins) {
    if (!plugins || plugins.length === 0) {
      pluginListEl.innerHTML = '<div class="empty-state">暂无已安装的 MusicFree 插件，点击右上角「添加插件」安装。</div>';
      return;
    }
    var total = plugins.length;
    var html = '<div class="table-wrap"><table class="data-table plugins"><thead><tr><th>平台名称</th><th>版本</th><th>功能</th><th>状态</th><th></th></tr></thead><tbody>';
    plugins.forEach(function (p, idx) {
      var caps = p.capabilities || {};
      var features = [];
      if (caps.search) features.push('搜索');
      if (caps.getMediaSource) features.push('播放');
      if (caps.getLyric) features.push('歌词');
      if (caps.importMusicSheet) features.push('歌单导入');
      var featStr = features.join(', ') || '无';
      var enabled = p.enabled !== false;
      var safeUrl = escapeHtml(p.url);
      var toggle = '<label class="switch" title="' + (enabled ? '已启用' : '已停用') + '">' +
        '<input type="checkbox" ' + (enabled ? 'checked' : '') +
        ' onchange="togglePlugin(\'' + safeUrl + '\', this.checked)" />' +
        '<span class="switch-slider"></span></label>';
      // 排序按钮：调整插件优先级（影响搜索音源、平台标签、排行榜的先后顺序）
      // 用普通字符箭头而不是图标字体：插件排序按钮很小，字体缺失时也不会撑破布局
      var sortHtml = '<div class="plugin-sort">' +
        '<button type="button" class="plugin-sort-btn" title="上移"' + (idx === 0 ? ' disabled' : '') +
          ' onclick="movePlugin(\'' + safeUrl + '\',-1)">↑</button>' +
        '<button type="button" class="plugin-sort-btn" title="下移"' + (idx === total - 1 ? ' disabled' : '') +
          ' onclick="movePlugin(\'' + safeUrl + '\',1)">↓</button>' +
        '</div>';
      html += '<tr class="' + (enabled ? '' : 'row-disabled') + '">' +
        '<td><div class="plugin-name-cell">' + sortHtml +
          '<div class="plugin-name-text">' +
            '<div class="cell-title">' + escapeHtml(p.platform) + '</div>' +
            '<div class="cell-sub">v' + escapeHtml(p.version) + ' · ' + featStr + ' · ' + (enabled ? '已启用' : '已停用') + '</div>' +
          '</div></div></td>' +
        '<td>' + escapeHtml(p.version) + '</td>' +
        '<td>' + featStr + '</td>' +
        '<td>' + toggle + '</td>' +
        '<td class="col-op">' +
          (p.srcUrl ? '<button class="btn btn-small" onclick="updatePlugin(\'' + safeUrl + '\')" style="margin-right:4px">更新</button>' : '') +
          '<button class="btn btn-small btn-primary" onclick="openVarsModal(\'' + safeUrl + '\',\'' + escapeHtml(p.platform) + '\')" style="margin-right:4px">变量</button>' +
          '<button class="btn btn-small btn-danger" onclick="removePlugin(\'' + safeUrl + '\')">卸载</button>' +
        '</td></tr>';
    });
    html += '</tbody></table></div>';
    pluginListEl.innerHTML = html;
  }
  loadPluginList();

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // 根据歌曲 qualities 计算可用的最高音质标签
  function topQuality(qualities) {
    if (!qualities || typeof qualities !== 'object') return null;
    var order = [
      { key: 'super', label: 'Hi-Res' },
      { key: 'high', label: 'FLAC' },
      { key: 'standard', label: '320K' },
      { key: 'low', label: '128K' }
    ];
    for (var i = 0; i < order.length; i++) {
      var q = qualities[order[i].key];
      // 有效音质需存在且带有实际信息（url/hash/size 等）
      if (q && (typeof q === 'string' || Object.keys(q).length > 0)) {
        return order[i];
      }
    }
    return null;
  }

  window.removePlugin = function (url) {
    if (!confirm('确认卸载此插件？')) return;
    ajax('DELETE', '/plugins', { url: url }, function (err, data) {
      if (err || !data || !data.success) {
        showStatus(document.getElementById('plugin-list'), '卸载失败', true);
      } else {
        loadPluginList();
      }
    });
  };

  window.togglePlugin = function (url, enabled) {
    ajax('PUT', '/plugins', { url: url, enabled: enabled }, function (err, data) {
      if (err || !data || !data.success) {
        showStatus(document.getElementById('plugin-list'), '操作失败', true);
      }
      loadPluginList();
    });
  };

  // 串行保存插件顺序：保存期间再次点击只标记 dirty，等上一次完成后再提交最新顺序，
  // 既不会丢点击，也不会让请求乱序覆盖。
  var pluginSortSaving = false;
  var pluginSortDirty = false;
  function persistPluginOrder() {
    if (pluginSortSaving) { pluginSortDirty = true; return; }
    pluginSortSaving = true;
    pluginSortDirty = false;
    var urls = (window._allPlugins || []).map(function (p) { return p.url; });
    ajax('PUT', '/plugins/order', { urls: urls }, function (err, data) {
      pluginSortSaving = false;
      if (err || !data || !data.success) {
        showToast('排序保存失败', true);
        loadPluginList();
        return;
      }
      if (pluginSortDirty) persistPluginOrder();
    });
  }

  // 上移 / 下移：先本地重排立即反馈，再持久化；失败时重新拉取还原
  window.movePlugin = function (url, delta) {
    var plugins = (window._allPlugins || []).slice();
    var idx = -1;
    for (var i = 0; i < plugins.length; i++) {
      if (plugins[i].url === url) { idx = i; break; }
    }
    if (idx < 0) return;
    var target = idx + delta;
    if (target < 0 || target >= plugins.length) return;
    var tmp = plugins[idx];
    plugins[idx] = plugins[target];
    plugins[target] = tmp;
    window._allPlugins = plugins;
    renderPluginTable(plugins);
    persistPluginOrder();
  };

  window.updatePlugin = function (url) {
    ajax('PUT', '/plugins/update', { url: url }, function (err, data) {
      if (err || !data) {
        showToast('更新失败（网络错误）', true);
        return;
      }
      if (data.error) {
        showToast(data.error, true);
        return;
      }
      if (data.success) {
        showToast(data.platform + ' 已从 v' + data.oldVersion + ' 更新到 v' + data.newVersion);
        loadPluginList();
      }
    });
  };

  function showToast(msg, isError) {
    var el = document.createElement('div');
    el.className = 'toast-message' + (isError ? ' toast-error' : '');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () {
      el.classList.add('toast-fade');
      setTimeout(function () { el.remove(); }, 300);
    }, 2000);
  }


  // --- Settings: default quality ---
  var qualitySelect = document.getElementById('default-quality');
  var qualityStatus = document.getElementById('quality-status');
  var defaultQuality = 'standard';

  // --- Settings: host player takeover ---
  var hostTakeover = false;
  var takeoverCheckbox = document.getElementById('host-takeover');
  var takeoverStatus = document.getElementById('takeover-status');

  // --- Settings: 播放界面（插件播放条 / 宿主播放器）---
  var playerUISelect = document.getElementById('player-ui');
  var playerUIStatus = document.getElementById('player-ui-status');
  var playerUIActions = document.getElementById('player-ui-actions');
  var playerUI = 'plugin';
  // 首屏先用上次的设置兜底（/settings 返回后校准），避免刷新时按默认值闪一下
  try {
    var cachedPlayerUI = localStorage.getItem('mfplus_player_ui');
    if (cachedPlayerUI === 'host' || cachedPlayerUI === 'plugin') playerUI = cachedPlayerUI;
  } catch (e) { /* ignore */ }
  var hostPlayerCaps = { openPlayer: false, openQueue: false, playerBar: false };
  var hostUISupported = false;
  // 只有「宿主 SDK 已注入且明确不支持」才回退；SDK 尚未注入时不能判失败，
  // 否则页面刚加载（宿主注入晚于脚本）会误显示插件播放条，形成双条。
  var hostCapUnsupported = false;
  var hostCapRetry = 0;

  // 读取宿主能力：老宿主 getInfo 缺失时按不支持处理，自动回退插件播放条
  function readHostPlayerCaps(cb) {
    var sp = window.SongloftPlugin;
    if (!sp || !sp.host || typeof sp.host.getInfo !== 'function') {
      cb({});
      return;
    }
    try {
      Promise.resolve(sp.host.getInfo()).then(function (info) {
        cb((info && info.capabilities) || {});
      }).catch(function () { cb({}); });
    } catch (e) { cb({}); }
  }

  // capabilities 官方是字符串数组（如 ["player.openPlayer"]），兼容对象形态
  function hasHostCap(caps, key) {
    if (!caps) return false;
    if (Array.isArray(caps)) {
      return caps.indexOf(key) !== -1 || caps.indexOf(key.split('.')[0]) !== -1;
    }
    if (typeof caps === 'object') {
      if (caps[key] === true) return true;
      var parts = key.split('.');
      return caps[parts[0]] === true || !!(caps[parts[0]] && caps[parts[0]][parts[1]] === true);
    }
    return false;
  }

  function refreshHostPlayerCaps(cb) {
    readHostPlayerCaps(function (caps) {
      var sp = window.SongloftPlugin;
      // 宿主 SDK 尚未注入：保持「不算失败」，先按设置应用，稍后重试
      if (!sp || !sp.host) {
        applyPlayerUI();
        if (cb) cb();
        if (hostCapRetry < 5) {
          hostCapRetry++;
          setTimeout(function () { refreshHostPlayerCaps(cb); }, 700);
        }
        return;
      }
      hostCapRetry = 0;
      var spPlayer = sp.player;
      // 能力声明 + 方法真实存在双重校验
      hostPlayerCaps.openPlayer = hasHostCap(caps, 'player.openPlayer') && !!(spPlayer && typeof spPlayer.openPlayer === 'function');
      hostPlayerCaps.openQueue = hasHostCap(caps, 'player.openQueue') && !!(spPlayer && typeof spPlayer.openQueue === 'function');
      hostPlayerCaps.playerBar = hasHostCap(caps, 'player.playerBar');
      hostUISupported = hostPlayerCaps.openPlayer || hostPlayerCaps.openQueue;
      hostCapUnsupported = !hostUISupported;
      applyPlayerUI();
      if (cb) cb();
    });
  }

  // 「Songloft 播放器」模式下插件播放条恒隐藏：不能跟着宿主 current_song 走，
  // 否则切歌瞬间 current_song 为空会先亮出插件条，状态回来才消失（实测闪烁）。
  // 只有宿主明确不支持新接口时才回退显示插件条。
  function applyPlayerUI() {
    var useHost = playerUI === 'host' && !hostCapUnsupported;
    document.body.classList.toggle('host-player-ui', useHost);
    if (playerUIActions) playerUIActions.style.display = useHost ? 'flex' : 'none';
    if (playerUIStatus && playerUI === 'host' && hostCapUnsupported) {
      playerUIStatus.innerHTML = '<div class="message error-message">当前宿主不支持宿主播放器接口（需 2.26.0+），仍使用插件播放条</div>';
    }
  }

  // 宿主/CDN 把 static/songloft-ui.json 设成了
  // `Cache-Control: public, max-age=31536000, immutable`，浏览器会永久复用旧响应，
  // 改文件后宿主仍读缓存里的旧值。这里用 cache:'reload' 对同一 URL 重新拉一次，
  // 强制更新浏览器缓存条目，再刷新页面让宿主重新读取。
  function refreshPlayerBarCache() {
    var url = BASE + '/static/songloft-ui.json';
    try {
      return fetch(url, { cache: 'reload', credentials: 'same-origin' })
        .then(function (r) { return r.ok; })
        .catch(function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  // 进入插件页时校正浏览器里的声明缓存：
  // 声明被服务端标了 immutable，浏览器会一直复用旧响应，导致宿主读到旧值。
  // 缓存值和设置不一致时，强制重新拉取并重载一次宿主页面（sessionStorage 防循环）。
  function ensurePlayerBarCache() {
    var url = BASE + '/static/songloft-ui.json';
    var want = playerUI === 'host' ? 'host' : 'none';
    var flagKey = 'mfplus-playerbar-cache-fix';
    try {
      fetch(url, { credentials: 'same-origin' })
        .then(function (r) { return r.text(); })
        .then(function (txt) {
          var cur = 'none';
          try {
            var obj = JSON.parse(txt);
            cur = (obj && obj.ui && obj.ui.playerBar) || 'none';
          } catch (e) { /* 非 JSON（SPA 兜底页）按 none 处理 */ }
          if (cur === want) {
            try { sessionStorage.removeItem(flagKey); } catch (e) {}
            return;
          }
          return fetch(url, { cache: 'reload', credentials: 'same-origin' }).then(function () {
            var done = '';
            try { done = sessionStorage.getItem(flagKey) || ''; } catch (e) {}
            if (done === want) return;
            try { sessionStorage.setItem(flagKey, want); } catch (e) {}
            setTimeout(reloadHostPage, 200);
          });
        })
        .catch(function () { /* 忽略 */ });
    } catch (e) { /* 忽略 */ }
  }

  // 宿主会把 songloft-ui.json 的读取结果按插件版本永久缓存；
  // 插件 iframe 热更新不会刷新宿主的缓存，改设置后需要整页刷新一次。
  // 插件与宿主同源，iframe 内可以直接刷新顶层页面（宿主会持久化播放队列）。
  function reloadHostPage() {
    try {
      var w = window;
      while (w.parent && w.parent !== w) w = w.parent;
      if (w !== window && w.location) {
        w.location.reload();
        return true;
      }
    } catch (e) { /* 跨域或沙箱限制 */ }
    return false;
  }

  // 调宿主播放器 UI：能力由 getInfo 协商，调用失败给出提示而非静默
  function callHostPlayerUI(method, capsKey) {
    if (!hostPlayerCaps[capsKey]) {
      showToast('当前宿主不支持' + (method === 'openPlayer' ? '宿主播放器' : '宿主队列'), true);
      return;
    }
    var sp = window.SongloftPlugin;
    if (!sp || !sp.player || typeof sp.player[method] !== 'function') {
      showToast('宿主播放器接口不可用', true);
      return;
    }
    Promise.resolve(sp.player[method]()).catch(function (e) {
      showToast('打开失败：' + ((e && e.message) || '未知错误'), true);
    });
  }
  window.openHostFullPlayer = function () { callHostPlayerUI('openPlayer', 'openPlayer'); };
  window.openHostQueueUI = function () { callHostPlayerUI('openQueue', 'openQueue'); };

  // --- Settings: UI font scale ---
  var uiScaleRange = document.getElementById('ui-scale');
  var uiScaleValue = document.getElementById('ui-scale-value');
  var uiScaleStatus = document.getElementById('ui-scale-status');
  var uiScale = 1;

  // 将缩放系数写入 --ui-scale（CSS 中所有 font-size 均以该变量缩放）
  function applyUiScale(v) {
    var s = (typeof v === 'number' && isFinite(v)) ? Math.min(1.6, Math.max(0.6, v)) : 1;
    uiScale = s;
    document.documentElement.style.setProperty('--ui-scale', String(s));
    if (uiScaleRange) uiScaleRange.value = String(s);
    if (uiScaleValue) uiScaleValue.textContent = Math.round(s * 100) + '%';
    // 字号变化会改变搜索栏高度，重新同步吸顶偏移
    if (typeof syncSearchBarHeight === 'function') syncSearchBarHeight();
  }

  function loadSettings() {
    ajax('GET', '/settings', null, function (err, data) {
      // 无论成功失败都要解除首屏隐藏，否则拿不到设置时播放条永久不显示
      document.documentElement.classList.remove('player-ui-pending');
      if (err || !data) { applyPlayerUI(); return; }
      defaultQuality = data.defaultQuality || 'standard';
      qualitySelect.value = defaultQuality;
      hostTakeover = data.hostTakeover === true;
      if (takeoverCheckbox) takeoverCheckbox.checked = hostTakeover;
      playerUI = data.playerUI === 'host' ? 'host' : 'plugin';
      try { localStorage.setItem('mfplus_player_ui', playerUI); } catch (e) { /* ignore */ }
      if (playerUISelect) playerUISelect.value = playerUI;
      // 先按设置立即应用一次（不等能力检测），再异步校准
      applyPlayerUI();
      refreshHostPlayerCaps(applyPlayerUI);
      applyUiScale(data.uiScale);
      syncHostStateOnLoad();
      ensurePlayerBarCache();
    });
  }

  if (playerUISelect) {
    playerUISelect.addEventListener('change', function () {
      var v = playerUISelect.value;
      ajax('PUT', '/settings', { playerUI: v }, function (err, data) {
        if (err || !data || !data.success) {
          playerUISelect.value = playerUI;
          if (playerUIStatus) playerUIStatus.innerHTML = '<div class="message error-message">保存失败</div>';
          setTimeout(function () { if (playerUIStatus) playerUIStatus.innerHTML = ''; }, 3000);
          return;
        }
        playerUI = data.playerUI === 'host' ? 'host' : 'plugin';
        playerUISelect.value = playerUI;
        refreshHostPlayerCaps(applyPlayerUI);
        if (playerUIStatus) {
          playerUIStatus.innerHTML = '<div class="message success-message">已保存，正在刷新页面让宿主重新读取播放器界面…</div>';
        }
        // 先刷新浏览器对声明的永久缓存，再整页重载让宿主重新读取
        refreshPlayerBarCache().then(function () {
          setTimeout(function () {
            if (!reloadHostPage() && playerUIStatus) {
              playerUIStatus.innerHTML = '<div class="message error-message">已保存，请手动刷新一次页面后生效</div>';
            }
          }, 200);
        });
      });
    });
  }

  qualitySelect.addEventListener('change', function () {
    var q = qualitySelect.value;
    ajax('PUT', '/settings', { defaultQuality: q }, function (err, data) {
      if (err || !data || !data.success) {
        qualityStatus.innerHTML = '<div class="message error-message">保存失败</div>';
        setTimeout(function () { qualityStatus.innerHTML = ''; }, 3000);
        return;
      }
      defaultQuality = q;
      qualityStatus.innerHTML = '<div class="message success-message">默认音质已保存为 ' + q + '</div>';
      setTimeout(function () { qualityStatus.innerHTML = ''; }, 3000);
    });
  });

  if (takeoverCheckbox) {
    takeoverCheckbox.addEventListener('change', function () {
      var on = takeoverCheckbox.checked;
      ajax('PUT', '/settings', { hostTakeover: on }, function (err, data) {
        if (err || !data || !data.success) {
          takeoverCheckbox.checked = !on;
          takeoverStatus.innerHTML = '<div class="message error-message">保存失败</div>';
          setTimeout(function () { takeoverStatus.innerHTML = ''; }, 3000);
          return;
        }
        hostTakeover = data.hostTakeover === true;
        takeoverCheckbox.checked = hostTakeover;
        takeoverStatus.innerHTML = '<div class="message success-message">宿主播放器接管已' + (hostTakeover ? '开启' : '关闭') + '</div>';
        setTimeout(function () { takeoverStatus.innerHTML = ''; }, 3000);
        if (!hostTakeover) deactivateHostSync();
      });
    });
  }

  if (uiScaleRange) {
    uiScaleRange.addEventListener('input', function () {
      applyUiScale(parseFloat(uiScaleRange.value));
    });
    uiScaleRange.addEventListener('change', function () {
      var s = parseFloat(uiScaleRange.value);
      applyUiScale(s);
      ajax('PUT', '/settings', { uiScale: s }, function (err, data) {
        if (err || !data || !data.success) {
          uiScaleStatus.innerHTML = '<div class="message error-message">保存失败</div>';
          setTimeout(function () { uiScaleStatus.innerHTML = ''; }, 3000);
          return;
        }
        applyUiScale(data.uiScale);
        uiScaleStatus.innerHTML = '<div class="message success-message">界面字号已保存为 ' + Math.round(data.uiScale * 100) + '%</div>';
        setTimeout(function () { uiScaleStatus.innerHTML = ''; }, 3000);
      });
    });
  }

  // 页面加载时加载设置
  loadSettings();
  // 兜底：/settings 长时间无响应时也要解除首屏隐藏，避免播放条永久不显示
  setTimeout(function () {
    document.documentElement.classList.remove('player-ui-pending');
  }, 5000);

  // 设置 tab 显示时刷新设置
  document.querySelector('[data-tab="settings"]').addEventListener('click', function () {
    loadSettings();
    loadExternalEndpoint();
  });

  // --- 外部搜索接口地址 ---
  function loadExternalEndpoint() {
    var endpointInput = document.getElementById('external-endpoint');
    var methodEl = document.getElementById('external-method');
    var statusEl = document.getElementById('external-status');
    if (!endpointInput) return;
    ajax('GET', '/external/endpoint', null, function (err, data) {
      if (err || !data) {
        endpointInput.value = '加载失败';
        return;
      }
      endpointInput.value = data.endpoint || '';
      if (methodEl && data.method) methodEl.textContent = data.method;
    });
  }
  loadExternalEndpoint();

  window.copyExternalEndpoint = function () {
    var input = document.getElementById('external-endpoint');
    var statusEl = document.getElementById('external-status');
    if (!input || !input.value) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(function () {
        showStatus(statusEl, '已复制到剪贴板', false);
        setTimeout(function () { statusEl.innerHTML = ''; }, 2000);
      }, function () {
        input.select();
        showStatus(statusEl, '请按 Ctrl+C 复制', false);
      });
    } else {
      input.select();
      try { document.execCommand('copy'); showStatus(statusEl, '已复制到剪贴板', false); }
      catch (e) { showStatus(statusEl, '请按 Ctrl+C 复制', false); }
      setTimeout(function () { statusEl.innerHTML = ''; }, 2000);
    }
  };

  // --- Add plugin（弹窗：URL + 本地文件上传） ---
  var addPluginStatus = document.getElementById('add-plugin-status');
  var selectedFile = null;

  window.openAddPluginModal = function () {
    document.getElementById('add-plugin-modal').style.display = 'flex';
    document.getElementById('plugin-url-input').value = '';
    document.getElementById('plugin-file-name').textContent = '';
    document.getElementById('plugin-upload-btn').style.display = 'none';
    document.getElementById('plugin-file-input').value = '';
    selectedFile = null;
    if (addPluginStatus) addPluginStatus.innerHTML = '';
  };

  window.closeAddPluginModal = function () {
    document.getElementById('add-plugin-modal').style.display = 'none';
  };

  document.getElementById('add-plugin-modal').addEventListener('click', function (e) {
    if (e.target === this) closeAddPluginModal();
  });

  // URL 安装
  function installPlugin(url, force) {
    var btn = document.getElementById('plugin-url-btn');
    btn.disabled = true;
    showStatus(addPluginStatus, '正在安装...', false);
    ajax('POST', '/plugins', { url: url, force: force === true }, function (err, data) {
      btn.disabled = false;
      if (err || !data) {
        showStatus(addPluginStatus, '添加失败（网络错误）', true);
        return;
      }
      if (data.useForce) {
        if (confirm('该插件已安装，是否覆盖更新？')) {
          installPlugin(url, true);
        } else {
          showStatus(addPluginStatus, '已取消', true);
        }
        return;
      }
      if (!data.success) {
        showStatus(addPluginStatus, data.error || '添加失败', true);
        return;
      }
      showStatus(addPluginStatus, '插件 ' + data.platform + ' v' + data.version + ' 安装成功！');
      document.getElementById('plugin-url-input').value = '';
      loadPluginList();
    });
  }

  window.installFromUrl = function () {
    var input = document.getElementById('plugin-url-input');
    var url = (input.value || '').trim();
    if (!url) {
      showStatus(addPluginStatus, '请输入插件 URL', true);
      return;
    }
    installPlugin(url, false);
  };

  document.getElementById('plugin-url-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') installFromUrl();
  });

  // 文件上传：点击选择
  var dropZone = document.getElementById('plugin-drop-zone');
  var fileInput = document.getElementById('plugin-file-input');
  var fileNameEl = document.getElementById('plugin-file-name');
  var uploadBtn = document.getElementById('plugin-upload-btn');

  dropZone.addEventListener('click', function () {
    fileInput.click();
  });

  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) {
      handleFile(fileInput.files[0]);
    }
  });

  // 拖拽支持
  dropZone.addEventListener('dragover', function (e) {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', function () {
    dropZone.classList.remove('dragover');
  });
  dropZone.addEventListener('drop', function (e) {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  function handleFile(file) {
    // 校验文件类型
    var name = file.name || '';
    if (!/\.js$/i.test(name) && file.type !== 'text/javascript') {
      showStatus(addPluginStatus, '请选择 .js 文件', true);
      return;
    }
    selectedFile = file;
    fileNameEl.textContent = name + ' (' + formatSize(file.size) + ')';
    uploadBtn.style.display = '';
    if (addPluginStatus) addPluginStatus.innerHTML = '';
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  // 从本地文件安装
  window.installFromFile = function () {
    if (!selectedFile) {
      showStatus(addPluginStatus, '请先选择文件', true);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var code = String(reader.result || '');
      if (!code) {
        showStatus(addPluginStatus, '文件内容为空', true);
        return;
      }
      uploadBtn.disabled = true;
      showStatus(addPluginStatus, '正在安装...', false);
      ajax('POST', '/plugins', { code: code, force: false }, function (err, data) {
        uploadBtn.disabled = false;
        if (err || !data) {
          showStatus(addPluginStatus, '添加失败（网络错误）', true);
          return;
        }
        if (data.useForce) {
          if (confirm('该插件已安装，是否覆盖更新？')) {
            // 覆盖更新
            uploadBtn.disabled = true;
            showStatus(addPluginStatus, '正在安装...', false);
            ajax('POST', '/plugins', { code: code, force: true }, function (e2, d2) {
              uploadBtn.disabled = false;
              if (e2 || !d2 || !d2.success) {
                showStatus(addPluginStatus, (d2 && d2.error) || '添加失败', true);
                return;
              }
              showStatus(addPluginStatus, '插件 ' + d2.platform + ' v' + d2.version + ' 安装成功！');
              selectedFile = null;
              fileNameEl.textContent = '';
              uploadBtn.style.display = 'none';
              fileInput.value = '';
              loadPluginList();
            });
          } else {
            showStatus(addPluginStatus, '已取消', true);
          }
          return;
        }
        if (!data.success) {
          showStatus(addPluginStatus, data.error || '添加失败', true);
          return;
        }
        showStatus(addPluginStatus, '插件 ' + data.platform + ' v' + data.version + ' 安装成功！');
        selectedFile = null;
        fileNameEl.textContent = '';
        uploadBtn.style.display = 'none';
        fileInput.value = '';
        loadPluginList();
      });
    };
    reader.onerror = function () {
      showStatus(addPluginStatus, '读取文件失败', true);
    };
    reader.readAsText(selectedFile);
  };

  // --- Hot songs (cached, 5min TTL) ---
  var hotSongsEl = document.getElementById('hot-songs');
  var hotSongsGrid = document.getElementById('hot-songs-grid');
  var searchBackBtn = document.getElementById('search-back-btn');
  var searchResultsWrap = document.getElementById('search-results-wrap');

  // 搜索页进入/退出：进入时锁定页面高度，只让结果列表内部滚动
  function showSearchPage() {
    if (searchResultsWrap) searchResultsWrap.style.display = '';
    document.body.classList.add('searching');
  }
  function hideSearchPage() {
    if (searchResultsWrap) searchResultsWrap.style.display = 'none';
    document.body.classList.remove('searching');
  }
  var _hotCache = { songs: null, ts: 0 };

  function loadHotSongs(force) {
    // 旧版首页「热门歌曲」区块已由新版首页取代；保留函数以兼容旧引用。
    if (!hotSongsEl || !hotSongsGrid) return;
    if (!force && _hotCache.songs && Date.now() - _hotCache.ts < 300000) {
      hotSongsGrid.innerHTML = _hotCache.html;
      window._hotSongs = _hotCache.songs;
      hotSongsEl.style.display = _hotCache.songs.length ? '' : 'none';
      return;
    }
    hotSongsGrid.innerHTML = '<div class="empty-state" style="padding:12px">加载中...</div>';
    hotSongsEl.style.display = '';
    ajax('GET', '/top-lists', null, function (err, data) {
      if (err || !data) {
        if (!_hotCache.songs) hotSongsEl.style.display = 'none';
        return;
      }
      var groups = data.groups || [];
      if (groups.length === 0 || !groups[0].items || groups[0].items.length === 0) {
        if (!_hotCache.songs) hotSongsEl.style.display = 'none';
        return;
      }
      var firstGroup = groups[0];
      var firstItem = firstGroup.items[0];
      var platform = firstGroup.platform;
      var id = firstItem.id;
      ajax('GET', '/top-list-detail?platform=' + encodeURIComponent(platform) + '&id=' + encodeURIComponent(id) + '&page=1&pageSize=50', null, function (err2, data2) {
        if (err2 || !data2) {
          if (!_hotCache.songs) hotSongsEl.style.display = 'none';
          return;
        }
        var songs = (data2.songs || []).slice(0, 20);
        if (songs.length === 0) {
          if (!_hotCache.songs) hotSongsEl.style.display = 'none';
          return;
        }
        var html = '';
        songs.forEach(function (item, i) {
          var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
          var cover = item.artwork || '';
          var coverHtml = cover
            ? '<img class="hot-song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" /><span class="song-cover-fallback" style="display:none">♫</span>'
            : '<span class="song-cover-fallback">♫</span>';
          html += '<div class="hot-song-item" onclick="searchHotSong(' + i + ')" title="点击搜索该歌曲">' +
            coverHtml +
            '<div class="hot-song-info">' +
              '<div class="hot-song-title">' + escapeHtml(item.title) + '</div>' +
              '<div class="hot-song-artist">' + escapeHtml(artist) + '</div>' +
            '</div>' +
            durationTag(item.duration) +
          '</div>';
        });
        _hotCache.songs = songs;
        _hotCache.html = html;
        _hotCache.ts = Date.now();
        hotSongsGrid.innerHTML = html;
        window._hotSongs = songs;
        hotSongsEl.style.display = '';
      });
    });
  }

  window.heroPlay = function () { searchHotSong(0); };

  window.searchHotSong = function (idx) {
    var songs = window._hotSongs;
    if (!songs || !songs[idx]) return;
    searchKeyword.value = songs[idx].title;
    startSearch();
  };

  searchBackBtn.addEventListener('click', function () {
    // 与参考项目 navigate(-1) 一致：从哪个 tab 发起搜索，返回就回到哪个 tab
    var origin = searchOriginTab;
    searchOriginTab = null;
    homeShowMain();
    hideSearchPage();
    searchState.end = true;
    if (origin && origin !== 'home') switchTab(origin);
  });

  // ===== 首页（参考 music_player_web 首页布局） =====
  // 区块顺序：最近搜索 → 热门搜索 → 快捷统计 → 热门歌单 → 排行榜 → 我的歌单 → 快速搜索。
  // 数据源全部走插件已有接口或宿主曲库接口，不依赖 Electron 专用 API。
  var homeContentEl = document.getElementById('home-content');
  var homeCollectionEl = document.getElementById('home-collection-detail');
  var homeCollectionTitle = document.getElementById('home-collection-title');
  var homeCollectionCount = document.getElementById('home-collection-count');
  var homeCollectionSongs = document.getElementById('home-collection-songs');
  var homeRecentEl = document.getElementById('home-recent');
  var homeRecentTags = document.getElementById('recent-tags');
  var homeHotEl = document.getElementById('home-hot');
  var homeHotSourceTag = document.getElementById('hot-source-tag');
  var homeHotGrid = document.getElementById('hot-keyword-grid');
  var homeHotEmpty = document.getElementById('hot-empty');
  var homeHotSheetsEl = document.getElementById('home-hot-sheets');
  var homeHotSheetsRow = document.getElementById('home-hot-sheets-row');
  var homeToplistEl = document.getElementById('home-toplist');
  var homeToplistRow = document.getElementById('home-toplist-row');
  var homeMySheetsEl = document.getElementById('home-my-sheets');
  var homeMySheetsRow = document.getElementById('home-my-sheets-row');
  var homeHeroSheetsCount = document.getElementById('hero-sheets-count');
  var homeHeroFavoriteCount = document.getElementById('hero-favorite-count');
  var homeHeroPluginCount = document.getElementById('hero-plugin-count');
  var homeHeroLocalCount = document.getElementById('hero-local-count');

  var HOME_RECENT_KEY = 'mfplus-recent-searches';
  var HOME_HOT_KEY = 'mfplus-hot-source';
  var HOME_RECENT_MAX = 12;
  var homeData = {
    stats: null,
    hotGroups: [],
    hotIndex: 0,
    hotCache: {},
    mySheets: [],
    topLoaded: false,
    hotSheetsLoaded: false
  };
  var _homeCollectionSongs = [];

  // 内联 onclick 需要全局入口
  window.switchTab = switchTab;

  function homeShowMain() {
    if (homeContentEl) homeContentEl.style.display = '';
    if (homeCollectionEl) homeCollectionEl.style.display = 'none';
  }

  function homeHideMain() {
    if (homeContentEl) homeContentEl.style.display = 'none';
    if (homeCollectionEl) homeCollectionEl.style.display = 'none';
  }

  // ---- 最近搜索（localStorage） ----
  function readHomeRecent() {
    try {
      var raw = localStorage.getItem(HOME_RECENT_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string' && x; }) : [];
    } catch (e) { return []; }
  }

  function writeHomeRecent(list) {
    try { localStorage.setItem(HOME_RECENT_KEY, JSON.stringify(list.slice(0, HOME_RECENT_MAX))); } catch (e) { /* ignore */ }
  }

  function renderHomeRecent() {
    if (!homeRecentEl || !homeRecentTags) return;
    var list = readHomeRecent();
    if (list.length === 0) {
      homeRecentEl.style.display = 'none';
      homeRecentTags.innerHTML = '';
      return;
    }
    homeRecentEl.style.display = '';
    var html = '';
    list.forEach(function (kw) {
      html += '<button class="search-tag" type="button" data-kw="' + escapeHtml(kw) + '">' + escapeHtml(kw) + '</button>';
    });
    homeRecentTags.innerHTML = html;
    Array.from(homeRecentTags.children).forEach(function (btn) {
      btn.addEventListener('click', function () {
        window.homeSearchKeyword(btn.getAttribute('data-kw') || '');
      });
    });
  }

  function pushHomeSearchHistory(q) {
    var kw = String(q || '').trim();
    if (!kw) return;
    var list = readHomeRecent().filter(function (x) { return x !== kw; });
    list.unshift(kw);
    writeHomeRecent(list);
    renderHomeRecent();
  }

  window.homeClearRecentSearches = function () {
    writeHomeRecent([]);
    renderHomeRecent();
  };

  window.homeSearchKeyword = function (kw) {
    if (!kw) return;
    if (searchKeyword) searchKeyword.value = kw;
    searchState.quickType = '';
    startSearch('music');
  };

  // ---- 快捷统计 ----
  function homeLoadStats() {
    ajax('GET', '/home-stats', null, function (err, data) {
      if (err || !data) return;
      homeData.stats = data;
      if (homeHeroSheetsCount) homeHeroSheetsCount.textContent = Number(data.playlists) || 0;
      if (homeHeroFavoriteCount) homeHeroFavoriteCount.textContent = Number(data.favorites) || 0;
      if (homeHeroLocalCount) homeHeroLocalCount.textContent = Number(data.local) || 0;
      var enabledPlugins = (window._allPlugins || []).filter(function (p) { return p.enabled !== false; });
      if (homeHeroPluginCount) {
        homeHeroPluginCount.textContent = enabledPlugins.length || Number(data.plugins) || 0;
      }
    });
  }

  // ---- 歌单/榜单卡片 ----
  function homeItemExtra(item) {
    var extra = [];
    for (var k in item) {
      if (['id', 'title', 'description', 'coverImg', 'artwork', 'platform', 'author'].indexOf(k) === -1) {
        extra.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(item[k])));
      }
    }
    return extra.join('&');
  }

  function homeCardHtml(opts) {
    var cover = opts.cover || '';
    var title = escapeHtml(opts.title || '未知');
    var desc = escapeHtml(opts.desc || '');
    var icon = opts.icon || 'queue_music';
    var attrs = opts.attrs || '';
    var coverHtml = cover
      ? '<img class="rank-card-cover" src="' + escapeHtml(cover) + '" alt="' + title + '" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
        '<div class="rank-card-cover rank-card-cover-fallback" style="display:none"><span class="material-symbols-outlined">' + icon + '</span></div>'
      : '<div class="rank-card-cover rank-card-cover-fallback"><span class="material-symbols-outlined">' + icon + '</span></div>';
    return '<div class="h-scroll-item"><div class="rank-card" ' + attrs + '>' +
      coverHtml +
      '<div class="rank-card-body"><h3>' + title + '</h3><p>' + desc + '</p></div></div></div>';
  }

  // ---- 热门歌单 ----
  function homeLoadHotSheets() {
    if (!homeHotSheetsEl || !homeHotSheetsRow) return;
    homeData.hotSheetsLoaded = true;
    ajax('GET', '/recommend-sheets', null, function (err, data) {
      var groups = (!err && data && data.groups) ? data.groups : [];
      var items = [];
      for (var i = 0; i < groups.length && items.length < 10; i++) {
        var g = groups[i];
        (g.items || []).some(function (item) {
          items.push(item);
          return items.length >= 10;
        });
      }
      if (items.length === 0) {
        homeHotSheetsEl.style.display = 'none';
        homeHotSheetsRow.innerHTML = '';
        return;
      }
      homeHotSheetsEl.style.display = '';
      var html = '';
      items.forEach(function (item) {
        var attrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
          ' data-id="' + escapeHtml(item.id || '') + '"' +
          ' data-title="' + escapeHtml(item.title || '') + '"' +
          ' data-extra="' + escapeHtml(homeItemExtra(item)) + '"' +
          ' onclick="openHotSheet(this)"';
        html += homeCardHtml({
          cover: item.coverImg || item.artwork || '',
          title: item.title || '未知歌单',
          desc: item.description || '',
          icon: 'queue_music',
          attrs: attrs
        });
      });
      homeHotSheetsRow.innerHTML = html;
    });
  }

  // ---- 排行榜 ----
  function homeRenderToplist(groups) {
    if (!homeToplistEl || !homeToplistRow) return;
    var items = [];
    groups.forEach(function (g) {
      (g.items || []).forEach(function (item) {
        if (items.length < 8) items.push(item);
      });
    });
    if (items.length === 0) {
      homeToplistEl.style.display = 'none';
      homeToplistRow.innerHTML = '';
      return;
    }
    homeToplistEl.style.display = '';
    var html = '';
    items.forEach(function (item) {
      var attrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
        ' data-id="' + escapeHtml(item.id || '') + '"' +
        ' data-title="' + escapeHtml(item.title || '') + '"' +
        ' data-extra="' + escapeHtml(homeItemExtra(item)) + '"' +
        ' onclick="openTopList(this)"';
      html += homeCardHtml({
        cover: item.coverImg || item.artwork || '',
        title: item.title || '未知榜单',
        desc: item.description || '',
        icon: 'leaderboard',
        attrs: attrs
      });
    });
    homeToplistRow.innerHTML = html;
  }

  // ---- 热门搜索（复用排行榜数据，不依赖外部代理） ----
  function homeHotKey(group) {
    return String(group.platform || '') + '|' + String(group.title || '');
  }

  function homeRenderHotSource() {
    if (!homeHotSourceTag) return;
    var g = homeData.hotGroups[homeData.hotIndex];
    homeHotSourceTag.textContent = g ? (g.title || g.platform || '榜单') : '加载中';
  }

  function homeRenderHotTracks(songs) {
    if (!homeHotGrid || !homeHotEmpty) return;
    if (!songs || songs.length === 0) {
      homeHotGrid.innerHTML = '';
      homeHotEmpty.style.display = '';
      homeHotEmpty.textContent = '热搜数据加载失败或为空';
      return;
    }
    homeHotEmpty.style.display = 'none';
    var html = '';
    songs.forEach(function (item, idx) {
      var title = item.title || item.name || '';
      html += '<button class="hot-keyword-card" type="button" data-title="' + escapeHtml(title) + '">' +
        '<span class="hot-rank' + (idx < 3 ? ' top' : '') + '">' + (idx + 1) + '</span>' +
        '<span class="hot-keyword">' + escapeHtml(title) + '</span>' +
        '<span class="material-symbols-outlined hot-icon">search</span></button>';
    });
    homeHotGrid.innerHTML = html;
    Array.from(homeHotGrid.children).forEach(function (btn) {
      btn.addEventListener('click', function () {
        window.homeSearchKeyword(btn.getAttribute('data-title') || '');
      });
    });
  }

  function homeLoadHotTracks(index) {
    if (!homeHotEl) return;
    var group = homeData.hotGroups[index];
    if (!group) { homeHotEl.style.display = 'none'; return; }
    var item = (group.items || [])[0];
    if (!item) {
      homeHotEl.style.display = '';
      homeRenderHotTracks([]);
      return;
    }
    homeHotEl.style.display = '';
    var cacheKey = homeHotKey(group) + '|' + String(item.id || '');
    if (homeData.hotCache[cacheKey]) {
      homeRenderHotTracks(homeData.hotCache[cacheKey]);
      return;
    }
    if (homeHotGrid) homeHotGrid.innerHTML = '';
    if (homeHotEmpty) {
      homeHotEmpty.style.display = '';
      homeHotEmpty.textContent = '加载中…';
    }
    var params = 'platform=' + encodeURIComponent(group.platform || '') +
      '&id=' + encodeURIComponent(item.id || '') +
      '&page=1&pageSize=30';
    var extra = homeItemExtra(item);
    if (extra) params += '&' + extra;
    ajax('GET', '/top-list-detail?' + params, null, function (err, data) {
      if (index !== homeData.hotIndex) return;
      var songs = (!err && data && data.songs) ? data.songs.slice(0, 30) : [];
      homeData.hotCache[cacheKey] = songs;
      homeRenderHotTracks(songs);
    });
  }

  function homeInitHotSearch(groups) {
    homeData.hotGroups = (groups || []).filter(function (g) { return g && g.items && g.items.length; });
    if (!homeHotEl) return;
    if (homeData.hotGroups.length === 0) {
      homeHotEl.style.display = 'none';
      return;
    }
    homeHotEl.style.display = '';
    var saved = '';
    try { saved = localStorage.getItem(HOME_HOT_KEY) || ''; } catch (e) { /* ignore */ }
    var idx = 0;
    for (var i = 0; i < homeData.hotGroups.length; i++) {
      if (homeHotKey(homeData.hotGroups[i]) === saved) { idx = i; break; }
    }
    homeData.hotIndex = idx;
    homeRenderHotSource();
    homeLoadHotTracks(idx);
  }

  window.homeSwitchHotSource = function () {
    if (!homeData.hotGroups.length) return;
    homeData.hotIndex = (homeData.hotIndex + 1) % homeData.hotGroups.length;
    var g = homeData.hotGroups[homeData.hotIndex];
    try { localStorage.setItem(HOME_HOT_KEY, homeHotKey(g)); } catch (e) { /* ignore */ }
    homeRenderHotSource();
    homeLoadHotTracks(homeData.hotIndex);
  };

  function homeLoadTopLists() {
    homeData.topLoaded = true;
    ajax('GET', '/top-lists', null, function (err, data) {
      var groups = (!err && data && data.groups) ? data.groups : [];
      homeRenderToplist(groups);
      homeInitHotSearch(groups);
    });
  }

  // ---- 我的歌单 ----
  function homeLoadMySheets() {
    if (!homeMySheetsEl || !homeMySheetsRow) return;
    ajax('GET', '/home-playlists', null, function (err, data) {
      var list = (!err && data && data.playlists) ? data.playlists : [];
      homeData.mySheets = list;
      if (list.length === 0) {
        homeMySheetsEl.style.display = 'none';
        homeMySheetsRow.innerHTML = '';
        return;
      }
      homeMySheetsEl.style.display = '';
      var html = '';
      list.slice(0, 8).forEach(function (p) {
        html += homeCardHtml({
          cover: homeCoverUrl(p.cover_url),
          title: p.name || '未命名歌单',
          desc: p.description || (Number(p.song_count) || 0) + ' 首',
          icon: 'library_music',
          attrs: 'data-plid="' + escapeHtml(p.id) + '" data-plname="' + escapeHtml(p.name || '') + '" onclick="homeOpenPlaylistFromEl(this)"'
        });
      });
      homeMySheetsRow.innerHTML = html;
    });
  }

  window.homeOpenPlaylistFromEl = function (el) {
    if (!el) return;
    var id = el.getAttribute('data-plid');
    var name = el.getAttribute('data-plname') || '歌单';
    if (id) homeOpenPlaylist(id, name);
  };

  // ---- 歌单详情 / 本地音乐 ----
  function homeShowCollection(title, subtitle) {
    if (homeContentEl) homeContentEl.style.display = 'none';
    hideSearchPage();
    if (homeCollectionEl) homeCollectionEl.style.display = '';
    if (homeCollectionTitle) homeCollectionTitle.textContent = title || '';
    if (homeCollectionCount) homeCollectionCount.textContent = subtitle || '';
  }

  window.homeCloseCollection = function () {
    if (homeCollectionEl) homeCollectionEl.style.display = 'none';
    if (homeContentEl) homeContentEl.style.display = '';
    hideSearchPage();
  };

  // 宿主曲库封面通常走 /api/v1/songs/{id}/cover 认证接口，<img> 带不上
  // Authorization 头，需要把 access_token 拼进查询串。
  function homeCoverUrl(url) {
    var u = String(url || '');
    if (!u) return '';
    if (u.charAt(0) === '/' && u.indexOf('/api/') === 0) return songloftApiUrl(u);
    return u;
  }

  function homeSongCoverHtml(song) {
    var cover = homeCoverUrl(song.cover_url || song.artwork || '');
    if (cover) {
      return '<img class="home-song-cover" src="' + escapeHtml(cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline-flex\'" />' +
        '<span class="home-song-cover-fallback" style="display:none">♫</span>';
    }
    return '<span class="home-song-cover-fallback">♫</span>';
  }

  function homeRenderHostSongs(songs, title) {
    _homeCollectionSongs = Array.isArray(songs) ? songs : [];
    window._homeCollectionSongs = _homeCollectionSongs;
    if (homeCollectionTitle && title) homeCollectionTitle.textContent = title;
    if (homeCollectionCount) homeCollectionCount.textContent = _homeCollectionSongs.length + ' 首';
    if (!homeCollectionSongs) return;
    if (_homeCollectionSongs.length === 0) {
      homeCollectionSongs.innerHTML = '<div class="empty-state">暂无歌曲</div>';
      return;
    }
    var html = '<div class="music-list detail-song-list"><div class="music-list-items">' +
      '<div class="music-list-colhead">' +
        '<div class="col-index">#</div>' +
        '<div class="col-title">歌曲</div>' +
        '<div class="col-album">专辑</div>' +
        '<div class="col-duration">时长</div>' +
        '<div class="col-actions"></div>' +
      '</div>';
    _homeCollectionSongs.forEach(function (song, idx) {
      var artist = Array.isArray(song.artist) ? song.artist.join(', ') : (song.artist || '');
      var album = song.album || '-';
      var cover = homeCoverUrl(song.cover_url || song.artwork || '');
      var coverHtml = cover
        ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
        : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
      html += '<div class="music-list-item" data-idx="' + idx + '">' +
        '<div class="item-index">' + (idx + 1) + '</div>' +
        '<div class="item-cover">' + coverHtml + '</div>' +
        '<div class="item-info col-title"><div class="item-title">' + escapeHtml(song.title || '') + '</div>' +
        '<div class="item-artist">' + escapeHtml(artist) + '</div></div>' +
        '<div class="item-album col-album" title="' + escapeHtml(album) + '">' + escapeHtml(album) + '</div>' +
        '<div class="item-duration col-duration">' + searchDurationText(song.duration) + '</div>' +
        '<div class="item-actions col-actions"><button class="item-action-btn home-song-play" type="button" data-idx="' + idx + '" title="播放"><span class="material-symbols-outlined">play_arrow</span></button></div></div>';
    });
    html += '</div></div>';
    homeCollectionSongs.innerHTML = html;
    Array.from(homeCollectionSongs.querySelectorAll('.home-song-play')).forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        homePlayHostSong(Number(btn.getAttribute('data-idx')));
      });
    });
  }

  function homePlayHostSong(idx) {
    var song = _homeCollectionSongs[idx];
    if (!song) return;
    var sp = window.SongloftPlugin;
    if (sp && sp.player && typeof sp.player.play === 'function' && song.id != null) {
      Promise.resolve(sp.player.play(song.id)).catch(function () { homePlayHostSongAudio(song); });
      return;
    }
    homePlayHostSongAudio(song);
  }

  function homePlayHostSongAudio(song) {
    var url = song.url || '';
    if (!url && song.id != null) {
      url = songloftApiUrl('/api/v1/songs/' + song.id + '/stream');
    }
    if (!url) { showToast('该歌曲没有可播放地址', true); return; }
    // 曲库歌曲走内置 <audio>，先退出宿主接管态让播放条跟随本地播放
    deactivateHostSync();
    try {
      gpAudio.src = url;
      var p = gpAudio.play();
      if (p && p.catch) p.catch(function () { /* ignore */ });
    } catch (e) {
      showToast('播放失败', true);
    }
  }

  function homeOpenPlaylist(id, name) {
    homeShowCollection(name || '歌单', '');
    homeCollectionSongs.innerHTML = '<div class="empty-state">加载中...</div>';
    ajax('GET', '/home-playlist-songs?id=' + encodeURIComponent(id), null, function (err, data) {
      if (err || !data) {
        homeCollectionSongs.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      homeRenderHostSongs(data.songs || [], name || '歌单');
    });
  }

  // ---- 快捷统计卡片点击 ----
  window.homeHeroMySheets = function () {
    homeShowCollection('我的歌单', '');
    homeCollectionSongs.innerHTML = '<div class="empty-state">加载中...</div>';
    ajax('GET', '/home-playlists', null, function (err, data) {
      var list = (!err && data && data.playlists) ? data.playlists : [];
      if (homeCollectionCount) homeCollectionCount.textContent = list.length + ' 个歌单';
      if (list.length === 0) {
        homeCollectionSongs.innerHTML = '<div class="empty-state">还没有创建歌单</div>';
        return;
      }
      var html = '<div class="rank-grid home-collection-grid">';
      list.forEach(function (p) {
        var pcover = homeCoverUrl(p.cover_url);
        html += '<div class="rank-card" data-plid="' + escapeHtml(p.id) + '" data-plname="' + escapeHtml(p.name || '') + '">' +
          (pcover
            ? '<img class="rank-card-cover" src="' + escapeHtml(pcover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
              '<div class="rank-card-cover rank-card-cover-fallback" style="display:none"><span class="material-symbols-outlined">library_music</span></div>'
            : '<div class="rank-card-cover rank-card-cover-fallback"><span class="material-symbols-outlined">library_music</span></div>') +
          '<div class="rank-card-body"><h3>' + escapeHtml(p.name || '未命名歌单') + '</h3><p>' + escapeHtml(p.description || (Number(p.song_count) || 0) + ' 首') + '</p></div></div>';
      });
      html += '</div>';
      homeCollectionSongs.innerHTML = html;
      Array.from(homeCollectionSongs.querySelectorAll('.rank-card')).forEach(function (card) {
        card.addEventListener('click', function () {
          homeOpenPlaylist(card.getAttribute('data-plid'), card.getAttribute('data-plname') || '歌单');
        });
      });
    });
  };

  window.homeHeroFavorite = function () {
    var id = homeData.stats && homeData.stats.favoritesId;
    if (!id) {
      showToast('还没有收藏歌单', true);
      return;
    }
    homeOpenPlaylist(id, '我的收藏');
  };

  window.homeHeroPlugin = function () {
    switchTab('settings');
  };

  window.homeHeroLocal = function () {
    homeShowCollection('本地音乐', '');
    homeCollectionSongs.innerHTML = '<div class="empty-state">加载中...</div>';
    ajax('GET', '/home-local-songs', null, function (err, data) {
      if (err || !data) {
        homeCollectionSongs.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      homeRenderHostSongs(data.songs || [], '本地音乐');
    });
  };

  // ---- 快速搜索 ----
  window.homeQuickSearch = function (type) {
    var t = type === 'playlist' ? 'sheet' : (type || 'music');
    searchState.quickType = t;
    if (!searchKeyword.value.trim()) {
      // 与参考项目一致：无关键词时也进入搜索页并选中对应类型
      searchState.type = t;
      searchState.query = '';
      renderSearchTypeTabs();
      renderSearchQueryLine();
      var homePageEl = document.querySelector('.tab-page[data-page="home"]');
      if (homePageEl && !homePageEl.classList.contains('active')) {
        searchOriginTab = getActiveTab();
        switchTab('home');
      } else {
        searchOriginTab = 'home';
      }
      homeHideMain();
      showSearchPage();
      if (searchSourceTabs) searchSourceTabs.innerHTML = '';
      searchResults.innerHTML = '<div class="empty-state">请输入搜索关键词</div>';
      searchKeyword.focus();
      return;
    }
    startSearch(t);
  };

  // ---- 首页统一加载入口 ----
  function loadHomeData() {
    renderHomeRecent();
    homeLoadStats();
    homeLoadMySheets();
    if (!homeData.topLoaded) homeLoadTopLists();
    if (!homeData.hotSheetsLoaded) homeLoadHotSheets();
  }

  // --- Search with pagination ---
  var searchBtn = document.getElementById('search-btn');
  var searchKeyword = document.getElementById('search-keyword');
  var searchResults = document.getElementById('search-results');
  var searchLoader = document.getElementById('search-loader');
  var searchSourceTabs = document.getElementById('search-source-tabs');
  var searchTypeTabs = document.getElementById('search-type-tabs');
  var searchQueryLine = document.getElementById('search-query-line');

  // 平台标签栏吸顶时需要让出搜索栏的实际高度（随字号缩放 / 断点变化）
  function syncSearchBarHeight() {
    var sb = document.getElementById('search-bar');
    if (!sb) return;
    document.documentElement.style.setProperty('--search-bar-height', Math.round(sb.getBoundingClientRect().height) + 'px');
  }
  window.addEventListener('resize', syncSearchBarHeight);
  syncSearchBarHeight();

  var lastResults = [];
  var searchState = { query: '', platform: '', type: 'music', page: 1, loading: false, end: true, requestId: 0, quickType: '' };
  // 记录是从哪个 tab 发起搜索的，返回时回到上一页（参考项目的 navigate(-1)）
  var searchOriginTab = null;
  var searchSelectionMode = false;
  var searchSelected = {};
  var LOCAL_SEARCH_PLATFORM = '__local__';

  // 搜索类型：与参考项目搜索页一致（音乐 / 专辑 / 歌手 / 歌单）
  function renderSearchTypeTabs() {
    if (!searchTypeTabs) return;
    Array.from(searchTypeTabs.children).forEach(function (tab) {
      var type = tab.getAttribute('data-search-type');
      tab.classList.toggle('active', type === searchState.type);
    });
  }

  function searchTypeLabel(type) {
    return { music: '音乐', album: '专辑', artist: '歌手', sheet: '歌单' }[type] || '音乐';
  }

  function renderSearchQueryLine() {
    if (!searchQueryLine) return;
    if (!searchState.query) {
      searchQueryLine.textContent = '';
      return;
    }
    searchQueryLine.textContent = '搜索 “' + searchState.query + '” 的结果';
  }

  window.switchSearchType = function (type) {
    if (!type || type === searchState.type) return;
    searchState.type = type;
    searchState.quickType = '';
    renderSearchTypeTabs();
    if (searchKeyword.value.trim()) {
      startSearch(type);
    } else {
      searchResults.innerHTML = '<div class="empty-state">请输入搜索关键词</div>';
    }
  };

  if (searchTypeTabs) {
    Array.from(searchTypeTabs.children).forEach(function (tab) {
      tab.addEventListener('click', function () {
        window.switchSearchType(tab.getAttribute('data-search-type'));
      });
    });
  }

  function getSearchPlatforms(type) {
    var t = type || searchState.type || 'music';
    var seen = {};
    return (window._allPlugins || []).filter(function (p) {
      if (!(p.enabled !== false && p.capabilities && p.capabilities.search)) return false;
      // 与参考项目一致：插件声明了 supportedSearchType 且不含当前类型时不出现在音源里
      // （music 始终放行，兼容没声明该属性的老插件）
      var supported = p.supportedSearchType;
      if (t !== 'music' && supported && supported.length && supported.indexOf(t) === -1) return false;
      return true;
    }).map(function (p) {
      return p.platform;
    }).filter(function (platform) {
      if (!platform || seen[platform]) return false;
      seen[platform] = true;
      return true;
    });
  }

  function resetSearchForPlatform(platform) {
    searchState.requestId++;
    searchState.platform = platform;
    searchState.page = 1;
    searchState.loading = false;
    searchState.end = false;
    lastResults = [];
    searchSelectionMode = false;
    searchSelected = {};
    searchBtn.disabled = true;
    searchResults.innerHTML = '<div class="empty-state">搜索中...</div>';
    if (platform === LOCAL_SEARCH_PLATFORM) {
      runLocalSearch();
      return;
    }
    loadSearchPage();
  }

  function renderSearchSourceTabs(platforms) {
    if (!searchSourceTabs) return;
    var html = '';
    // 与参考项目一致：音乐类型下额外提供「本地」音源
    if (searchState.type === 'music') {
      html += '<span class="search-source-chip local" data-search-platform="' + LOCAL_SEARCH_PLATFORM + '" title="搜索本地音乐">' +
        '<span class="material-symbols-outlined">music_note</span>本地</span>';
    }
    platforms.forEach(function (platform) {
      var active = platform === searchState.platform;
      html += '<span class="search-source-chip' + (active ? ' active' : '') + '" data-search-platform="' + escapeHtml(platform) + '">' + escapeHtml(platform) + '</span>';
    });
    searchSourceTabs.innerHTML = html;
    Array.from(searchSourceTabs.children).forEach(function (chip) {
      chip.addEventListener('click', function () {
        var platform = chip.getAttribute('data-search-platform');
        if (platform === searchState.platform) return;
        var active = searchSourceTabs.querySelector('.search-source-chip.active');
        if (active) active.classList.remove('active');
        chip.classList.add('active');
        if (platform === LOCAL_SEARCH_PLATFORM) {
          runLocalSearch();
        } else {
          resetSearchForPlatform(platform);
        }
      });
    });
  }

  function markSearchSourceHasData(hasData) {
    if (!searchSourceTabs) return;
    var active = searchSourceTabs.querySelector('.search-source-chip.active');
    if (!active) return;
    if (hasData) active.classList.add('has-data');
    else active.classList.remove('has-data');
  }

  // 本地音乐搜索：直接取宿主本地曲库后按关键词过滤
  function runLocalSearch() {
    searchState.requestId++;
    var requestId = searchState.requestId;
    searchState.platform = LOCAL_SEARCH_PLATFORM;
    searchState.page = 1;
    searchState.loading = false;
    searchState.end = false;
    lastResults = [];
    searchSelectionMode = false;
    searchSelected = {};
    searchBtn.disabled = true;
    searchResults.innerHTML = '<div class="empty-state">搜索中...</div>';
    ajax('GET', '/home-local-songs', null, function (err, data) {
      if (requestId !== searchState.requestId) return;
      searchBtn.disabled = false;
      searchState.end = true;
      if (err || !data) {
        searchResults.innerHTML = '<div class="message error-message">搜索本地音乐失败</div>';
        markSearchSourceHasData(false);
        return;
      }
      var kw = String(searchState.query || '').trim().toLowerCase();
      var songs = (data.songs || []).filter(function (song) {
        if (!kw) return true;
        var title = String(song.title || '').toLowerCase();
        var artist = Array.isArray(song.artist) ? song.artist.join(' ') : String(song.artist || '');
        var album = String(song.album || '');
        return title.indexOf(kw) !== -1 || artist.toLowerCase().indexOf(kw) !== -1 || album.toLowerCase().indexOf(kw) !== -1;
      }).map(function (song) {
        return Object.assign({}, song, { platform: '本地', source: 'local' });
      });
      lastResults = songs;
      markSearchSourceHasData(songs.length > 0);
      if (songs.length === 0) {
        searchResults.innerHTML = '<div class="empty-state">未找到本地音乐</div>';
        return;
      }
      renderSearchMusicList();
    });
  }

  function songloftApiUrl(path) {
    var auth = JSON.parse(localStorage.getItem('songloft-auth') || '{}');
    var token = auth.accessToken || '';
    if (token) {
      path += (path.indexOf('?') === -1 ? '?' : '&') + 'access_token=' + encodeURIComponent(token);
    }
    return path;
  }

  // --- 歌单选择弹窗 ---
  var _pickerState = { idx: -1, rowId: '', playlistId: null };

  // 实际的导入逻辑（不弹窗）
  function normalizeDuration(d) {
    if (d == null) return 0;
    // 处理 "mm:ss" / "hh:mm:ss" 字符串格式
    if (typeof d === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(d.trim())) {
      var parts = d.trim().split(':').map(Number);
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    var n = parseFloat(d) || 0;
    if (n <= 0) return 0;
    if (n > 600) n = n / 1000;
    return Math.round(n);
  }

  function doImport(item, btn, playlistId, cb) {
    var duration = normalizeDuration(item.duration);
    var payload = [{
      title: item.title || '',
      artist: Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || ''),
      album: item.album || '',
      cover_url: item.artwork || '',
      url: '',
      duration: duration,
      dedup_key: item.id ? (item.platform + ':' + item.id) : '',
      plugin_entry_path: 'mfplus',
      source_data: JSON.stringify(item)
    }];
    ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
      var lyricText = '';
      if (!err && data && data.rawLrc) lyricText = data.rawLrc;
      payload[0].lyric = lyricText;
      var xhr = new XMLHttpRequest();
      xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        if (btn) { btn.disabled = false; btn.textContent = '导入'; }
        try {
          var r = JSON.parse(xhr.responseText);
          if (xhr.status === 201 && r.count > 0) {
            if (btn) { btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
            // 如果选择了歌单，添加歌曲到歌单
            if (playlistId && r.songs && r.songs.length > 0) {
              addSongsToPlaylist(playlistId, r.songs.map(function(s){return s.id;}));
            }
            if (cb) cb(null, r);
          } else {
            if (cb) cb(new Error('导入失败'), null);
          }
        } catch (e) { if (cb) cb(e, null); }
      };
      xhr.onerror = function () {
        if (btn) { btn.disabled = false; btn.textContent = '导入'; }
        if (cb) cb(new Error('Network error'), null);
      };
      xhr.send(JSON.stringify(payload));
    });
  }

  function addSongsToPlaylist(playlistId, songIds) {
    var xhr = new XMLHttpRequest();
    xhr.open('POST', songloftApiUrl('/api/v1/playlists/' + playlistId + '/songs'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ song_ids: songIds }));
  }

  window.importToSongloft = function (idx, rowId) {
    var fromRank = rowId && rowId.indexOf('rank-song-') === 0;
    var fromHs = rowId && rowId.indexOf('hs-song-') === 0;
    var item;
    if (fromRank) {
      item = window._rankSongs && window._rankSongs[idx] ? window._rankSongs[idx] : lastResults[idx];
    } else if (fromHs) {
      item = window._hsSongs && window._hsSongs[idx] ? window._hsSongs[idx] : lastResults[idx];
    } else {
      item = lastResults[idx] ? lastResults[idx] : (window._rankSongs && window._rankSongs[idx]);
    }
    if (!item) return;
    _pickerState.idx = idx;
    _pickerState.rowId = rowId;
    _pickerState.playlistId = null;

    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    // 获取歌单列表
    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  };

  function renderPlaylistList(playlists) {
    var listEl = document.getElementById('playlist-list');
    if (!playlists || playlists.length === 0) {
      listEl.innerHTML = '<div class="empty-state">暂无歌单</div>';
      return;
    }
    var html = '';
    html += '<label class="playlist-item selected" data-plid="">' +
      '<input type="radio" name="playlist-radio" value="" checked onchange="selectPlaylist(this.value)" />' +
      '<span class="pli-name" style="color:var(--text-sub)">不导入歌单</span></label>';
    playlists.forEach(function (pl) {
      html += '<label class="playlist-item" data-plid="' + pl.id + '">' +
        '<input type="radio" name="playlist-radio" value="' + pl.id + '" onchange="selectPlaylist(this.value)" />' +
        '<span class="pli-name">' + escapeHtml(pl.name || '未命名') + '</span>' +
        '<span class="pli-count">' + (pl.song_count || 0) + ' 首</span></label>';
    });
    html += '<label class="playlist-item" data-plid="new" style="border-top:1px solid var(--border);margin-top:4px;color:var(--primary)">' +
      '<input type="radio" name="playlist-radio" value="new" onchange="selectPlaylist(this.value)" />' +
      '<span class="pli-name">+ 创建新歌单</span></label>';
    listEl.innerHTML = html;
  }

  window.selectPlaylist = function (val) {
    _pickerState.playlistId = val || null;
    var items = document.querySelectorAll('#playlist-list .playlist-item');
    items.forEach(function (el) {
      el.classList.remove('selected');
      if (el.getAttribute('data-plid') === String(val)) {
        el.classList.add('selected');
      }
    });
    var nameArea = document.getElementById('playlist-new-name-area');
    if (val === 'new') {
      nameArea.style.display = '';
      document.getElementById('playlist-new-name').focus();
    } else {
      nameArea.style.display = 'none';
    }
  };

  window.confirmPlaylistImport = function () {
    var idx = _pickerState.idx;
    var rowId = _pickerState.rowId;
    var playlistId = _pickerState.playlistId;

    if (playlistId === 'new') {
      var name = document.getElementById('playlist-new-name').value.trim();
      if (!name) { alert('请输入歌单名称'); return; }
    }
    closePlaylistModal();

    var fromRank = rowId && rowId.indexOf('rank-song-') === 0;
    var fromHs = rowId && rowId.indexOf('hs-song-') === 0;
    var item;
    if (fromRank) {
      item = window._rankSongs && window._rankSongs[idx] ? window._rankSongs[idx] : lastResults[idx];
    } else if (fromHs) {
      item = window._hsSongs && window._hsSongs[idx] ? window._hsSongs[idx] : lastResults[idx];
    } else {
      item = lastResults[idx] ? lastResults[idx] : (window._rankSongs && window._rankSongs[idx]);
    }
    if (!item) return;
    var btn = rowId ? document.querySelector('#' + rowId + ' .btn-import') : null;

    if (playlistId === 'new') {
      btn.disabled = true;
      btn.textContent = '创建歌单...';
      var xhr = new XMLHttpRequest();
      xhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        try {
          var pl = JSON.parse(xhr.responseText);
          if (xhr.status === 201 && pl.id) {
            btn.textContent = '导入中...';
            doImport(item, btn, pl.id);
          } else {
            if (btn) { btn.disabled = false; btn.textContent = '导入'; }
          }
        } catch (e) {
          if (btn) { btn.disabled = false; btn.textContent = '导入'; }
        }
      };
      xhr.onerror = function () {
        if (btn) { btn.disabled = false; btn.textContent = '导入'; }
      };
      xhr.send(JSON.stringify({ name: name, type: 'normal' }));
    } else {
      if (btn) { btn.disabled = true; btn.textContent = '导入中...'; }
      doImport(item, btn, playlistId);
    }
  };

  window.closePlaylistModal = function () {
    document.getElementById('playlist-modal').style.display = 'none';
  };

  // 点击遮罩层关闭弹窗
  document.getElementById('playlist-modal').addEventListener('click', function (e) {
    if (e.target === this) closePlaylistModal();
  });

  // 时长小标签：数字秒或 "mm:ss" 字符串均兼容，无效/未知返回空串
  function durationTag(sec) {
    var s = Number(sec);
    if (!isFinite(s) || s <= 0) {
      if (typeof sec === 'string' && /^\d{1,2}:\d{1,2}(:\d{1,2})?$/.test(sec.trim())) {
        var parts = sec.trim().split(':').map(Number);
        s = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      } else return '';
    }
    s = Math.floor(s);
    var m = Math.floor(s / 60), r = s % 60;
    return '<span class="duration-tag">' + m + ':' + (r < 10 ? '0' : '') + r + '</span>';
  }

  function searchDurationText(sec) {
    var s = Number(sec);
    if (!isFinite(s) || s <= 0) {
      if (typeof sec === 'string' && /^\d{1,2}:\d{1,2}(:\d{1,2})?$/.test(sec.trim())) return sec.trim();
      return '';
    }
    s = Math.floor(s);
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function searchMusicRowHtml(item, idx) {
    var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
    var q = topQuality(item.qualities);
    var qTag = q ? '<span class="quality-badge quality-tag q-' + q.key + '">' + q.label + '</span>' : '';
    var cover = item.artwork || '';
    var coverHtml = cover
      ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
      : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
    var checked = !!searchSelected[idx];
    var indexHtml = searchSelectionMode
      ? '<div class="item-checkbox"><div class="checkbox-inner' + (checked ? ' checked' : '') + '">' +
          (checked ? '<span class="material-symbols-outlined">check</span>' : '') + '</div></div>'
      : '<div class="item-index">' + (idx + 1) + '</div>';
    var isLocalItem = item.type === 'local' || item.source === 'local';
    var actionsHtml = searchSelectionMode ? '' :
      '<div class="item-album col-album" title="' + escapeHtml(item.album || '') + '">' + escapeHtml(item.album || '-') + '</div>' +
      '<div class="item-platform col-platform">' + escapeHtml(item.platform || '-') + '</div>' +
      '<div class="item-source col-source" title="' + escapeHtml(item.source || '') + '">' + escapeHtml(item.source || '-') + '</div>' +
      '<div class="item-duration col-duration">' + searchDurationText(item.duration) + '</div>' +
      '<div class="item-actions col-actions">' +
        '<button class="item-action-btn" type="button" onclick="event.stopPropagation();playSong(' + idx + ')" title="播放">' +
          '<span class="material-symbols-outlined">play_arrow</span></button>' +
        (isLocalItem ? '' :
        '<button class="item-action-btn" type="button" onclick="event.stopPropagation();importToSongloft(' + idx + ',\'song-row-' + idx + '\')" title="导入到曲库">' +
          '<span class="material-symbols-outlined">add</span></button>') +
      '</div>';
    return '<div class="music-list-item' + (checked ? ' selected' : '') + '" id="song-row-' + idx + '" data-search-idx="' + idx + '" onclick="searchRowClick(event,' + idx + ')">' +
      indexHtml +
      '<div class="item-cover">' + coverHtml + '</div>' +
      '<div class="item-info col-title">' +
        '<div class="item-title">' + escapeHtml(item.title || '') + qTag + '</div>' +
        '<div class="item-artist">' + escapeHtml(artist) + '</div>' +
      '</div>' +
      actionsHtml +
    '</div>';
  }

  function searchMusicHeaderHtml() {
    var selectedCount = Object.keys(searchSelected).length;
    if (searchSelectionMode) {
      return '<div class="music-list-header selection-header">' +
        '<button class="batch-select-btn" type="button" onclick="searchToggleSelectionMode()">' +
          '<span class="material-symbols-outlined">close</span>取消</button>' +
        '<span class="music-count">已选 ' + selectedCount + ' 首</span>' +
        '<button class="batch-select-btn" type="button" onclick="searchToggleSelectAll()">' +
          '<span class="material-symbols-outlined">check</span>' + (selectedCount === lastResults.length ? '取消全选' : '全选') + '</button>' +
        (selectedCount > 0 ? '<button class="batch-add-btn" type="button" onclick="searchPlaySelected()">' +
          '<span class="material-symbols-outlined">play_arrow</span>播放</button>' : '') +
      '</div>';
    }
    return '<div class="music-list-header">' +
      '<button class="play-all-btn" type="button" onclick="searchPlayAll()">' +
        '<span class="material-symbols-outlined">play_arrow</span>播放全部</button>' +
      '<span class="music-count">共 ' + lastResults.length + ' 首</span>' +
      '<button class="batch-select-btn" type="button" onclick="searchToggleSelectionMode()">' +
        '<span class="material-symbols-outlined">check</span>批量选择</button>' +
    '</div>';
  }

  function searchMusicListHtml() {
    var rows = '';
    lastResults.forEach(function (item, idx) { rows += searchMusicRowHtml(item, idx); });
    return '<div class="music-list">' + searchMusicHeaderHtml() +
      '<div class="music-list-items">' +
        '<div class="music-list-colhead">' +
          '<div class="col-index">#</div>' +
          '<div class="col-title">歌曲</div>' +
          '<div class="col-album">专辑</div>' +
          '<div class="col-platform">来源</div>' +
          '<div class="col-source">平台</div>' +
          '<div class="col-duration">时长</div>' +
          '<div class="col-actions"></div>' +
        '</div>' + rows +
      '</div>' +
    '</div>';
  }

  function renderSearchMusicList() {
    if (!searchResults) return;
    searchResults.innerHTML = searchMusicListHtml();
  }

  window.searchToggleSelectionMode = function () {
    searchSelectionMode = !searchSelectionMode;
    if (!searchSelectionMode) searchSelected = {};
    renderSearchMusicList();
  };

  window.searchToggleSelectAll = function () {
    var allSelected = Object.keys(searchSelected).length === lastResults.length;
    searchSelected = {};
    if (!allSelected) {
      lastResults.forEach(function (item, idx) { searchSelected[idx] = true; });
    }
    renderSearchMusicList();
  };

  window.searchRowClick = function (e, idx) {
    if (e) e.stopPropagation();
    if (searchSelectionMode) {
      if (searchSelected[idx]) delete searchSelected[idx];
      else searchSelected[idx] = true;
      renderSearchMusicList();
      return;
    }
    window.playSong(idx);
  };

  window.searchPlayAll = function () {
    if (lastResults.length > 0) window.playSong(0);
  };

  window.searchPlaySelected = function () {
    var idxs = Object.keys(searchSelected).map(Number).sort(function (a, b) { return a - b; });
    if (idxs.length > 0) window.playSong(idxs[0]);
  };

  function searchSheetCardHtml(item, type) {
    var cover = item.artwork || item.coverImg || '';
    var title = escapeHtml(item.title || '未知');
    var desc = escapeHtml(item.author || item.description || '');
    var platform = escapeHtml(item.platform || '');
    var id = escapeHtml(item.id || '');
    var extra = homeItemExtra(item);
    var click = type === 'sheet' ? 'openHotSheet(this)' : 'searchOpenAlbum(this)';
    var icon = type === 'sheet' ? 'queue_music' : 'album';
    var coverHtml = cover
      ? '<img class="music-sheetlike-cover" src="' + escapeHtml(cover) + '" alt="' + title + '" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
        '<div class="music-sheetlike-cover music-sheetlike-fallback" style="display:none"><span class="material-symbols-outlined">' + icon + '</span></div>'
      : '<div class="music-sheetlike-cover music-sheetlike-fallback"><span class="material-symbols-outlined">' + icon + '</span></div>';
    return '<div class="music-sheetlike-item" onclick="' + click + '"' +
      ' data-platform="' + platform + '" data-id="' + id + '" data-title="' + title + '"' +
      ' data-extra="' + escapeHtml(extra) + '">' +
      coverHtml +
      '<div class="music-sheetlike-info">' +
        '<div class="music-sheetlike-title">' + title + '</div>' +
        (desc ? '<div class="music-sheetlike-desc">' + desc + '</div>' : '') +
      '</div>' +
    '</div>';
  }

  function searchArtistRowHtml(item) {
    var name = escapeHtml(item.name || item.title || item.artist || '未知歌手');
    var avatar = item.avatar || item.artwork || '';
    var desc = item.description || (item.worksNum ? item.worksNum + ' 首' : '');
    if (Array.isArray(desc)) desc = desc.join(', ');
    var avatarHtml = avatar
      ? '<img src="' + escapeHtml(avatar) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
        '<span class="search-artist-avatar-fallback" style="display:none"><span class="material-symbols-outlined">person</span></span>'
      : '<span class="search-artist-avatar-fallback"><span class="material-symbols-outlined">person</span></span>';
    return '<div class="search-artist-item" onclick="searchOpenArtist(this)" data-name="' + name + '">' +
      '<div class="search-artist-avatar">' + avatarHtml + '</div>' +
      '<div class="search-artist-info">' +
        '<div class="search-artist-name">' + name + '</div>' +
        (desc ? '<div class="search-artist-desc">' + escapeHtml(desc) + '</div>' : '') +
      '</div>' +
    '</div>';
  }

  // 专辑没有独立详情接口：点击后以专辑名继续搜索单曲。
  window.searchOpenAlbum = function (el) {
    var title = el && el.getAttribute('data-title');
    if (!title) return;
    showToast('按专辑名搜索歌曲');
    window.homeSearchKeyword(title);
  };

  // 歌手没有独立详情接口：点击后以歌手名继续搜索单曲。
  window.searchOpenArtist = function (el) {
    var name = el && el.getAttribute('data-name');
    if (!name) return;
    showToast('按歌手名搜索歌曲');
    window.homeSearchKeyword(name);
  };

  function loadSearchPage() {
    if (searchState.loading || searchState.end) return;
    searchState.loading = true;

    var requestId = searchState.requestId;
    var requestedPage = searchState.page;
    // 首次加载时结果区已有「搜索中...」提示，仅翻页加载才显示底部「加载更多...」，避免两个提示叠在一起
    searchLoader.style.display = requestedPage === 1 ? 'none' : '';
    var platformParam = searchState.platform ? '&platform=' + encodeURIComponent(searchState.platform) : '';

    // URL 中拼接 type 参数
    var url = '/search?q=' + encodeURIComponent(searchState.query) + '&page=' + requestedPage + '&type=' + searchState.type + platformParam;

    ajax('GET', url, null, function (err, data) {
      if (requestId !== searchState.requestId) return;
      searchState.loading = false;
      searchLoader.style.display = 'none';
      if (err || !data) {
        if (requestedPage === 1) { searchResults.innerHTML = '<div class="message error-message">搜索失败</div>'; searchBtn.disabled = false; }
        return;
      }
      var items = data.data || [];
      if (items.length === 0) {
        searchState.end = true;
        markSearchSourceHasData(false);
        if (requestedPage === 1) {
          searchResults.innerHTML = '<div class="empty-state">未找到相关结果</div>';
          searchBtn.disabled = false;
        }
        return;
      }
      if (requestedPage === 1) searchBtn.disabled = false;
      markSearchSourceHasData(true);

      Array.prototype.push.apply(lastResults, items);

      // 根据搜索类型决定渲染方式：音乐走参考项目的 MusicList 布局，
      // 专辑 / 歌单走卡片网格，歌手走头像列表。
      if (searchState.type === 'music') {
        renderSearchMusicList();
      } else if (searchState.type === 'sheet' || searchState.type === 'album') {
        if (requestedPage === 1) {
          searchResults.innerHTML = '<div class="music-sheetlike-list" id="search-sheet-grid"></div>';
        }
        var grid = document.getElementById('search-sheet-grid');
        if (grid) {
          var gridHtml = '';
          items.forEach(function (item) { gridHtml += searchSheetCardHtml(item, searchState.type); });
          grid.insertAdjacentHTML('beforeend', gridHtml);
        }
      } else if (searchState.type === 'artist') {
        if (requestedPage === 1) {
          searchResults.innerHTML = '<div class="search-artist-list" id="search-artist-list"></div>';
        }
        var artistList = document.getElementById('search-artist-list');
        if (artistList) {
          var artistHtml = '';
          items.forEach(function (item) { artistHtml += searchArtistRowHtml(item); });
          artistList.insertAdjacentHTML('beforeend', artistHtml);
        }
      } else {
        // 未知类型：插件返回结构不统一，用通用卡片展示，点击后按名称继续搜单曲。
        if (requestedPage === 1) {
          searchResults.innerHTML = '<div class="rank-grid" id="search-generic-grid"></div>';
        }
        var genericGrid = document.getElementById('search-generic-grid');
        if (genericGrid) {
          var genericHtml = '';
          items.forEach(function (item) {
            var name = item.title || item.name || '未知';
            var safeName = escapeHtml(name);
            var desc = item.description || item.artist || item.author || '';
            if (Array.isArray(desc)) desc = desc.join(', ');
            var safeDesc = escapeHtml(desc);
            var cover = item.coverImg || item.artwork || '';
            genericHtml += '<div class="rank-card" data-search-title="' + safeName + '" onclick="homeSearchKeyword(this.getAttribute(\'data-search-title\'))">' +
              (cover
                ? '<img class="rank-card-cover" src="' + escapeHtml(cover) + '" alt="' + safeName + '" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
                  '<div class="rank-card-cover rank-card-cover-fallback" style="display:none"><span class="material-symbols-outlined">search</span></div>'
                : '<div class="rank-card-cover rank-card-cover-fallback"><span class="material-symbols-outlined">search</span></div>') +
              '<div class="rank-card-body"><h3>' + safeName + '</h3><p>' + safeDesc + '</p></div></div>';
          });
          genericGrid.insertAdjacentHTML('beforeend', genericHtml);
        }
      }

      searchState.page = requestedPage + 1;
      if (data.isEnd) searchState.end = true;
    });
  }

  function startSearch(typeOverride) {
    var q = searchKeyword.value.trim();
    if (!q) {
      searchResults.innerHTML = '<div class="empty-state">请输入搜索关键词</div>';
      return;
    }

    // 搜索类型：音乐 / 专辑 / 歌手 / 歌单。快速搜索和类型标签都可临时指定。
    searchState.type = typeOverride || searchState.quickType || searchState.type || 'music';
    searchState.quickType = '';
    renderSearchTypeTabs();

    // 搜索页挂在首页 tab 内：从排行榜 / 热门歌单等页面发起搜索时先切回首页，
    // 保证搜索结果可见（顶部搜索栏本身在所有 tab 都固定显示）。
    // 同时记住来源 tab，返回时回到上一页。
    var homePageEl = document.querySelector('.tab-page[data-page="home"]');
    if (homePageEl && !homePageEl.classList.contains('active')) {
      searchOriginTab = getActiveTab();
      switchTab('home');
    } else {
      searchOriginTab = 'home';
    }

    homeHideMain();
    showSearchPage();
    searchState.query = q;
    renderSearchQueryLine();

    // 无可用插件时直接提示
    if (noPluginTip && noPluginTip.style.display !== 'none') {
      searchResults.innerHTML = '<div class="empty-state">请先到「设置」页面安装并启用插件，<a href="javascript:goToSettings()" style="color:var(--primary)">前往设置</a></div>';
      return;
    }

    pushHomeSearchHistory(q);

    // 构建音源标签
    var platforms = getSearchPlatforms();
    searchState.requestId++;
    // 类型切换时尽量保留用户已选音源
    searchState.platform = platforms.indexOf(searchState.platform) !== -1 ? searchState.platform : (platforms[0] || '');
    renderSearchSourceTabs(platforms);

    // 没有音源声明支持该类型（专辑/歌手）时给出明确提示，别只留一个空白
    if (platforms.length === 0 && searchState.type !== 'music') {
      searchState.page = 1;
      searchState.loading = false;
      searchState.end = true;
      searchBtn.disabled = false;
      searchResults.innerHTML = '<div class="empty-state">当前音源不支持「' + searchTypeLabel(searchState.type) + '」搜索，请切换搜索类型或更换音源</div>';
      return;
    }

    searchState.page = 1;
    searchState.loading = false;
    searchState.end = false;
    lastResults = [];
    searchSelectionMode = false;
    searchSelected = {};
    searchBtn.disabled = true;
    searchResults.innerHTML = '<div class="empty-state">搜索中...</div>';

    if (searchState.platform === LOCAL_SEARCH_PLATFORM) {
      runLocalSearch();
      return;
    }
    loadSearchPage();
  }

  searchBtn.addEventListener('click', function () { startSearch(); });

  searchKeyword.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') startSearch();
  });

  // 无限滚动：滚动到底部自动加载
  window.addEventListener('scroll', function () {
    if (searchState.end || searchState.loading) return;
    if (searchResultsWrap.style.display === 'none') return;
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 100) {
      loadSearchPage();
    }
  });

  // 搜索页改为「仅结果列表滚动」后，内部滚动容器也要能触发加载更多
  document.addEventListener('scroll', function (e) {
    var el = e.target;
    if (!el || !el.classList) return;
    if (!el.classList.contains('music-list-items') && !el.classList.contains('search-results-body')) return;
    if (searchState.end || searchState.loading) return;
    if (searchResultsWrap.style.display === 'none') return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) loadSearchPage();
  }, true);

  // 结果容器标记：音乐列表时切换为「列表内部滚动」布局
  var searchResultsBodyEl = document.getElementById('search-results');
  if (searchResultsBodyEl && window.MutationObserver) {
    var toggleSearchListMode = function () {
      var first = searchResultsBodyEl.firstElementChild;
      searchResultsBodyEl.classList.toggle('has-music-list', !!(first && first.classList.contains('music-list')));
    };
    new MutationObserver(toggleSearchListMode).observe(searchResultsBodyEl, { childList: true });
    toggleSearchListMode();
  }

  // --- 全局播放器 ---
  var player = document.getElementById('global-player');
  var gpCover = document.getElementById('gp-cover');
  var gpTitle = document.getElementById('gp-title');
  var gpArtist = document.getElementById('gp-artist');
  var gpAudio = document.getElementById('gp-audio');
  var gpGlow = document.getElementById('gp-glow');

  // 统一设置播放条封面：同时更新封面色氛围层（氛围层只做装饰，取不到图就淡出）
  function setBarCover(url) {
    gpCover.src = url || '';
    if (!gpGlow) return;
    if (url) {
      gpGlow.style.backgroundImage = 'url("' + String(url).replace(/"/g, '%22') + '")';
      gpGlow.removeAttribute('data-empty');
    } else {
      gpGlow.style.backgroundImage = '';
      gpGlow.setAttribute('data-empty', '1');
    }
  }

  var currentIdx = -1;
  var lrcLines = [];
  // 歌词是否带时间轴（LRC）：纯文本歌词只静态列出，不做逐行高亮与跳转
  var lrcSynced = false;
  // 歌词请求令牌：切歌时自增，异步返回的旧歌词据此丢弃，避免串到下一首
  var lyricToken = 0;
  // 歌词来源标签（音源歌词 / 宿主歌词）
  var lyricSource = '';

  // --- 歌词页 ---
  var lyPageEl = document.getElementById('lyric-page');
  var lyBgEl = document.getElementById('ly-bg');
  var lyCoverEl = document.getElementById('ly-cover');
  var lyTitleEl = document.getElementById('ly-title');
  var lyArtistEl = document.getElementById('ly-artist');
  var lySrcEl = document.getElementById('ly-src');
  var lyLinesEl = document.getElementById('ly-lines');
  var lySeekEl = document.getElementById('ly-seek');
  var lyCurEl = document.getElementById('ly-cur');
  var lyDurEl = document.getElementById('ly-dur');
  var lyPlayEl = document.getElementById('ly-play');
  var lyCloseEl = document.getElementById('ly-close');
  var lyPrevEl = document.getElementById('ly-prev');
  var lyNextEl = document.getElementById('ly-next');
  var lyricPageOpen = false;
  var seekingLyric = false;
  var lyricActive = -1;

  function newLyricToken() { return ++lyricToken; }

  // 图标统一走 Material Symbols：此处只切换字形名，尺寸/配色交给 CSS
  function setPlayIcon(btn, playing) {
    if (!btn) return;
    var icon = btn.querySelector('.material-symbols-outlined') || btn;
    icon.textContent = playing ? 'pause' : 'play_arrow';
    // 播放态挂在播放条上，CSS 据此显示封面左下角的均衡器徽标
    if (player) player.classList.toggle('playing', !!playing);
  }

  // --- 播放模式 / 音量（播放条与歌词页共用；宿主 API 支持 setPlayMode / setVolume）---
  var PLAY_MODE_ICONS = {
    order: 'format_list_numbered', loop: 'repeat', single: 'repeat_one',
    random: 'shuffle', singlePlay: 'looks_one'
  };
  var PLAY_MODE_LABELS = {
    order: '顺序播放', loop: '列表循环', single: '单曲循环',
    random: '随机播放', singlePlay: '播完停止'
  };
  var currentPlayMode = 'order';
  var currentVolume = 50;
  var volPrev = 50;
  var volDragging = false;
  var volDragEndAt = 0;       // 松手时刻：这段时间内忽略宿主回传，避免滑块被拽回
  var volRafPending = false;  // 音量下发已排入下一帧
  var volPendingValue = 50;   // 待下发的音量（rAF 合并后只发最新值）
  var volIdleTimer = null;
  var volHoverTimer = null;   // 桌面 mouseleave 的延时收起（500ms 内回到滑杆就不收）

  // ── iOS / WebKit 音量兼容 ─────────────────────────────────────────────
  // Safari（以及 iOS 上所有浏览器内核）把 HTMLMediaElement.volume 做成只读：
  // 赋值不报错但完全不生效、读回来恒为 1。唯一能连续调音量的途径是把
  // <audio> 接到 Web Audio 的 GainNode 上，用 gain 当音量。
  var volNeedsGain = false;   // 本环境 audio.volume 不可写，需要走 GainNode
  var volCtx = null;          // AudioContext
  var volGain = null;         // GainNode（真正控制音量）
  var volAnalyser = null;     // 仅用于探测链路是否被 CORS 静音
  var volGainBroken = false;  // 建链失败或判定被静音，已回退，不再尝试
  var volTouchMode = false;   // 触屏（无 hover）：滑杆改成点击展开

  // 探测 volume 是否可写：写一个明显不同的值再读回来即可判定。
  (function probeVolumeWritable() {
    try {
      var v0 = gpAudio.volume;
      gpAudio.volume = 0.37;
      volNeedsGain = Math.abs(gpAudio.volume - 0.37) > 0.02;
      gpAudio.volume = v0;
    } catch (e) {
      volNeedsGain = true;
    }
  })();

  try {
    volTouchMode = !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
  } catch (e) { volTouchMode = false; }

  var modeMenuEl = document.getElementById('gp-mode-menu');
  var modeBtns = [
    document.getElementById('gp-hp-mode'),
    document.getElementById('gpm-mode'),
    document.getElementById('ly-mode')
  ];
  var volBtns = [
    document.getElementById('gp-hp-vol-btn'),
    document.getElementById('ly-vol-btn')
  ];
  var volSliders = [
    document.getElementById('gp-hp-vol')
  ];

  function setPlayModeIcon(mode) {
    currentPlayMode = PLAY_MODE_ICONS[mode] ? mode : 'order';
    var icon = PLAY_MODE_ICONS[currentPlayMode];
    modeBtns.forEach(function (b) {
      if (!b) return;
      var i = b.querySelector('.material-symbols-outlined');
      if (i) i.textContent = icon;
      b.title = '播放模式：' + PLAY_MODE_LABELS[currentPlayMode];
      b.classList.toggle('active', currentPlayMode !== 'order');
    });
    if (modeMenuEl) {
      var items = modeMenuEl.querySelectorAll('.hp-menu-item');
      for (var k = 0; k < items.length; k++) {
        items[k].classList.toggle('active', items[k].getAttribute('data-mode') === currentPlayMode);
      }
    }
  }

  function applyPlayMode(mode) {
    if (!PLAY_MODE_ICONS[mode]) return;
    setPlayModeIcon(mode);
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.setPlayMode) Promise.resolve(sp.player.setPlayMode(mode)).catch(function () {});
    }
  }

  function volumeIconName(v) {
    if (v <= 0) return 'volume_off';
    if (v < 30) return 'volume_mute';
    if (v < 70) return 'volume_down';
    return 'volume_up';
  }

  // 图标与提示只在真正变化时写 DOM：拖动时每帧刷无障碍树会明显掉帧
  function paintVolumeIcon() {
    var icon = volumeIconName(currentVolume);
    var tip = currentVolume > 0 ? '静音' : '取消静音';
    volBtns.forEach(function (b) {
      if (!b) return;
      var i = b.querySelector('.material-symbols-outlined');
      if (i && i.textContent !== icon) i.textContent = icon;
      if (b.title !== tip) b.title = tip;
    });
  }

  function paintVolumeSlider() {
    var pct = Math.round(currentVolume) + '%';
    volSliders.forEach(function (s) {
      if (!s) return;
      // 拖动中不回写 value：回写会打断原生拖拽手势（表现为滑块被拽回去）
      if (!volDragging && Number(s.value) !== Math.round(currentVolume)) {
        s.value = Math.round(currentVolume);
      }
      s.style.setProperty('--vol', pct);
    });
  }

  // fromHost = 宿主回传。拖动中与松手后 320ms 内一律忽略：
  // 宿主那边稍旧的音量若写回来，滑块会被拽回去，手感就是「拖不动 / 回弹」。
  function setVolumeUI(v, fromHost) {
    if (fromHost === true && (volDragging || Date.now() - volDragEndAt < 320)) return;
    currentVolume = Math.max(0, Math.min(100, Number(v) || 0));
    paintVolumeIcon();
    paintVolumeSlider();
  }

  // 建链必须在用户手势的同步栈里调用：iOS 只允许在手势中创建/恢复 AudioContext。
  // 放到 rAF / setTimeout 回调里建，context 会一直 suspended（等于没声音）。
  function ensureGainChain() {
    if (volGain || volGainBroken) return !!volGain;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { volGainBroken = true; return false; }
    try {
      volCtx = new AC();
      var src = volCtx.createMediaElementSource(gpAudio);
      volGain = volCtx.createGain();
      volGain.gain.value = Math.max(0, Math.min(1, currentVolume / 100));
      volAnalyser = volCtx.createAnalyser();
      volAnalyser.fftSize = 256;
      src.connect(volGain);
      volGain.connect(volAnalyser);
      volAnalyser.connect(volCtx.destination);
      if (volCtx.state === 'suspended' && volCtx.resume) {
        try { volCtx.resume(); } catch (e) { /* 留给下一次手势 */ }
      }
      return true;
    } catch (e) {
      volGainBroken = true;
      volGain = null; volCtx = null; volAnalyser = null;
      return false;
    }
  }

  // createMediaElementSource 遇上「跨域且没 CORS 头」的音频会直接输出静音 ——
  // 那比「音量调不动」更糟（声音直接没了）。所以建链后探一段波形：
  // 正在播放、音量不为 0，但采样全零 ⇒ 判定被 CORS 静音，拆链并重建 <audio>。
  function verifyGainChain() {
    if (!volAnalyser || volGainBroken) return;
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (!volAnalyser || volGainBroken) { clearInterval(timer); return; }
      if (tries > 12) { clearInterval(timer); return; }
      if (gpAudio.paused || gpAudio.muted || currentVolume <= 0) return;
      if (!volCtx || volCtx.state !== 'running') {
        if (volCtx && volCtx.resume) { try { volCtx.resume(); } catch (e) { /* ignore */ } }
        return;
      }
      var buf = new Uint8Array(volAnalyser.fftSize);
      volAnalyser.getByteTimeDomainData(buf);
      var peak = 0;
      for (var i = 0; i < buf.length; i++) {
        var d = buf[i] - 128;
        if (d < 0) d = -d;
        if (d > peak) peak = d;
      }
      if (peak > 0) { clearInterval(timer); return; }   // 有波形，链路正常
      if (tries >= 5) { clearInterval(timer); rollbackGainChain(); }
    }, 260);
  }

  function rollbackGainChain() {
    volGainBroken = true;
    try { if (volGain) volGain.disconnect(); } catch (e) { /* ignore */ }
    try { if (volAnalyser) volAnalyser.disconnect(); } catch (e) { /* ignore */ }
    try { if (volCtx && volCtx.close) volCtx.close(); } catch (e) { /* ignore */ }
    volGain = null; volAnalyser = null; volCtx = null;
    // 元素一旦接过 AudioContext 就回不到默认输出了，只能换一个新的
    rebuildAudioElement();
  }

  function maybeBuildGainChain() {
    if (!volNeedsGain || volGain || volGainBroken) return;
    if (ensureGainChain()) verifyGainChain();
  }

  // 本地 <audio> 的音量下发（含 iOS 的 GainNode 分支）
  function applyLocalVolume(target) {
    var v = Math.max(0, Math.min(1, target / 100));
    try { gpAudio.volume = v; } catch (e) { /* iOS 上无效，忽略 */ }
    if (!volNeedsGain || volGainBroken || !volGain) return;
    try { volGain.gain.value = v; } catch (e) { /* ignore */ }
  }

  // 真正下发音量。拖动时靠 rAF 合并，一帧最多一次 setVolume，
  // 避免几十次跨进程调用把宿主消息队列打满、手感发滞。
  function flushVolume() {
    volRafPending = false;
    var target = volPendingValue;
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.setVolume) {
        Promise.resolve(sp.player.setVolume(target)).catch(function () {
          // 宿主拒绝了（iOS WebView 未实现 / 调用失败）就退回本地控制，
          // 别像以前那样「接管了但宿主不给接口 → 什么都不做」。
          applyLocalVolume(target);
        });
        return;
      }
      applyLocalVolume(target);
      return;
    }
    applyLocalVolume(target);
  }

  function applyVolume(v, opts) {
    setVolumeUI(v, opts && opts.fromHost);
    volPendingValue = currentVolume;
    if (volRafPending) return;
    volRafPending = true;
    // 一帧合并一次下发；同时挂 32ms 定时兜底：
    // 后台标签页/被节流的 WebView 里 rAF 可能长时间不触发，只靠它会让
    // volRafPending 永远为真，之后所有音量都发不出去（表现为滑杆拖了没反应）。
    var done = false;
    var run = function () {
      if (done) return;
      done = true;
      flushVolume();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    setTimeout(run, 32);
  }

  function toggleMute() {
    if (currentVolume > 0) { volPrev = currentVolume; applyVolume(0); }
    else { applyVolume(volPrev > 0 ? volPrev : 50); }
  }

  // 触屏展开滑杆后的自动收起（桌面靠 :hover，用不上这个）
  function scheduleVolAutoHide(wrap, ms) {
    if (volIdleTimer) clearTimeout(volIdleTimer);
    volIdleTimer = setTimeout(function () {
      volIdleTimer = null;
      if (volDragging) return;
      setVolOpen(wrap, false);
    }, ms);
  }

  // 展开/收起音量滑杆的统一入口。
  // 除了切 .expanded，还要在 .gp-actions 上打 vol-open：滑杆是绝对定位向左展开的，
  // 物理上会压在「播放模式 / 收藏」两个按钮上（轨道正好横穿它们）。
  // 滑杆透明时看不出来，加了底板就会露出轨道压在图标上，所以展开期间把这两个按钮淡出。
  function setVolOpen(wrap, open) {
    if (!wrap) return;
    if (open) wrap.classList.add('expanded');
    else wrap.classList.remove('expanded');
    var acts = wrap.parentNode;
    if (acts && acts.classList && acts.classList.contains('gp-actions')) {
      if (open) acts.classList.add('vol-open');
      else acts.classList.remove('vol-open');
    }
  }

  var modeMenuAnchor = null;
  function openModeMenu(anchor) {
    if (!modeMenuEl) return;
    modeMenuEl.classList.add('open');
    var r = anchor.getBoundingClientRect();
    var mw = modeMenuEl.offsetWidth || 168;
    var mh = modeMenuEl.offsetHeight || 236;
    var left = Math.max(8, Math.min(r.left + r.width / 2 - mw / 2, window.innerWidth - mw - 8));
    var top = r.top - mh - 8;
    if (top < 8) top = r.bottom + 8;
    modeMenuEl.style.left = Math.round(left) + 'px';
    modeMenuEl.style.top = Math.round(top) + 'px';
    modeMenuAnchor = anchor;
  }

  function closeModeMenu() {
    if (modeMenuEl) modeMenuEl.classList.remove('open');
    modeMenuAnchor = null;
  }

  // 播放模式浮层 / 音量 / 队列按钮交互（播放条与歌词页两处入口一次绑定）
  function ensureBarExtras() {
    if (!modeMenuEl || modeMenuEl.dataset.bound) return;
    modeMenuEl.dataset.bound = '1';
    modeBtns.forEach(function (b) {
      if (!b) return;
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (modeMenuEl.classList.contains('open') && modeMenuAnchor === b) closeModeMenu();
        else openModeMenu(b);
      });
    });
    modeMenuEl.addEventListener('click', function (e) {
      var item = e.target && e.target.closest ? e.target.closest('.hp-menu-item') : null;
      if (!item) return;
      applyPlayMode(item.getAttribute('data-mode'));
      closeModeMenu();
    });
    // 触屏（无 hover）上滑杆不再常驻：点一下音量图标先展开，展开后再点才静音。
    // 桌面保持原样 —— 点图标直接静音。
    volBtns.forEach(function (b) {
      if (!b) return;
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        maybeBuildGainChain();   // click 是手势，iOS 只在这个时机允许建 AudioContext
        var wrap = b.closest ? b.closest('.hp-vol') : null;
        if (!volTouchMode || !wrap) { toggleMute(); return; }
        if (!wrap.classList.contains('expanded')) {
          setVolOpen(wrap, true);
          scheduleVolAutoHide(wrap, 3200);
        } else {
          toggleMute();
          scheduleVolAutoHide(wrap, 1600);
        }
      });
    });
    volSliders.forEach(function (s) {
      if (!s) return;
      var wrap = s.closest ? s.closest('.hp-vol') : null;

      function markDragging() {
        volDragging = true;
        setVolOpen(wrap, true);
        maybeBuildGainChain();   // pointerdown 是手势，iOS 建链的唯一安全时机
      }

      // 松手 / 键盘停止调节：解除拖动保护，并把最终值补发一次
      function endDrag() {
        volDragging = false;
        volDragEndAt = Date.now();
        volPendingValue = currentVolume;
        if (!volRafPending) flushVolume();   // 已有 pending 就交给下一帧，不必重复下发
        if (volIdleTimer) clearTimeout(volIdleTimer);
        // 松手后再停留一会儿才收起滑杆，避免在边缘点击时闪一下就消失
        volIdleTimer = setTimeout(function () {
          // 鼠标还停在滑杆上就不要收 —— 交给 mouseleave。
          // 否则滑杆（连同底板）会在指针底下凭空消失。
          if (wrap && wrap.matches && wrap.matches(':hover')) return;
          setVolOpen(wrap, false);
        }, 900);
      }

      // 桌面端展开/收起全部由这两个事件托管（CSS 不再认 :hover）。
      // 两个关键点：
      // 1) 展开由 mouseenter 打 .expanded —— 不再依赖 .hp-vol:hover 的命中循环，
      //    否则指针一擦出那 40x40 的盒子，range 的 pointer-events 立刻变 none，
      //    滑杆在指针下消失，且指针已经在容器外、再也触发不回来（PC 端实测症状）。
      // 2) 收起延时 500ms 而不是立即 —— 从图标走向向左伸出的滑杆要经过容器外的空白，
      //    哪怕只有 1px 的缝隙也会触发 mouseleave。延时期间重新进入就取消收起，
      //    手抖、斜着移过去都不会闪。
      if (wrap && !volTouchMode) {
        wrap.addEventListener('mouseenter', function () {
          if (volHoverTimer) { clearTimeout(volHoverTimer); volHoverTimer = null; }
          setVolOpen(wrap, true);
        });
        wrap.addEventListener('mouseleave', function () {
          if (volHoverTimer) clearTimeout(volHoverTimer);
          volHoverTimer = setTimeout(function () {
            volHoverTimer = null;
            if (volDragging) return;
            setVolOpen(wrap, false);
          }, 500);
        });
      }

      s.addEventListener('pointerdown', function (e) {
        markDragging();
        // 显式指针捕获：按住拖到滑杆外面也继续收 input，不会断在边界上
        try { s.setPointerCapture(e.pointerId); } catch (err) { /* 老内核可能不支持 */ }
      });
      s.addEventListener('input', function () {
        markDragging();
        applyVolume(s.value);
        // 键盘方向键 / 点轨道没有 pointerup，用静默计时兜底
        if (volIdleTimer) clearTimeout(volIdleTimer);
        volIdleTimer = setTimeout(endDrag, 700);
      });
      s.addEventListener('pointerup', endDrag);
      s.addEventListener('pointercancel', endDrag);
      s.addEventListener('change', endDrag);
      // 兜底：指针在滑杆外释放、且 pointer capture 没成功时，pointerup 会丢失。
      // 那样 volDragging 永远是 true，滑杆再也不收起（也会挡住宿主回写音量）。
      window.addEventListener('pointerup', function () {
        if (volDragging) endDrag();
      });
      // 键盘 Tab 聚焦也要看得见滑杆。收起时机仍由 endDrag 的计时器决定，
      // 所以鼠标点完 900ms 后照样会收；不能用 CSS 焦点伪类，见 style.css 那条注释。
      s.addEventListener('focus', function () {
        setVolOpen(wrap, true);
      });
      s.addEventListener('blur', function () {
        volDragging = false;
        if (volIdleTimer) { clearTimeout(volIdleTimer); volIdleTimer = null; }
        setVolOpen(wrap, false);
      });
    });

    // 触屏：点到音量以外的地方就收起滑杆（桌面靠 :hover，不需要）
    if (volTouchMode) {
      document.addEventListener('pointerdown', function (e) {
        var t = e.target;
        if (t && t.closest && t.closest('.hp-vol')) return;
        var open = document.querySelector('.hp-vol.expanded');
        if (open) setVolOpen(open, false);
      }, true);
    }

    // 时间戳 / 加粗进度条只在「真·键盘导航」时点亮（见 style.css 那条注释）。
    // 鼠标点过音量滑杆后焦点会留在播放条内部，:focus-within 会让这两处一直亮着不消失。
    var kbNav = false;
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') kbNav = true;
    }, true);
    document.addEventListener('pointerdown', function () {
      kbNav = false;
      if (player) player.classList.remove('kb-nav');
    }, true);
    if (player) {
      player.addEventListener('focusin', function () {
        if (kbNav) player.classList.add('kb-nav');
      });
      player.addEventListener('focusout', function (e) {
        if (!player.contains(e.relatedTarget)) player.classList.remove('kb-nav');
      });
    }

    var lyHq = document.getElementById('ly-hq-btn');
    if (lyHq) lyHq.addEventListener('click', function () {
      if (playerUI === 'host' && hostPlayerCaps.openQueue) {
        callHostPlayerUI('openQueue', 'openQueue');
        return;
      }
      if (hqPanelEl && hqPanelEl.classList.contains('open')) closeHostQueue();
      else openHostQueue();
    });
    document.addEventListener('click', function (e) {
      if (!modeMenuEl.classList.contains('open')) return;
      var t = e.target;
      if (t && t.closest && (t.closest('#gp-mode-menu') || t.closest('#gp-hp-mode')
        || t.closest('#gpm-mode') || t.closest('#ly-mode'))) return;
      closeModeMenu();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModeMenu(); });
    setPlayModeIcon(currentPlayMode);
    setVolumeUI(currentVolume);
  }

  function highlightRow(idx) {
    var prev = document.querySelector('.row-playing');
    if (prev) prev.classList.remove('row-playing');
    var row = document.getElementById('song-row-' + idx);
    if (row) row.classList.add('row-playing');
  }

  function parseLrc(text) {
    if (!text) return [];
    var lines = [];
    var lineRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{2,3}))?\](.*)/g;
    var m;
    while ((m = lineRe.exec(text)) !== null) {
      var sec = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (parseInt(m[3] || '0', 10) / 1000);
      lines.push({ time: sec, text: m[4].trim() });
    }
    lines.sort(function (a, b) { return a.time - b.time; });
    return lines;
  }

  // 解析歌词文本：带时间轴按 LRC 处理，否则按行拆成纯文本歌词
  function parseLyricText(text) {
    var lines = parseLrc(text || '');
    if (lines.length) {
      lrcSynced = true;
      return lines;
    }
    lrcSynced = false;
    return String(text || '').replace(/\r/g, '').split('\n')
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return !!s; })
      .map(function (s) { return { time: -1, text: s }; });
  }

  // 写入歌词：刷新歌词页
  function applyLyric(lines, source) {
    lrcLines = lines || [];
    lyricSource = lrcLines.length ? (source || '') : '';
    renderLyricLines();
  }

  // 音源歌词（由 MusicFree 插件提供，带时间轴）
  function fetchLyric(item, tk) {
    applyLyric([], '');
    if (!item || !item.platform || !item.id) return;
    ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
      if (tk !== undefined && tk !== lyricToken) return;
      if (err || !data || (!data.rawLrc && !data.translation)) return;
      applyLyric(parseLyricText(data.rawLrc || ''), '音源歌词');
      updateLyric();
    });
  }

  // 宿主歌曲歌词：宿主 state 只给歌词地址，且直链需要鉴权，
  // 沿用页面其它宿主接口的做法把 access_token 拼进查询串（同源请求）
  function hostLyricUrl(song) {
    if (!song) return '';
    var url = song.lyric_url || song.lyricUrl || '';
    if (!url && song.id) url = '/api/v1/songs/' + song.id + '/lyric';
    if (!url) return '';
    if (/^(https?:)?\/\//.test(url)) return url;
    return songloftApiUrl(url);
  }

  function fetchHostLyric(song, tk) {
    var url = hostLyricUrl(song);
    if (!url) return;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.setRequestHeader('Accept', 'application/json, text/plain, */*');
    xhr.onload = function () {
      if (tk !== undefined && tk !== lyricToken) return;
      // 已有歌词时不覆盖：音源同步歌词优先于宿主歌词
      if (lrcLines.length) return;
      if (xhr.status < 200 || xhr.status >= 300) {
        console.warn('[lyric] host lyric ' + xhr.status + ' ' + url);
        return;
      }
      var text = xhr.responseText || '';
      var trimmed = text.replace(/^\uFEFF/, '').trim();
      // 宿主可能返回 JSON 包装，也可能直接返回 LRC 文本
      if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
        try {
          var obj = JSON.parse(trimmed);
          text = obj.lyric || obj.rawLrc || obj.lrc || obj.content
            || (obj.data && (obj.data.lyric || obj.data.rawLrc || obj.data.lrc)) || '';
        } catch (e) { /* JSON 解析失败则按原文处理 */ }
      }
      if (!text) {
        console.warn('[lyric] host lyric empty ' + url);
        return;
      }
      applyLyric(parseLyricText(text), '宿主歌词');
      updateLyric();
    };
    xhr.onerror = function () { console.warn('[lyric] host lyric request error ' + url); };
    xhr.send();
  }

  function updateLyric(timeOverride) {
    var t = typeof timeOverride === 'number' ? timeOverride : gpAudio.currentTime;
    // 歌词页逐行高亮与进度同步（页面未打开时内部直接返回）
    applyLyricHighlight(t);
    syncLyricPageProgress();
  }

  // --- 当前播放状态读取（宿主接管与内置播放统一入口） ---
  function currentPlayTime() {
    if (takeoverActive) return (lastHostState && lastHostState.current_time) || 0;
    return gpAudio.currentTime || 0;
  }

  function currentDuration() {
    if (takeoverActive) return (lastHostState && lastHostState.duration) || 0;
    return gpAudio.duration || 0;
  }

  function currentPlaying() {
    if (takeoverActive) return !!(lastHostState && lastHostState.is_playing);
    return !gpAudio.paused;
  }

  // 播放/暂停与跳转（播放条与歌词页共用，按模式分流）
  function togglePlayback() {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player) Promise.resolve(sp.player.togglePlay()).catch(function () {});
      return;
    }
    if (gpAudio.paused) {
      var p = gpAudio.play();
      if (p && p.catch) p.catch(function () { /* 自动播放被拦截时保持静默 */ });
    } else {
      gpAudio.pause();
    }
  }

  function seekToPlayback(sec) {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player) Promise.resolve(sp.player.seek(Number(sec) || 0)).catch(function () {});
      return;
    }
    try { gpAudio.currentTime = Number(sec) || 0; } catch (e) { /* 元数据未就绪时忽略 */ }
  }

  // 上一首/下一首（播放条与歌词页共用）：接管态交给宿主播放器，内置态在搜索结果内循环
  function playPrev() {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.prev) Promise.resolve(sp.player.prev()).catch(function () {});
      return;
    }
    playRelative(-1);
  }

  function playNext() {
    if (takeoverActive) {
      var sp = window.SongloftPlugin;
      if (sp && sp.player && sp.player.next) Promise.resolve(sp.player.next()).catch(function () {});
      return;
    }
    playRelative(1);
  }

  function playRelative(step) {
    if (!lastResults.length) return;
    var base = currentIdx < 0 ? 0 : currentIdx;
    var idx = (base + step + lastResults.length) % lastResults.length;
    if (typeof window.playSong === 'function') window.playSong(idx);
  }

  // --- 歌词页 ---
  function renderLyricLines() {
    if (!lyLinesEl) return;
    lyricActive = -1;
    if (!lrcLines.length) {
      lyLinesEl.innerHTML = '<div class="ly-empty">暂无歌词</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < lrcLines.length; i++) {
      html += '<div class="ly-line" data-ly-i="' + i + '">'
        + (lrcLines[i].text ? escapeHtml(lrcLines[i].text) : '♪') + '</div>';
    }
    lyLinesEl.innerHTML = html;
    lyLinesEl.scrollTop = 0;
  }

  // 当前行高亮并居中滚动；纯文本歌词（无时间轴）不高亮
  function applyLyricHighlight(t, force) {
    if (!lyricPageOpen || !lyLinesEl || !lrcLines.length) return;
    var idx = -1;
    if (lrcSynced) {
      for (var i = lrcLines.length - 1; i >= 0; i--) {
        if (lrcLines[i].time >= 0 && t >= lrcLines[i].time) { idx = i; break; }
      }
    }
    if (idx === lyricActive && !force) return;
    lyricActive = idx;
    var nodes = lyLinesEl.querySelectorAll('.ly-line');
    for (var j = 0; j < nodes.length; j++) {
      if (j === idx) nodes[j].classList.add('active');
      else nodes[j].classList.remove('active');
    }
    if (idx >= 0 && nodes[idx]) {
      // 用实际矩形滚动，避免 offsetTop 参照 `.ly-inner` 造成的偏移
      var nr = nodes[idx].getBoundingClientRect();
      var lr = lyLinesEl.getBoundingClientRect();
      lyLinesEl.scrollTop += (nr.top + nr.height / 2) - (lr.top + lr.height / 2);
    }
  }

  function syncLyricPageProgress() {
    if (!lyricPageOpen) return;
    var dur = currentDuration();
    lyDurEl.textContent = fmtTime(dur);
    lySeekEl.max = Math.max(0, Math.floor(dur));
    if (!seekingLyric) {
      var t = currentPlayTime();
      lySeekEl.value = Math.floor(t);
      lyCurEl.textContent = fmtTime(t);
    }
    setPlayIcon(lyPlayEl, currentPlaying());
    if (lySrcEl) lySrcEl.textContent = lyricSource || '';
  }

  function updateLyricPageMeta() {
    if (!lyPageEl) return;
    lyTitleEl.textContent = gpTitle.textContent || '未播放';
    lyArtistEl.textContent = gpArtist.textContent || '';
    var cover = gpCover.getAttribute('src') || '';
    if (cover) {
      lyCoverEl.setAttribute('src', cover);
      lyCoverEl.removeAttribute('data-empty');
      lyBgEl.style.backgroundImage = 'url("' + cover.replace(/"/g, '%22') + '")';
    } else {
      lyCoverEl.removeAttribute('src');
      lyCoverEl.setAttribute('data-empty', '1');
      lyBgEl.style.backgroundImage = '';
    }
  }

  function openLyricPage() {
    lyricPageOpen = true;
    lyPageEl.classList.add('open');
    updateLyricPageMeta();
    renderLyricLines();
    syncLyricPageProgress();
    applyLyricHighlight(currentPlayTime(), true);
  }

  function closeLyricPage() {
    lyricPageOpen = false;
    lyPageEl.classList.remove('open');
  }

  function ensureLyricPageControls() {
    if (!lyPageEl || lyPageEl.dataset.bound) return;
    lyPageEl.dataset.bound = '1';
    gpCover.title = '打开歌词页';
    gpCover.addEventListener('click', openLyricPage);
    lyCloseEl.addEventListener('click', closeLyricPage);
    lyPlayEl.addEventListener('click', togglePlayback);
    if (lyPrevEl) lyPrevEl.addEventListener('click', playPrev);
    if (lyNextEl) lyNextEl.addEventListener('click', playNext);
    lySeekEl.addEventListener('input', function () {
      seekingLyric = true;
      lyCurEl.textContent = fmtTime(lySeekEl.value);
    });
    lySeekEl.addEventListener('change', function () {
      seekToPlayback(lySeekEl.value);
      setTimeout(function () { seekingLyric = false; }, 400);
    });
    // 点击某句歌词跳到对应时间点（纯文本歌词无时间轴，忽略）
    lyLinesEl.addEventListener('click', function (e) {
      var row = e.target && e.target.closest ? e.target.closest('[data-ly-i]') : null;
      if (!row) return;
      var line = lrcLines[Number(row.getAttribute('data-ly-i'))];
      if (line && line.time >= 0) seekToPlayback(line.time);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && lyricPageOpen) closeLyricPage();
    });
  }

  // 内置 <audio> 播放（未开启接管或接管失败时的回退路径）
  function playWithAudio(item, quality) {
    // 由插件自己播放：先退出宿主接管态，播放条改由 <audio> 驱动
    deactivateHostSync();
    ajax('POST', '/source', { musicItem: item, quality: quality }, function (err, data) {
      clearPlayLoading();
      if (err || !data || !data.url) {
        console.warn('[player] source resolve failed:', (data && data.error) || err);
        return;
      }
      gpAudio.src = data.url;
      // iOS：context 被系统挂起过（切后台/锁屏）就补一次 resume，否则接手过的音频没声
      if (volCtx && volCtx.state === 'suspended' && volCtx.resume) {
        try { volCtx.resume(); } catch (e) { /* ignore */ }
      }
      var p = gpAudio.play();
      if (p && p.catch) {
        p.catch(function () { /* 自动播放被拦截时保持静默 */ });
      }
    });
  }

  // 把歌曲插到「当前播放的下一首」并立即播放；队列为空时退回整队替换
  function enqueueNextAndPlay(sp, songId) {
    return Promise.resolve(sp.player.getState()).then(function (st) {
      var q = (st && st.queue) || [];
      if (!q.length) return Promise.resolve(sp.player.setQueue([songId], { startIndex: 0 }));
      // 已在队列中：直接切过去，避免重复堆积
      for (var i = 0; i < q.length; i++) {
        if (q[i] && q[i].id === songId) return Promise.resolve(sp.player.play(songId));
      }
      var cur = (st && typeof st.current_index === 'number' && st.current_index >= 0) ? st.current_index : q.length - 1;
      return Promise.resolve(sp.player.insertToQueue(cur + 1, songId)).then(function () {
        return sp.player.play(songId);
      });
    }, function () {
      return sp.player.setQueue([songId], { startIndex: 0 });
    });
  }

  // 宿主播放器接管：入库拿 songId 后调用宿主 player 播放
  // 返回 true 表示已发起接管流程；宿主桥不可用时返回 false，由调用方回退内置播放
  function tryHostTakeover(item, quality, cb) {
    var sp = window.SongloftPlugin;
    if (!sp || !sp.host || !sp.player) return false;
    ajax('POST', '/api/host-takeover/play', { musicItem: item, quality: quality }, function (err, data) {
      if (err || !data || !data.songId) { cb(false); return; }
      var avail;
      try {
        avail = sp.host.isAvailable ? sp.host.isAvailable() : Promise.resolve(true);
      } catch (e) { cb(false); return; }
      Promise.resolve(avail).then(function (ok) {
        if (!ok) { cb(false); return; }
        return enqueueNextAndPlay(sp, data.songId).then(function () {
          if (data.coverUrl) hostCoverMap[String(data.songId)] = data.coverUrl;
          cb(true, data);
        }, function () { cb(false); });
      }, function () { cb(false); });
    });
    return true;
  }

  // --- 宿主接管模式：页面播放器条由宿主状态驱动（保持原有布局样式） ---
  var hpPlayBtn = document.getElementById('gp-hp-play');
  var hpCur = document.getElementById('gp-hp-cur');
  var hpDur = document.getElementById('gp-hp-dur');
  var hpSeek = document.getElementById('gp-hp-seek');
  var hostStateOff = null;
  var hostPollTimer = null;
  var takeoverActive = false;
  var takeoverSongId = null;
  var seekingHost = false;
  var seekingLocal = false;
  var hqBtn = document.getElementById('gp-hq-btn');
  var hqPanelEl = document.getElementById('gp-hostqueue');
  var hqListEl = document.getElementById('gp-hq-list');
  var hqCountEl = document.getElementById('gp-hq-count');
  var hqCloseEl = document.getElementById('gp-hq-close');
  var hostQueue = [];
  var hostQueueCur = -1;
  var hostQueuePlaying = false;
  var hostQueueSig = '';
  // 宿主 songId → 插件入库时的原始封面地址（宿主 state 里的封面是认证接口，img 取不到）
  var hostCoverMap = {};
  var hostCoversLoading = false;
  var lastHostState = null;

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  // 顶部细进度条已播放比例（range 轨道用 CSS 变量 --p 画渐变填充，不额外加 DOM）
  function setHpProgress(t, dur) {
    var pct = dur > 0 ? Math.max(0, Math.min(100, (Number(t) || 0) / dur * 100)) : 0;
    var p = pct.toFixed(2) + '%';
    hpSeek.style.setProperty('--p', p);
    // 窄屏把进度画成播放条顶沿细线，需要把比例同步到容器上
    if (player) player.style.setProperty('--p', p);
  }

  // 取封面地址：宿主回传的 cover_url 指向曲库认证接口（/api/v1/songs/{id}/cover），
  // <img> 带不上 Authorization 头，直接请求必然 401（"缺少认证信息"）。
  // 优先用插件入库时记录的原始封面（公开地址），否则沿用页面其它宿主接口的做法，
  // 把 localStorage 里的 access_token 拼进查询串，让同一 origin 的图片请求带上鉴权。
  function hostCoverFor(song) {
    if (!song) return '';
    var mapped = hostCoverMap[String(song.id)];
    if (mapped) return mapped;
    var url = song.cover_url || '';
    if (!url || /^(https?:)?\/\//.test(url)) return url;
    return songloftApiUrl(url);
  }

  // 拉取插件侧封面兜底表；失败静默降级（没有兜底时回落宿主地址）
  function loadHostCovers() {
    if (hostCoversLoading) return;
    hostCoversLoading = true;
    ajax('GET', '/api/host-takeover/covers', null, function (err, data) {
      hostCoversLoading = false;
      if (err || !data || typeof data !== 'object') {
        console.warn('[host-takeover] load covers failed', err);
        return;
      }
      hostCoverMap = data;
      hostQueueSig = ''; // 强制重渲染，让已有队列行用上兜底封面
      renderHostQueue();
      if (lastHostState && lastHostState.current_song) {
        var c = hostCoverFor(lastHostState.current_song);
        if (c) { setBarCover(c); updateLyricPageMeta(); }
      }
    });
  }

  function setTakeoverUI(on) {
    // 播放条控制常显（接管/内置播放共用一套样式），原生 audio 仅作引擎不显示
    // 播放列表按钮仅在接管态有意义（列表来自宿主播放队列）
    if (hqBtn) hqBtn.style.display = on ? '' : 'none';
    var lyHq = document.getElementById('ly-hq-btn');
    if (lyHq) lyHq.style.display = on ? '' : 'none';
    if (!on) {
      syncLocalBarFromAudio();
      hideHostQueue();
    }
  }

  // 内置播放模式下，用 <audio> 的实际状态驱动控制条（接管模式下由宿主状态驱动）
  function syncLocalBarFromAudio() {
    if (takeoverActive) return;
    var dur = gpAudio.duration || 0;
    if (hpDur) hpDur.textContent = fmtTime(dur);
    hpSeek.max = Math.max(0, Math.floor(dur));
    if (!seekingLocal) {
      var t = gpAudio.currentTime || 0;
      hpSeek.value = Math.floor(t);
      if (hpCur) hpCur.textContent = fmtTime(t);
    }
    setHpProgress(hpSeek.value, dur);
    setPlayIcon(hpPlayBtn, !gpAudio.paused);
    syncLyricPageProgress();
  }
  function bindAudioEvents(el) {
    el.addEventListener('timeupdate', syncLocalBarFromAudio);
    el.addEventListener('loadedmetadata', syncLocalBarFromAudio);
    el.addEventListener('durationchange', syncLocalBarFromAudio);
    el.addEventListener('play', syncLocalBarFromAudio);
    el.addEventListener('pause', syncLocalBarFromAudio);
  }
  bindAudioEvents(gpAudio);

  // 被 AudioContext 接管的 <audio> 回不到默认输出，只能换一个新元素。
  // 仅在音量链路被判定失效（CORS 静音）时调用，尽量保留播放位置与状态。
  function rebuildAudioElement() {
    var old = gpAudio;
    var src = old.currentSrc || old.src || '';
    var pos = old.currentTime || 0;
    var wasPlaying = !old.paused;
    var nu = document.createElement('audio');
    nu.id = old.id;
    if (old.hasAttribute('controls')) nu.setAttribute('controls', '');
    if (old.preload) nu.preload = old.preload;
    nu.style.cssText = old.style.cssText || '';
    if (old.parentNode) old.parentNode.replaceChild(nu, old);
    bindAudioEvents(nu);
    gpAudio = nu;
    if (!src) return;
    nu.addEventListener('loadedmetadata', function once() {
      nu.removeEventListener('loadedmetadata', once);
      try { nu.currentTime = pos; } catch (e) { /* ignore */ }
      if (wasPlaying) {
        var p = nu.play();
        if (p && p.catch) p.catch(function () { /* ignore */ });
      }
    });
    nu.src = src;
    try { nu.load(); } catch (e) { /* ignore */ }
  }

  function applyHostState(s) {
    if (!takeoverActive || !s) return;
    lastHostState = s;
    // 同步宿主音量与播放模式（歌词页/播放条的图标与滑块）
    if (typeof s.volume === 'number') setVolumeUI(s.volume, true);
    if (s.play_mode) setPlayModeIcon(s.play_mode);
    var cs = s.current_song;
    // 插件条显隐只由 applyPlayerUI() 按设置决定，这里不做任何 class 切换，
    // 避免播放/切歌瞬间 current_song 为空导致插件播放条闪现
    if (cs && takeoverSongId !== cs.id) {
      // 用户在宿主侧切了歌：同步展示信息并重新取歌词
      takeoverSongId = cs.id;
      gpTitle.textContent = cs.title || '未知';
      gpArtist.textContent = cs.artist || '';
      setBarCover(hostCoverFor(cs));
      applyLyric([], '');
      updateLyricPageMeta();
      // 插件发起的歌曲已有音源歌词（会覆盖此处的宿主歌词）；宿主自有歌曲则从宿主取
      fetchHostLyric(cs, newLyricToken());
    }
    var dur = s.duration || (cs && cs.duration) || 0;
    if (hpDur) hpDur.textContent = fmtTime(dur);
    hpSeek.max = Math.max(0, Math.floor(dur));
    if (!seekingHost) {
      hpSeek.value = Math.floor(s.current_time || 0);
      if (hpCur) hpCur.textContent = fmtTime(s.current_time || 0);
    }
    setHpProgress(hpSeek.value, dur);
    setPlayIcon(hpPlayBtn, !!s.is_playing);
    updateLyric(s.current_time || 0);
    // 队列仅在内容/当前曲目/播放态变化时重建，避免每秒轮询重绘
    var q = s.queue || [];
    var sig = q.length + '|' + s.current_index + '|' + (cs ? cs.id : '') + '|' + (s.is_playing ? 1 : 0);
    if (sig !== hostQueueSig) {
      hostQueueSig = sig;
      hostQueue = q;
      hostQueueCur = typeof s.current_index === 'number' ? s.current_index : -1;
      hostQueuePlaying = !!s.is_playing;
      renderHostQueue();
    }
  }

  function stopHostSyncTimers() {
    if (hostStateOff) { try { hostStateOff(); } catch (e) { /* ignore */ } hostStateOff = null; }
    if (hostPollTimer) { clearInterval(hostPollTimer); hostPollTimer = null; }
  }

  function deactivateHostSync() {
    takeoverActive = false;
    stopHostSyncTimers();
    setTakeoverUI(false);
    // 交回插件播放时也按设置恢复：host 模式仍保持隐藏，不能无条件移除
    applyPlayerUI();
  }

  // 面板开合统一走 .open 类：若改用内联 display，会覆盖样式表里的 flex 布局，
  // 列表将失去可滚动高度（内容被裁掉且滚不动）
  function openHostQueue() {
    if (!hqPanelEl) return;
    hqPanelEl.classList.add('open');
    if (hqBtn) hqBtn.classList.add('active');
    loadHostCovers();
    renderHostQueue();
    var sp = window.SongloftPlugin;
    if (sp && sp.player) Promise.resolve(sp.player.getState()).then(applyHostState).catch(function () {});
  }

  function closeHostQueue() {
    if (hqPanelEl) hqPanelEl.classList.remove('open');
    if (hqBtn) hqBtn.classList.remove('active');
  }

  function ensureHostSyncControls() {
    if (hpPlayBtn.dataset.bound) return;
    hpPlayBtn.dataset.bound = '1';
    hpPlayBtn.addEventListener('click', togglePlayback);
    hpSeek.addEventListener('input', function () {
      if (takeoverActive) seekingHost = true; else seekingLocal = true;
      if (hpCur) hpCur.textContent = fmtTime(hpSeek.value);
      setHpProgress(hpSeek.value, currentDuration());
    });
    hpSeek.addEventListener('change', function () {
      seekToPlayback(hpSeek.value);
      setTimeout(function () { seekingHost = false; seekingLocal = false; }, 400);
    });
    var hpPrevBtn = document.getElementById('gp-hp-prev');
    var hpNextBtn = document.getElementById('gp-hp-next');
    if (hpPrevBtn) hpPrevBtn.addEventListener('click', playPrev);
    if (hpNextBtn) hpNextBtn.addEventListener('click', playNext);
    var lyOpenBtn = document.getElementById('ly-open-btn');
    if (lyOpenBtn) lyOpenBtn.addEventListener('click', function () {
      if (playerUI === 'host' && hostPlayerCaps.openPlayer) callHostPlayerUI('openPlayer', 'openPlayer');
      else openLyricPage();
    });

    // 收藏：把当前播放的歌曲导入宿主音乐库（宿主接管播放时没有可导入的条目）
    var likeBtn = document.getElementById('gp-hp-like');
    if (likeBtn) {
      likeBtn.addEventListener('click', function () {
        if (!currentPlayItem) {
          showToast('宿主接管播放时无需收藏', true);
          return;
        }
        if (likeBtn.dataset.busy === '1' || likeBtn.classList.contains('active')) return;
        likeBtn.dataset.busy = '1';
        doImport(currentPlayItem, null, null, function (err) {
          likeBtn.dataset.busy = '0';
          if (err) { showToast('收藏失败：' + (err.message || '未知错误'), true); return; }
          likeBtn.classList.add('active');
          likeBtn.querySelector('.material-symbols-outlined').textContent = 'favorite';
          likeBtn.title = '已收藏到音乐库';
          showToast('已收藏到音乐库');
        });
      });
    }
    if (hqBtn && hqPanelEl) {
      hqBtn.addEventListener('click', function () {
        if (playerUI === 'host' && hostPlayerCaps.openQueue) {
          callHostPlayerUI('openQueue', 'openQueue');
          return;
        }
        if (hqPanelEl.classList.contains('open')) closeHostQueue();
        else openHostQueue();
      });
    }
    if (hqCloseEl) hqCloseEl.addEventListener('click', closeHostQueue);
    // 点击面板与 ☰ 按钮以外的区域，或按 ESC，收起面板
    document.addEventListener('click', function (e) {
      if (!hqPanelEl || !hqPanelEl.classList.contains('open')) return;
      var t = e.target;
      if (t && t.closest && (t.closest('#gp-hostqueue') || t.closest('#gp-hq-btn') || t.closest('#ly-hq-btn'))) return;
      closeHostQueue();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeHostQueue();
    });
    if (hqListEl) {
      hqListEl.addEventListener('click', function (e) {
        var t = e.target;
        var del = t && t.closest ? t.closest('[data-hq-del]') : null;
        if (del) {
          e.stopPropagation();
          var sp0 = window.SongloftPlugin;
          var di = Number(del.getAttribute('data-hq-del'));
          // 移除后下标整体位移，必须重新拉取宿主状态再渲染
          if (sp0 && sp0.player) {
            Promise.resolve(sp0.player.removeFromQueue(di)).then(function () {
              return Promise.resolve(sp0.player.getState()).then(applyHostState);
            }).catch(function () {});
          }
          return;
        }
        var row = t && t.closest ? t.closest('[data-hq-i]') : null;
        if (!row) return;
        var it = hostQueue[Number(row.getAttribute('data-hq-i'))];
        if (!it) return;
        var sp = window.SongloftPlugin;
        if (sp && sp.player) Promise.resolve(sp.player.play(it.id)).catch(function () {});
      });
    }
  }

  function renderHostQueue() {
    if (!hqListEl) return;
    if (hqCountEl) hqCountEl.textContent = hostQueue.length ? hostQueue.length + ' 首' : '';
    if (!hostQueue.length) {
      hqListEl.innerHTML = '<div class="hq-empty">播放列表为空</div>';
      return;
    }
    var html = '';
    hostQueue.forEach(function (it, i) {
      var cur = i === hostQueueCur;
      // 加载失败只隐藏图片（保留元素），露出底层 ♪ 占位；下次重渲染会自动重试
      var coverSrc = hostCoverFor(it);
      var cover = coverSrc
        ? '<img src="' + escapeHtml(coverSrc) + '" alt="" onerror="this.style.display=\'none\'" />'
        : '';
      html += '<div class="hq-item' + (cur ? ' current' : '') + (cur && hostQueuePlaying ? ' playing' : '') + '" data-hq-i="' + i + '">'
        + '<div class="hq-cover">' + cover + '<span>♪</span>'
        + '<span class="hq-eq"><i></i><i></i><i></i></span></div>'
        + '<div class="hq-meta">'
        + '<div class="hq-title">' + escapeHtml(it.title || '未知') + '</div>'
        + '<div class="hq-artist">' + escapeHtml(it.artist || '未知歌手') + '</div>'
        + '</div>'
        + '<span class="hq-dur">' + (it.duration ? fmtTime(it.duration) : '') + '</span>'
        + '<button class="hq-del" data-hq-del="' + i + '" title="从列表移除">✕</button>'
        + '</div>';
    });
    hqListEl.innerHTML = html;
  }

  function hideHostQueue() {
    closeHostQueue();
    hostQueue = [];
    hostQueueCur = -1;
    hostQueuePlaying = false;
    hostQueueSig = '';
  }

  function activateHostSync(songId) {
    var sp = window.SongloftPlugin;
    if (!sp || !sp.player) return;
    takeoverActive = true;
    takeoverSongId = songId;
    ensureHostSyncControls();
    setTakeoverUI(true);
    loadHostCovers();
    stopHostSyncTimers();
    try { hostStateOff = sp.player.onStateChange(applyHostState); } catch (e) { hostStateOff = null; }
    // 兜底轮询：防止 onStateChange 在部分客户端版本上不推送进度
    hostPollTimer = setInterval(function () {
      if (!takeoverActive) return;
      Promise.resolve(sp.player.getState()).then(applyHostState).catch(function () {});
    }, 1000);
    Promise.resolve(sp.player.getState()).then(applyHostState).catch(function () {});
  }

  // 打开插件页 / 刷新页面后，把宿主当前的播放状态接回来：只要宿主有队列或当前歌曲，
  // 就进入接管态。否则刷新后插件播放条和播放队列会被清空（看起来像队列丢了）。
  // 宿主桥可能比页面脚本更晚注入，这里做有限次重试。
  function syncHostStateOnLoad(attempt) {
    if (takeoverActive) return;
    if (!gpAudio.paused) return; // 本页内置播放器正在播放时不抢占
    var sp = window.SongloftPlugin;
    var tries = attempt || 0;
    if (!sp || !sp.host || !sp.player) {
      if (tries < 60) {
        setTimeout(function () { syncHostStateOnLoad(tries + 1); }, 500);
      }
      return;
    }
    var avail;
    try { avail = sp.host.isAvailable ? sp.host.isAvailable() : true; } catch (e) { return; }
    Promise.resolve(avail).then(function (ok) {
      // 宿主桥刚注入时 isAvailable 可能短暂为 false，和 getState 一样重试
      if (!ok) {
        if (!takeoverActive && tries < 60) {
          setTimeout(function () { syncHostStateOnLoad(tries + 1); }, 500);
        }
        return;
      }
      return Promise.resolve(sp.player.getState()).then(function (s) {
        if (takeoverActive || !s) return;
        var hasQueue = !!(s.queue && s.queue.length);
        if (!s.current_song && !hasQueue) return;
        player.classList.add('active');
        // 传 null：首次状态回调会自行填充曲目信息并清空歌词
        activateHostSync(null);
      });
    }).catch(function () {
      // 宿主桥刚注入时 getState 可能还没就绪，重试几次
      if (!takeoverActive && tries < 20) {
        setTimeout(function () { syncHostStateOnLoad(tries + 1); }, 500);
      }
    });
  }

  // 当前播放条目（本地播放时才有；宿主接管播放时为空），供播放条「收藏」使用
  var currentPlayItem = null;

  // 点击列表播放按钮立刻进入 loading：音源解析 + 宿主写库有秒级延迟，
  // 不反馈会像"点了没反应"。capture 阶段先改图标，业务 onclick 随后执行。
  function clearPlayLoading() {
    Array.prototype.forEach.call(document.querySelectorAll('.item-action-btn.loading'), function (btn) {
      btn.classList.remove('loading');
      var icon = btn.querySelector('.material-symbols-outlined');
      if (icon) icon.textContent = 'play_arrow';
    });
  }
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('.item-action-btn') : null;
    if (!btn || btn.classList.contains('loading')) return;
    var icon = btn.querySelector('.material-symbols-outlined');
    if (!icon || icon.textContent.trim() !== 'play_arrow') return;
    btn.classList.add('loading');
    icon.textContent = 'progress_activity';
    // 兜底：解析失败/长时间无响应时也要恢复按钮，不能永久转圈
    setTimeout(function () {
      if (btn.classList.contains('loading')) clearPlayLoading();
    }, 12000);
  }, true);

  function resolveAndPlay(item, quality) {
    currentPlayItem = item || null;
    player.classList.add('active');
    gpTitle.textContent = item.title || '未知';
    gpArtist.textContent = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
    setBarCover(item.artwork || '');
    updateLyricPageMeta();
    fetchLyric(item, newLyricToken());

    // 宿主播放界面下强制走宿主播放：隐藏了插件播放条，内置 audio 没有操作入口
    var useHostPlayback = hostTakeover || (playerUI === 'host' && !hostCapUnsupported);
    if (useHostPlayback && window.SongloftPlugin) {
      var attempted = tryHostTakeover(item, quality, function (ok, data) {
        if (ok) {
          try { gpAudio.pause(); } catch (e) { /* ignore */ }
          activateHostSync(data.songId);
          clearPlayLoading();
          // 不自动打开宿主全屏页：宿主 openPlayer 默认落在歌词页，
          // 这里要保持停留在插件页，由宿主底部播放条接管展示。
        } else {
          deactivateHostSync();
          playWithAudio(item, quality);
        }
      });
      if (attempted) return;
    }
    playWithAudio(item, quality);
  }

  gpAudio.addEventListener('timeupdate', updateLyric);
  // 控制条常显：无论是否接管，都要在启动时绑定一次控制条交互并进入内置播放态
  ensureHostSyncControls();
  setTakeoverUI(false);
  ensureLyricPageControls();
  ensureBarExtras();
  // 刷新恢复不能挂在 /settings 请求上：该请求失败/变慢时队列会永久空着。
  // 这里无条件尝试接回宿主状态，函数内部自带宿主桥晚注入的重试与防重入。
  syncHostStateOnLoad();

  window.playSong = function (idx) {
    var item = lastResults[idx];
    if (!item) return;
    currentIdx = idx;
    highlightRow(idx);
    // 本地搜索结果直接播放宿主曲库地址，不走插件的 /source 解析
    if (item.type === 'local' || item.source === 'local') {
      homePlayHostSongAudio(item);
      return;
    }
    resolveAndPlay(item, defaultQuality);
  };

  gpAudio.addEventListener('error', function () {
    if (gpAudio.src) console.warn('[player] audio element error');
  });

  // --- 排行榜 ---
  var rankListEl = document.getElementById('rank-list');
  var rankTabsEl = document.getElementById('rank-tabs');
  var rankDetailEl = document.getElementById('rank-detail');
  var rankDetailTitle = document.getElementById('rank-detail-title');
  var rankDetailSongs = document.getElementById('rank-detail-songs');
  var allRankGroups = [];
  var currentRankPlatform = '';
  // 详情是从哪个 tab 打开的（home / rank），返回时据此回到上一页
  var rankDetailOrigin = null;

  function renderRankGroups(platform) {
    var filtered = platform ? allRankGroups.filter(function (g) { return g.platform === platform; }) : allRankGroups;
    if (filtered.length === 0) {
      rankListEl.innerHTML = '<div class="empty-state">该平台暂无榜单</div>';
      return;
    }
    var html = '';
    filtered.forEach(function (group) {
      if (group.title) {
        html += '<div class="rank-group-title">' + escapeHtml(group.title) + '</div>';
      }
      html += '<div class="rank-grid">';
      (group.items || []).forEach(function (item) {
        var safeName = escapeHtml(item.title || '未知');
        var safeDesc = escapeHtml(item.description || '');
        var cover = item.coverImg || '';
        var dataAttrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
          ' data-id="' + escapeHtml(item.id || '') + '"' +
          ' data-title="' + safeName + '"';
        var extraKeys = [];
        for (var k in item) {
          if (['id', 'title', 'description', 'coverImg', 'platform'].indexOf(k) === -1) {
            extraKeys.push(k + '=' + encodeURIComponent(String(item[k])));
          }
        }
        dataAttrs += ' data-extra="' + escapeHtml(extraKeys.join('&')) + '"';
        html += '<div class="rank-card" onclick="openTopList(this)" ' + dataAttrs + '>' +
          '<img class="rank-card-cover" src="' + (cover || '') + '" alt="' + safeName + '" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
          '<div class="rank-card-cover rank-card-cover-fallback" style="display:' + (cover ? 'none' : 'flex') + '"><span class="material-symbols-outlined">leaderboard</span></div>' +
          '<div class="rank-card-body"><h3>' + safeName + '</h3><p>' + safeDesc + '</p></div></div>';
      });
      html += '</div>';
    });
    rankListEl.innerHTML = html;
  }

  function loadRankLists() {
    rankDetailEl.style.display = 'none';
    rankListEl.style.display = '';
    var rankPageEl2 = document.querySelector('.tab-page[data-page="rank"]');
    if (rankPageEl2) rankPageEl2.classList.remove('detail-open');
    rankListEl.innerHTML = '<div class="empty-state">加载中...</div>';
    rankTabsEl.innerHTML = '';
    ajax('GET', '/top-lists', null, function (err, data) {
      if (err || !data) {
        rankListEl.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      allRankGroups = data.groups || [];
      if (allRankGroups.length === 0) {
        rankListEl.innerHTML = '<div class="empty-state">暂无榜单，请确认已安装支持榜单的插件</div>';
        return;
      }
      var platforms = [];
      var seen = {};
      allRankGroups.forEach(function (g) {
        if (!seen[g.platform]) {
          seen[g.platform] = true;
          platforms.push(g.platform);
        }
      });
      // 保留上次选中的平台，避免重进页面/打开详情时回落到第一个
      var activeRank = platforms.indexOf(currentRankPlatform) !== -1 ? currentRankPlatform : platforms[0];
      var tabsHtml = '';
      platforms.forEach(function (p) {
        tabsHtml += '<span class="rank-tab' + (p === activeRank ? ' active' : '') + '" data-rank-platform="' + escapeHtml(p) + '">' + escapeHtml(p) + '</span>';
      });
      rankTabsEl.innerHTML = tabsHtml;
      Array.from(rankTabsEl.children).forEach(function (tab) {
        tab.addEventListener('click', function () {
          var prev = rankTabsEl.querySelector('.active');
          if (prev) prev.classList.remove('active');
          tab.classList.add('active');
          currentRankPlatform = tab.getAttribute('data-rank-platform');
          renderRankGroups(currentRankPlatform);
        });
      });
      currentRankPlatform = activeRank;
      renderRankGroups(currentRankPlatform);
    });
  }

  var _rankCtx = { platform: '', id: '', extraStr: '', page: 1, isEnd: false, loading: false };

  // 详情页头部：从被点击的卡片上取封面/简介，填到 MusicSheetlikeView 风格的大头部
  function setDetailHead(coverId, descId, cardEl, fallbackIcon) {
    var coverBox = document.getElementById(coverId);
    if (coverBox) {
      coverBox.innerHTML = '';
      var img = cardEl ? cardEl.querySelector('img.rank-card-cover') : null;
      var src = img && img.style.display !== 'none' ? img.getAttribute('src') : '';
      if (src) {
        var im = document.createElement('img');
        im.src = src;
        im.alt = '';
        im.setAttribute('referrerpolicy', 'no-referrer');
        im.onerror = function () {
          coverBox.innerHTML = '<span class="material-symbols-outlined">' + fallbackIcon + '</span>';
        };
        coverBox.appendChild(im);
      } else {
        coverBox.innerHTML = '<span class="material-symbols-outlined">' + fallbackIcon + '</span>';
      }
    }
    var descBox = document.getElementById(descId);
    if (descBox) {
      var p = cardEl ? cardEl.querySelector('.rank-card-body p') : null;
      descBox.textContent = p ? p.textContent : '';
    }
  }

  window.openTopList = function (el) {
    // 首页的排行榜卡片也会调用这里：先切到排行榜页，否则详情会渲染在隐藏页里。
    // 记录来源 tab，返回时回到上一页（参考项目的 navigate(-1)）。
    var rankPageEl = document.querySelector('.tab-page[data-page="rank"]');
    var alreadyOnRank = !!(rankPageEl && rankPageEl.classList.contains('active'));
    var rankFromTab = alreadyOnRank ? 'rank' : getActiveTab();
    if (!alreadyOnRank) switchTab('rank');
    rankDetailOrigin = rankFromTab;

    _rankCtx.platform = el.getAttribute('data-platform');
    _rankCtx.id = el.getAttribute('data-id');
    _rankCtx.extraStr = el.getAttribute('data-extra') || '';
    _rankCtx.page = 1;
    _rankCtx.isEnd = false;
    _rankCtx.loading = false;

    var title = el.getAttribute('data-title');

    rankListEl.style.display = 'none';
    rankDetailEl.style.display = '';
    if (rankPageEl) rankPageEl.classList.add('detail-open');
    rankDetailTitle.textContent = title || '榜单详情';
    setDetailHead('rank-detail-cover', 'rank-detail-desc', el, 'leaderboard');
    var oldBatchBtn = document.getElementById('rank-batch-import-btn');
    if (!oldBatchBtn) {
      var hdr = document.querySelector('#rank-detail .msv-actions');
      if (hdr) {
        var bBtn = document.createElement('button');
        bBtn.className = 'btn btn-small btn-import';
        bBtn.id = 'rank-batch-import-btn';
        bBtn.textContent = '批量导入';
        bBtn.onclick = batchImportRankSongs;
        bBtn.style.display = 'none';
        hdr.appendChild(bBtn);
      }
    } else {
      oldBatchBtn.style.display = 'none';
    }

    rankDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
    window._rankSongs = [];
    _loadRankPage(true);
  };

  function _loadRankPage(reset) {
    if (_rankCtx.loading) return;
    if (!reset && _rankCtx.isEnd) return;
    _rankCtx.loading = true;

    if (reset) {
      rankDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
      window._rankSongs = [];
      _rankCtx.page = 1;
    } else {
      var loader = document.getElementById('rank-load-more');
      if (loader) loader.textContent = '加载中...';
    }

    var params = 'platform=' + encodeURIComponent(_rankCtx.platform) + '&id=' + encodeURIComponent(_rankCtx.id) + '&page=' + _rankCtx.page + '&pageSize=50';
    if (_rankCtx.extraStr) params += '&' + _rankCtx.extraStr;

    ajax('GET', '/top-list-detail?' + params, null, function (err, data) {
      _rankCtx.loading = false;
      if (err || !data) {
        if (reset) rankDetailSongs.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0 && reset) {
        rankDetailSongs.innerHTML = '<div class="empty-state">该榜单暂无歌曲</div>';
        return;
      }
      if (songs.length === 0) { _rankCtx.isEnd = true; return; }
      _rankCtx.isEnd = isEnd;
      _rankCtx.page++;

      var allSongs = reset ? [] : window._rankSongs;
      var startIdx = allSongs.length;
      var html = '';
      if (reset) {
        html = '<div class="music-list detail-song-list">' +
          '<div class="music-list-items rank-song-list">' +
          '<div class="music-list-colhead">' +
            '<div class="col-index"><input type="checkbox" id="rank-select-all" onchange="toggleAllRankSongs(this.checked)" /></div>' +
            '<div class="col-title">歌曲</div>' +
            '<div class="col-album">专辑</div>' +
            '<div class="col-platform">来源</div>' +
            '<div class="col-duration">时长</div>' +
            '<div class="col-actions"></div>' +
          '</div>';
      }
      songs.forEach(function (item, i) {
        var idx = startIdx + i;
        var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
        var album = item.album || '-';
        var q = topQuality(item.qualities);
        var qTag = q ? '<span class="quality-badge quality-tag q-' + q.key + '">' + q.label + '</span>' : '';
        var cover = item.artwork || '';
        var coverHtml = cover
          ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
          : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
        html += '<div class="music-list-item" id="rank-song-' + idx + '">' +
          '<div class="item-checkbox"><input type="checkbox" class="rank-song-cb" data-idx="' + idx + '" onchange="updateRankBatchBtn()" /></div>' +
          '<div class="item-cover">' + coverHtml + '</div>' +
          '<div class="item-info col-title"><div class="item-title">' + escapeHtml(item.title) + qTag + '</div>' +
            '<div class="item-artist">' + escapeHtml(artist) + '</div></div>' +
          '<div class="item-album col-album" title="' + escapeHtml(album) + '">' + escapeHtml(album) + '</div>' +
          '<div class="item-platform col-platform">' + escapeHtml(item.platform || '-') + '</div>' +
          '<div class="item-duration col-duration">' + searchDurationText(item.duration) + '</div>' +
          '<div class="item-actions col-actions">' +
            '<button class="item-action-btn" type="button" onclick="playRankSong(' + idx + ')" title="播放"><span class="material-symbols-outlined">play_arrow</span></button>' +
            '<button class="item-action-btn" type="button" onclick="importToSongloft(' + idx + ',\'rank-song-' + idx + '\')" title="导入到曲库"><span class="material-symbols-outlined">add</span></button>' +
          '</div></div>';
      });
      Array.prototype.push.apply(allSongs, songs);
      window._rankSongs = allSongs;

      if (reset) {
        html += '</div></div>';
        rankDetailSongs.innerHTML = html;
      } else {
        var rankListBody = document.querySelector('.rank-song-list');
        if (rankListBody) rankListBody.insertAdjacentHTML('beforeend', html);
      }
      updateRankBatchBtn();
      // 加载更多按钮
      var moreEl = document.getElementById('rank-load-more');
      if (!isEnd) {
        var moreHtml = '<div id="rank-load-more" class="empty-state" style="cursor:pointer;color:var(--primary)" onclick="window.loadMoreRankSongs()">点击加载更多</div>';
        if (reset) {
          rankDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        } else {
          if (moreEl) moreEl.textContent = '点击加载更多';
          else rankDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        }
      } else {
        if (moreEl) moreEl.remove();
      }
    });
  }

  window.loadMoreRankSongs = function () {
    _loadRankPage(false);
  };

  window.toggleAllRankSongs = function (checked) {
    var cbs = document.querySelectorAll('.rank-song-cb');
    cbs.forEach(function (cb) { cb.checked = checked; });
    updateRankBatchBtn();
  };

  window.updateRankBatchBtn = function () {
    var checked = document.querySelectorAll('.rank-song-cb:checked');
    var btn = document.getElementById('rank-batch-import-btn');
    if (btn) {
      btn.style.display = '';
      btn.textContent = checked.length > 0 ? ('批量导入 (' + checked.length + ')') : '批量导入 (全部)';
    }
  };

  window.batchImportRankSongs = function () {
    var btn = document.getElementById('rank-batch-import-btn');
    // 检查是否有已勾选的歌曲
    var checked = document.querySelectorAll('.rank-song-cb:checked');
    if (checked.length > 0) {
      // 有勾选：只导入勾选的歌曲
      var indices = [];
      checked.forEach(function (cb) { indices.push(parseInt(cb.getAttribute('data-idx'), 10)); });
      _showBatchPickerWithIndices(indices);
    } else {
      // 没勾选：加载全部歌曲后全部导入
      if (!_rankCtx.isEnd) {
        if (btn) btn.textContent = '加载全部歌曲...';
        _loadAllRankPages(function () {
          if (btn) btn.textContent = '批量导入';
          var allIndices = [];
          for (var i = 0; i < (window._rankSongs || []).length; i++) allIndices.push(i);
          document.querySelectorAll('.rank-song-cb').forEach(function (cb) { cb.checked = true; });
          updateRankBatchBtn();
          _showBatchPickerWithIndices(allIndices);
        });
      } else {
        var allIndices = [];
        for (var i = 0; i < (window._rankSongs || []).length; i++) allIndices.push(i);
        _showBatchPickerWithIndices(allIndices);
      }
    }
  };

  function _showBatchPickerWithIndices(indices) {
    if (!indices || indices.length === 0) return;
    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          _runBatchImport(indices, playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function _loadAllRankPages(cb) {
    if (_rankCtx.isEnd || _rankCtx.loading) { if (cb) cb(); return; }
    _rankCtx.loading = true;
    var params = 'platform=' + encodeURIComponent(_rankCtx.platform) + '&id=' + encodeURIComponent(_rankCtx.id) + '&page=' + _rankCtx.page;
    if (_rankCtx.extraStr) params += '&' + _rankCtx.extraStr;
    ajax('GET', '/top-list-detail?' + params, null, function (err, data) {
      _rankCtx.loading = false;
      if (err || !data) { if (cb) cb(); return; }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0) { _rankCtx.isEnd = true; if (cb) cb(); return; }
      _rankCtx.isEnd = isEnd;
      _rankCtx.page++;
      var allSongs = window._rankSongs;
      var startIdx = allSongs.length;
      Array.prototype.push.apply(allSongs, songs);
      window._rankSongs = allSongs;
      // 追加到DOM
      var rankListBody = document.querySelector('.rank-song-list');
      if (rankListBody) {
        var html = '';
        songs.forEach(function (item, i) {
          var idx = startIdx + i;
          var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
          var album = item.album || '-';
          var q = topQuality(item.qualities);
          var qTag = q ? '<span class="quality-badge quality-tag q-' + q.key + '">' + q.label + '</span>' : '';
          var cover = item.artwork || '';
          var coverHtml = cover
            ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
            : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
          html += '<div class="music-list-item" id="rank-song-' + idx + '">' +
            '<div class="item-checkbox"><input type="checkbox" class="rank-song-cb" data-idx="' + idx + '" onchange="updateRankBatchBtn()" checked /></div>' +
            '<div class="item-cover">' + coverHtml + '</div>' +
            '<div class="item-info col-title"><div class="item-title">' + escapeHtml(item.title) + qTag + '</div>' +
              '<div class="item-artist">' + escapeHtml(artist) + '</div></div>' +
            '<div class="item-album col-album" title="' + escapeHtml(album) + '">' + escapeHtml(album) + '</div>' +
            '<div class="item-platform col-platform">' + escapeHtml(item.platform || '-') + '</div>' +
            '<div class="item-duration col-duration">' + searchDurationText(item.duration) + '</div>' +
            '<div class="item-actions col-actions">' +
              '<button class="item-action-btn" type="button" onclick="playRankSong(' + idx + ')" title="播放"><span class="material-symbols-outlined">play_arrow</span></button>' +
              '<button class="item-action-btn" type="button" onclick="importToSongloft(' + idx + ',\'rank-song-' + idx + '\')" title="导入到曲库"><span class="material-symbols-outlined">add</span></button>' +
            '</div></div>';
        });
        rankListBody.insertAdjacentHTML('beforeend', html);
      }
      // 递归加载更多
      _loadAllRankPages(cb);
    });
  }

  function _showBatchPicker() {
    // 收集所有已加载的歌曲
    var totalSongs = window._rankSongs || [];
    if (totalSongs.length === 0) return;
    var indices = [];
    for (var i = 0; i < totalSongs.length; i++) indices.push(i);
    // 全选所有复选框
    document.querySelectorAll('.rank-song-cb').forEach(function (cb) { cb.checked = true; });
    updateRankBatchBtn();

    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          _runBatchImport(indices, playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function _runBatchImport(indices, playlistId) {
    var songs = window._rankSongs;
    if (!songs || indices.length === 0) return;
    var total = indices.length;
    var done = 0;
    var allSongIds = [];
    var importBtn = document.getElementById('rank-batch-import-btn');

    function onComplete() {
      if (importBtn) { importBtn.textContent = '已导入'; importBtn.classList.add('btn-imported'); }
      indices.forEach(function (idx) {
        var btn = document.querySelector('#rank-song-' + idx + ' .btn-import');
        if (btn) { btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
      });
      if (playlistId && allSongIds.length > 0) {
        addSongsToPlaylist(playlistId, allSongIds);
      }
    }

    function importOne(i) {
      if (i >= indices.length) { onComplete(); return; }
      var item = songs[indices[i]];
      if (!item) { importOne(i + 1); return; }
      if (importBtn) importBtn.textContent = '导入中 ' + (done + 1) + '/' + total;
      var duration = normalizeDuration(item.duration);
      var payload = [{
        title: item.title || '',
        artist: Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || ''),
        album: item.album || '',
        cover_url: item.artwork || '',
        url: '',
        duration: duration,
        dedup_key: item.id ? (item.platform + ':' + item.id) : '',
        plugin_entry_path: 'mfplus',
        source_data: JSON.stringify(item)
      }];
      ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
        var lyricText = '';
        if (!err && data && data.rawLrc) lyricText = data.rawLrc;
        payload[0].lyric = lyricText;
        var xhr = new XMLHttpRequest();
        xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
        xhr.setRequestHeader('Accept', 'application/json');
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onload = function () {
          done++;
          try {
            var r = JSON.parse(xhr.responseText);
            if (xhr.status === 201 && r.count > 0 && r.songs) {
              r.songs.forEach(function (s) { allSongIds.push(s.id); });
            }
          } catch (e) {}
          importOne(i + 1);
        };
        xhr.onerror = function () { done++; importOne(i + 1); };
        xhr.send(JSON.stringify(payload));
      });
    }

    function startImport() {
      importOne(0);
    }

    if (playlistId === 'new') {
      if (importBtn) importBtn.textContent = '创建歌单...';
      var name = document.getElementById('playlist-new-name').value.trim() || (songs[indices[0]] ? songs[indices[0]].title : '新歌单');
      var createXhr = new XMLHttpRequest();
      createXhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
      createXhr.setRequestHeader('Accept', 'application/json');
      createXhr.setRequestHeader('Content-Type', 'application/json');
      createXhr.onload = function () {
        try {
          var pl = JSON.parse(createXhr.responseText);
          if (createXhr.status === 201 && pl.id) {
            playlistId = pl.id;
            startImport();
          } else {
            if (importBtn) importBtn.textContent = '创建失败';
          }
        } catch (e) {
          if (importBtn) importBtn.textContent = '创建失败';
        }
      };
      createXhr.onerror = function () {
        if (importBtn) importBtn.textContent = '创建失败';
      };
      createXhr.send(JSON.stringify({ name: name, type: 'normal' }));
    } else {
      startImport();
    }
  };

  window.playRankSong = function (idx) {
    var songs = window._rankSongs;
    if (!songs || !songs[idx]) return;
    var item = songs[idx];
    lastResults = songs;
    currentIdx = idx;
    highlightRow(idx);
    resolveAndPlay(item, defaultQuality);
  };

  // skipNav=true 表示由导航/切页触发的清理，不执行“返回上一页”
  function hideRankDetail(skipNav) {
    rankDetailEl.style.display = 'none';
    rankListEl.style.display = '';
    var pageEl = document.querySelector('.tab-page[data-page="rank"]');
    if (pageEl) pageEl.classList.remove('detail-open');
    var origin = rankDetailOrigin;
    rankDetailOrigin = null;
    if (!skipNav && origin && origin !== 'rank') switchTab(origin);
  }

  document.getElementById('rank-back-btn').addEventListener('click', function () {
    hideRankDetail(false);
  });

  // --- 热门歌单（与排行榜逻辑一致：一次性获取所有启用插件的歌单，按平台tab切换） ---
  var hsListEl = document.getElementById('hs-list');
  var hsTagsEl = document.getElementById('hs-tags');
  var hsDetailEl = document.getElementById('hs-detail');
  var hsDetailTitle = document.getElementById('hs-detail-title');
  var hsDetailSongs = document.getElementById('hs-detail-songs');
  var allHsGroups = [];
  var currentHsPlatform = '';
  // 详情来源：home / hotsheet / home-search（搜索结果页打开）
  var hsDetailOrigin = null;
  var hsDetailOriginSearching = false;
  var hsCtx = { platform: '', id: '', page: 1, isEnd: false, loading: false };

  function renderHsGroups(platform) {
    var filtered = platform ? allHsGroups.filter(function (g) { return g.platform === platform; }) : allHsGroups;
    if (filtered.length === 0) {
      hsListEl.innerHTML = '<div class="empty-state">该平台暂无热门歌单</div>';
      return;
    }
    var html = '';
    filtered.forEach(function (group) {
      if (group.title) {
        html += '<div class="rank-group-title">' + escapeHtml(group.title) + '</div>';
      }
      html += '<div class="rank-grid">';
      (group.items || []).forEach(function (item) {
        var safeName = escapeHtml(item.title || '未知');
        var safeDesc = escapeHtml(item.description || '');
        var cover = item.coverImg || item.artwork || '';
        var dataAttrs = 'data-platform="' + escapeHtml(item.platform || '') + '"' +
          ' data-id="' + escapeHtml(item.id || '') + '"' +
          ' data-title="' + safeName + '"';
        var extraKeys = [];
        for (var k in item) {
          if (['id', 'title', 'description', 'coverImg', 'artwork', 'platform'].indexOf(k) === -1) {
            extraKeys.push(k + '=' + encodeURIComponent(String(item[k])));
          }
        }
        dataAttrs += ' data-extra="' + escapeHtml(extraKeys.join('&')) + '"';
        html += '<div class="rank-card" onclick="openHotSheet(this)" ' + dataAttrs + '>' +
          '<img class="rank-card-cover" src="' + (cover || '') + '" alt="' + safeName + '" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" />' +
          '<div class="rank-card-cover rank-card-cover-fallback" style="display:' + (cover ? 'none' : 'flex') + '"><span class="material-symbols-outlined">queue_music</span></div>' +
          '<div class="rank-card-body"><h3>' + safeName + '</h3><p>' + safeDesc + '</p></div></div>';
      });
      html += '</div>';
    });
    hsListEl.innerHTML = html;
  }

  function loadHotSheetLists() {
    hsDetailEl.style.display = 'none';
    hsListEl.style.display = '';
    var hsPageEl2 = document.querySelector('.tab-page[data-page="hotsheet"]');
    if (hsPageEl2) hsPageEl2.classList.remove('detail-open');
    hsListEl.innerHTML = '<div class="empty-state">加载中...</div>';
    hsTagsEl.innerHTML = '';
    ajax('GET', '/recommend-sheets', null, function (err, data) {
      if (err || !data) {
        hsListEl.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      allHsGroups = data.groups || [];
      if (allHsGroups.length === 0) {
        hsListEl.innerHTML = '<div class="empty-state">暂无热门歌单，请确认已安装支持热门歌单的插件</div>';
        return;
      }
      var platforms = [];
      var seen = {};
      allHsGroups.forEach(function (g) {
        if (!seen[g.platform]) {
          seen[g.platform] = true;
          platforms.push(g.platform);
        }
      });
      // 保留上次选中的平台，避免重进页面/打开详情时回落到第一个
      var activeHs = platforms.indexOf(currentHsPlatform) !== -1 ? currentHsPlatform : platforms[0];
      var tabsHtml = '';
      platforms.forEach(function (p) {
        tabsHtml += '<span class="rank-tab' + (p === activeHs ? ' active' : '') + '" data-hs-platform="' + escapeHtml(p) + '">' + escapeHtml(p) + '</span>';
      });
      hsTagsEl.innerHTML = tabsHtml;
      Array.from(hsTagsEl.children).forEach(function (tab) {
        tab.addEventListener('click', function () {
          var prev = hsTagsEl.querySelector('.active');
          if (prev) prev.classList.remove('active');
          tab.classList.add('active');
          currentHsPlatform = tab.getAttribute('data-hs-platform');
          renderHsGroups(currentHsPlatform);
        });
      });
      currentHsPlatform = activeHs;
      renderHsGroups(currentHsPlatform);
    });
  }

  window.openHotSheet = function (el) {
    // 已在“热门歌单”页时不再切换，否则会重载列表并覆盖详情（原 50ms 延时即为规避此问题）
    var hsPageEl = document.querySelector('.tab-page[data-page="hotsheet"]');
    var alreadyOnHs = !!(hsPageEl && hsPageEl.classList.contains('active'));
    // 记录来源：首页主内容 / 搜索结果页 / 热门歌单列表（须在 switchTab 前读取 searching）
    var hsFromTab = alreadyOnHs ? 'hotsheet' : getActiveTab();
    var hsFromSearching = !alreadyOnHs && document.body.classList.contains('searching');
    if (!alreadyOnHs) switchTab('hotsheet');
    hsDetailOrigin = hsFromTab;
    hsDetailOriginSearching = hsFromSearching;

    var openHsDetail = function () {
      hsCtx.platform = el.getAttribute('data-platform');
      hsCtx.id = el.getAttribute('data-id');
      hsCtx.extraStr = el.getAttribute('data-extra') || '';
      hsCtx.page = 1;
      hsCtx.isEnd = false;
      hsCtx.loading = false;
      var title = el.getAttribute('data-title');

      hsListEl.style.display = 'none';
      hsDetailEl.style.display = '';
      if (hsPageEl) hsPageEl.classList.add('detail-open');
      hsDetailTitle.textContent = title || '歌单详情';
      setDetailHead('hs-detail-cover', 'hs-detail-desc', el, 'queue_music');

      var oldBatchBtn = document.getElementById('hs-batch-import-btn');
      if (!oldBatchBtn) {
        var hdr = document.querySelector('#hs-detail .msv-actions');
        if (hdr) {
          var bBtn = document.createElement('button');
          bBtn.className = 'btn btn-small btn-import';
          bBtn.id = 'hs-batch-import-btn';
          bBtn.textContent = '批量导入';
          bBtn.onclick = batchImportHsSongs;
          bBtn.style.display = 'none';
          hdr.appendChild(bBtn);
        }
      } else {
        oldBatchBtn.style.display = 'none';
      }

      hsDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
      window._hsSongs = [];
      _loadHsPage(true);
    };
    // 页面未发生切换时立即打开详情，不需要等待列表重置
    if (alreadyOnHs) openHsDetail();
    else setTimeout(openHsDetail, 50);
  };

  function _loadHsPage(reset) {
    if (hsCtx.loading) return;
    if (!reset && hsCtx.isEnd) return;
    hsCtx.loading = true;
    if (reset) {
      hsDetailSongs.innerHTML = '<div class="empty-state">加载中...</div>';
      window._hsSongs = [];
      hsCtx.page = 1;
    } else {
      var loader = document.getElementById('hs-load-more');
      if (loader) loader.textContent = '加载中...';
    }
    var params = 'platform=' + encodeURIComponent(hsCtx.platform) + '&id=' + encodeURIComponent(hsCtx.id) + '&page=' + hsCtx.page + '&pageSize=50';
    if (hsCtx.extraStr) params += '&' + hsCtx.extraStr;
    ajax('GET', '/recommend-sheets/detail?' + params, null, function (err, data) {
      hsCtx.loading = false;
      if (err || !data) {
        if (reset) hsDetailSongs.innerHTML = '<div class="message error-message">加载失败</div>';
        return;
      }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0 && reset) {
        hsDetailSongs.innerHTML = '<div class="empty-state">该歌单暂无内容</div>';
        return;
      }
      if (songs.length === 0) { hsCtx.isEnd = true; return; }
      hsCtx.isEnd = isEnd;
      hsCtx.page++;
      var allSongs = reset ? [] : window._hsSongs;
      var startIdx = allSongs.length;
      var html = '';
      if (reset) {
        html = '<div class="music-list detail-song-list">' +
          '<div class="music-list-items hs-song-list">' +
          '<div class="music-list-colhead">' +
            '<div class="col-index"><input type="checkbox" id="hs-select-all" onchange="toggleAllHsSongs(this.checked)" /></div>' +
            '<div class="col-title">歌曲</div>' +
            '<div class="col-album">专辑</div>' +
            '<div class="col-platform">来源</div>' +
            '<div class="col-duration">时长</div>' +
            '<div class="col-actions"></div>' +
          '</div>';
      }
      songs.forEach(function (item, i) {
        var idx = startIdx + i;
        var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
        var album = item.album || '-';
        var cover = item.artwork || '';
        var coverHtml = cover
          ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
          : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
        html += '<div class="music-list-item" id="hs-song-' + idx + '">' +
          '<div class="item-checkbox"><input type="checkbox" class="hs-song-cb" data-idx="' + idx + '" onchange="updateHsBatchBtn()" /></div>' +
          '<div class="item-cover">' + coverHtml + '</div>' +
          '<div class="item-info col-title"><div class="item-title">' + escapeHtml(item.title) + '</div>' +
            '<div class="item-artist">' + escapeHtml(artist) + '</div></div>' +
          '<div class="item-album col-album" title="' + escapeHtml(album) + '">' + escapeHtml(album) + '</div>' +
          '<div class="item-platform col-platform">' + escapeHtml(item.platform || '-') + '</div>' +
          '<div class="item-duration col-duration">' + searchDurationText(item.duration) + '</div>' +
          '<div class="item-actions col-actions">' +
            '<button class="item-action-btn" type="button" onclick="playHsSong(' + idx + ')" title="播放"><span class="material-symbols-outlined">play_arrow</span></button>' +
            '<button class="item-action-btn" type="button" onclick="importToSongloft(' + idx + ',\'hs-song-' + idx + '\')" title="导入到曲库"><span class="material-symbols-outlined">add</span></button>' +
          '</div></div>';
      });
      Array.prototype.push.apply(allSongs, songs);
      window._hsSongs = allSongs;

      if (reset) {
        html += '</div></div>';
        hsDetailSongs.innerHTML = html;
      } else {
        var hsListBody = document.querySelector('.hs-song-list');
        if (hsListBody) hsListBody.insertAdjacentHTML('beforeend', html);
      }
      updateHsBatchBtn();
      // 加载更多按钮
      var moreEl = document.getElementById('hs-load-more');
      if (!isEnd) {
        var moreHtml = '<div id="hs-load-more" class="empty-state" style="cursor:pointer;color:var(--primary)" onclick="loadMoreHsSongs()">点击加载更多</div>';
        if (reset) {
          hsDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        } else {
          if (moreEl) moreEl.textContent = '点击加载更多';
          else hsDetailSongs.insertAdjacentHTML('beforeend', moreHtml);
        }
      } else {
        if (moreEl) moreEl.remove();
      }
    });
  }

  window.playHsSong = function (idx) {
    var songs = window._hsSongs;
    if (!songs || !songs[idx]) return;
    lastResults = songs;
    currentIdx = idx;
    resolveAndPlay(songs[idx], defaultQuality);
  }

  window.toggleAllHsSongs = function (checked) {
    var cbs = document.querySelectorAll('.hs-song-cb');
    cbs.forEach(function (cb) { cb.checked = checked; });
    updateHsBatchBtn();
  };

  window.updateHsBatchBtn = function () {
    var checked = document.querySelectorAll('.hs-song-cb:checked');
    var btn = document.getElementById('hs-batch-import-btn');
    if (btn) {
      btn.style.display = '';
      btn.textContent = checked.length > 0 ? ('批量导入 (' + checked.length + ')') : '批量导入 (全部)';
    }
  };

  window.loadMoreHsSongs = function () {
    _loadHsPage(false);
  };

  window.batchImportHsSongs = function () {
    var btn = document.getElementById('hs-batch-import-btn');
    var checked = document.querySelectorAll('.hs-song-cb:checked');
    if (checked.length > 0) {
      var indices = [];
      checked.forEach(function (cb) { indices.push(parseInt(cb.getAttribute('data-idx'), 10)); });
      _showHsBatchPickerWithIndices(indices);
    } else {
      if (!hsCtx.isEnd) {
        if (btn) btn.textContent = '加载全部歌曲...';
        _loadAllHsPages(function () {
          if (btn) btn.textContent = '批量导入';
          var allIndices = [];
          for (var i = 0; i < (window._hsSongs || []).length; i++) allIndices.push(i);
          document.querySelectorAll('.hs-song-cb').forEach(function (cb) { cb.checked = true; });
          updateHsBatchBtn();
          _showHsBatchPickerWithIndices(allIndices);
        });
      } else {
        var allIndices = [];
        for (var i = 0; i < (window._hsSongs || []).length; i++) allIndices.push(i);
        _showHsBatchPickerWithIndices(allIndices);
      }
    }
  };

  function _loadAllHsPages(cb) {
    if (hsCtx.isEnd || hsCtx.loading) { if (cb) cb(); return; }
    hsCtx.loading = true;
    var params = 'platform=' + encodeURIComponent(hsCtx.platform) + '&id=' + encodeURIComponent(hsCtx.id) + '&page=' + hsCtx.page + '&pageSize=50';
    if (hsCtx.extraStr) params += '&' + hsCtx.extraStr;

    ajax('GET', '/recommend-sheets/detail?' + params, null, function (err, data) {
      hsCtx.loading = false;
      if (err || !data) { if (cb) cb(); return; }
      var songs = data.songs || [];
      var isEnd = data.isEnd !== false;
      if (songs.length === 0) { hsCtx.isEnd = true; if (cb) cb(); return; }
      hsCtx.isEnd = isEnd;
      hsCtx.page++;
      var allSongs = window._hsSongs;
      var startIdx = allSongs.length;
      Array.prototype.push.apply(allSongs, songs);
      window._hsSongs = allSongs;
      var hsListBody = document.querySelector('.hs-song-list');
      if (hsListBody) {
        var html = '';
        songs.forEach(function (item, i) {
          var idx = startIdx + i;
          var artist = Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || '');
          var album = item.album || '-';
          var cover = item.artwork || '';
          var coverHtml = cover
            ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
            : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
          html += '<div class="music-list-item" id="hs-song-' + idx + '">' +
            '<div class="item-checkbox"><input type="checkbox" class="hs-song-cb" data-idx="' + idx + '" onchange="updateHsBatchBtn()" checked /></div>' +
            '<div class="item-cover">' + coverHtml + '</div>' +
            '<div class="item-info col-title"><div class="item-title">' + escapeHtml(item.title) + '</div>' +
              '<div class="item-artist">' + escapeHtml(artist) + '</div></div>' +
            '<div class="item-album col-album" title="' + escapeHtml(album) + '">' + escapeHtml(album) + '</div>' +
            '<div class="item-platform col-platform">' + escapeHtml(item.platform || '-') + '</div>' +
            '<div class="item-duration col-duration">' + searchDurationText(item.duration) + '</div>' +
            '<div class="item-actions col-actions">' +
              '<button class="item-action-btn" type="button" onclick="playHsSong(' + idx + ')" title="播放"><span class="material-symbols-outlined">play_arrow</span></button>' +
              '<button class="item-action-btn" type="button" onclick="importToSongloft(' + idx + ',\'hs-song-' + idx + '\')" title="导入到曲库"><span class="material-symbols-outlined">add</span></button>' +
            '</div></div>';
        });
        hsListBody.insertAdjacentHTML('beforeend', html);
      }
      _loadAllHsPages(cb);
    });
  }

  function _showHsBatchPickerWithIndices(indices) {
    if (!indices || indices.length === 0) return;
    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';

    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          _runHsBatchImport(indices, playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function _runHsBatchImport(indices, playlistId) {
    var songs = window._hsSongs;
    if (!songs || indices.length === 0) return;
    var total = indices.length;
    var done = 0;
    var allSongIds = [];
    var importBtn = document.getElementById('hs-batch-import-btn');

    function onComplete() {
      if (importBtn) { importBtn.textContent = '已导入'; importBtn.classList.add('btn-imported'); }
      indices.forEach(function (idx) {
        var btn = document.querySelector('#hs-song-' + idx + ' .btn-import');
        if (btn) { btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
      });
      if (playlistId && allSongIds.length > 0) {
        addSongsToPlaylist(playlistId, allSongIds);
      }
    }

    function importOne(i) {
      if (i >= indices.length) { onComplete(); return; }
      var item = songs[indices[i]];
      if (!item) { importOne(i + 1); return; }
      if (importBtn) importBtn.textContent = '导入中 ' + (done + 1) + '/' + total;
      var duration = normalizeDuration(item.duration);
      var payload = [{
        title: item.title || '',
        artist: Array.isArray(item.artist) ? item.artist.join(', ') : (item.artist || ''),
        album: item.album || '',
        cover_url: item.artwork || '',
        url: '',
        duration: duration,
        dedup_key: item.id ? (item.platform + ':' + item.id) : '',
        plugin_entry_path: 'mfplus',
        source_data: JSON.stringify(item)
      }];
      ajax('POST', '/lyric', { musicItem: item }, function (err, data) {
        var lyricText = '';
        if (!err && data && data.rawLrc) lyricText = data.rawLrc;
        payload[0].lyric = lyricText;
        var xhr = new XMLHttpRequest();
        xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
        xhr.setRequestHeader('Accept', 'application/json');
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.onload = function () {
          done++;
          try {
            var r = JSON.parse(xhr.responseText);
            if (xhr.status === 201 && r.count > 0 && r.songs) {
              r.songs.forEach(function (s) { allSongIds.push(s.id); });
            }
          } catch (e) {}
          importOne(i + 1);
        };
        xhr.onerror = function () { done++; importOne(i + 1); };
        xhr.send(JSON.stringify(payload));
      });
    }

    function startImport() {
      importOne(0);
    }

    if (playlistId === 'new') {
      if (importBtn) importBtn.textContent = '创建歌单...';
      var name = document.getElementById('playlist-new-name').value.trim() || (songs[indices[0]] ? songs[indices[0]].title : '新歌单');
      var createXhr = new XMLHttpRequest();
      createXhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
      createXhr.setRequestHeader('Accept', 'application/json');
      createXhr.setRequestHeader('Content-Type', 'application/json');
      createXhr.onload = function () {
        try {
          var pl = JSON.parse(createXhr.responseText);
          if (createXhr.status === 201 && pl.id) {
            playlistId = pl.id;
            startImport();
          } else {
            if (importBtn) importBtn.textContent = '创建失败';
          }
        } catch (e) {
          if (importBtn) importBtn.textContent = '创建失败';
        }
      };
      createXhr.onerror = function () {
        if (importBtn) importBtn.textContent = '创建失败';
      };
      createXhr.send(JSON.stringify({ name: name, type: 'normal' }));
    } else {
      startImport();
    }
  }

  // skipNav=true 表示由导航/切页触发的清理，不执行“返回上一页”
  function hideHotSheetDetail(skipNav) {
    hsDetailEl.style.display = 'none';
    hsListEl.style.display = '';
    var pageEl = document.querySelector('.tab-page[data-page="hotsheet"]');
    if (pageEl) pageEl.classList.remove('detail-open');
    var batchBtn = document.getElementById('hs-batch-import-btn');
    if (batchBtn) batchBtn.style.display = 'none';

    var origin = hsDetailOrigin;
    var searching = hsDetailOriginSearching;
    hsDetailOrigin = null;
    hsDetailOriginSearching = false;
    if (skipNav || !origin || origin === 'hotsheet') return;
    if (origin === 'home' && searching) {
      // 搜索结果页打开的：回到首页 tab 并恢复搜索结果，而不是首页主内容
      applyTab('home');
      homeHideMain();
      showSearchPage();
    } else {
      switchTab(origin);
    }
  }

  document.getElementById('hs-back-btn').addEventListener('click', function () {
    hideHotSheetDetail(false);
  });

  // --- 用户变量编辑 ---
  var editingVarsUrl = '';

  window.openVarsModal = function (url, platform) {
    editingVarsUrl = url;
    document.getElementById('vars-modal-title').textContent = '变量设置 - ' + platform;
    document.getElementById('vars-editor').value = '';
    document.getElementById('vars-status').innerHTML = '';
    document.getElementById('vars-modal').style.display = 'flex';
    ajax('GET', '/plugin-vars?url=' + encodeURIComponent(url), null, function (err, data) {
      if (err || !data || data.error) {
        document.getElementById('vars-editor').value = '{\n  "error": "无法加载变量"\n}';
        return;
      }
      document.getElementById('vars-editor').value = JSON.stringify(data.variables || {}, null, 2);
    });
  };

  window.closeVarsModal = function () {
    document.getElementById('vars-modal').style.display = 'none';
    editingVarsUrl = '';
  };

  window.saveVars = function () {
    var text = document.getElementById('vars-editor').value.trim();
    var varsEl = document.getElementById('vars-status');
    var saveBtn = document.getElementById('vars-save-btn');
    try {
      var parsed = text ? JSON.parse(text) : {};
      if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('必须是一个 JSON 对象');
      }
      saveBtn.disabled = true;
      ajax('PUT', '/plugin-vars', { url: editingVarsUrl, variables: parsed }, function (err, data) {
        saveBtn.disabled = false;
        if (err || !data || !data.success) {
          varsEl.innerHTML = '<div class="message error-message">保存失败</div>';
        } else {
          varsEl.innerHTML = '<div class="message success-message">保存成功</div>';
        }
      });
    } catch (e) {
      varsEl.innerHTML = '<div class="message error-message">JSON 格式错误: ' + e.message + '</div>';
    }
  };

  // 点击遮罩层关闭弹窗
  document.getElementById('vars-modal').addEventListener('click', function (e) {
    if (e.target === this) closeVarsModal();
  });

  // --- 订阅设置（服务端持久化） ---
  var subscriptions = [];
  var editingSubIdx = -1; // 当前正在编辑的订阅索引，-1 表示新增模式

  function loadSubscriptions(cb) {
    ajax('GET', '/subscriptions', null, function (err, data) {
      if (err || !data) {
        subscriptions = [];
      } else {
        subscriptions = data.subscriptions || [];
      }
      if (cb) cb();
    });
  }

  function renderSubList() {
    var listEl = document.getElementById('sub-list');
    if (!listEl) return;
    if (subscriptions.length === 0) {
      listEl.innerHTML = '<div class="empty-state">暂无订阅源，添加一个订阅链接以批量管理插件</div>';
      return;
    }
    var html = '';
    subscriptions.forEach(function (sub, idx) {
      var url = sub.url || '';
      var updatedAt = sub.updatedAt ? new Date(sub.updatedAt).toLocaleString() : '未更新';
      var count = typeof sub.pluginCount === 'number' && sub.pluginCount > 0 ? sub.pluginCount + ' 个插件' : '';
      var meta = count ? (count + ' · 更新于 ' + updatedAt) : ('更新于 ' + updatedAt);
      var editingCls = idx === editingSubIdx ? ' editing' : '';
      html += '<div class="sub-item' + editingCls + '">' +
        '<div class="sub-item-icon">&#128246;</div>' +
        '<div class="sub-item-info">' +
          '<div class="sub-item-url">' + escapeHtml(url) + '</div>' +
          '<div class="sub-item-meta">' + escapeHtml(meta) + '</div>' +
        '</div>' +
        '<button class="sub-item-btn" title="修改订阅地址" onclick="editSubscription(' + idx + ')">&#9998;</button>' +
        '<button class="sub-item-btn sub-item-remove" title="删除订阅" onclick="removeSubscription(' + idx + ')">&times;</button>' +
      '</div>';
    });
    listEl.innerHTML = html;
  }

  // 切换输入区为"新增"或"编辑"模式
  function updateInputMode() {
    var addBtn = document.getElementById('sub-add-btn');
    var cancelBtn = document.getElementById('sub-cancel-btn');
    var inputRow = document.querySelector('.sub-input-row');
    var input = document.getElementById('sub-url-input');
    if (editingSubIdx >= 0) {
      addBtn.textContent = '保存修改';
      addBtn.classList.add('btn-import');
      cancelBtn.style.display = '';
      inputRow.classList.add('editing');
      input.focus();
    } else {
      addBtn.textContent = '+ 添加订阅';
      addBtn.classList.remove('btn-import');
      cancelBtn.style.display = 'none';
      inputRow.classList.remove('editing');
    }
  }

  // 取消编辑，回到新增模式
  window.cancelEdit = function () {
    editingSubIdx = -1;
    document.getElementById('sub-url-input').value = '';
    updateInputMode();
    renderSubList();
  };

  window.openSubModal = function () {
    document.getElementById('sub-modal').style.display = 'flex';
    editingSubIdx = -1;
    document.getElementById('sub-url-input').value = '';
    updateInputMode();
    loadSubscriptions(function () {
      renderSubList();
    });
  };

  window.openSubModalAndUpdate = function () {
    openSubModal();
    setTimeout(function () { updateAllSubscriptions(); }, 300);
  };

  window.closeSubModal = function () {
    document.getElementById('sub-modal').style.display = 'none';
    editingSubIdx = -1;
  };

  document.getElementById('sub-modal').addEventListener('click', function (e) {
    if (e.target === this) closeSubModal();
  });

  // 点击修改：把订阅地址填入输入框，进入编辑模式
  window.editSubscription = function (idx) {
    var sub = subscriptions[idx];
    if (!sub) return;
    editingSubIdx = idx;
    document.getElementById('sub-url-input').value = sub.url;
    updateInputMode();
    renderSubList();
  };

  window.addSubscription = function () {
    var input = document.getElementById('sub-url-input');
    var url = (input.value || '').trim();
    if (!url) {
      alert('请输入订阅链接');
      return;
    }
    // 编辑模式：更新订阅地址
    if (editingSubIdx >= 0) {
      var oldSub = subscriptions[editingSubIdx];
      if (!oldSub) { cancelEdit(); return; }
      if (url === oldSub.url) {
        // 地址未改动，直接退出编辑
        cancelEdit();
        return;
      }
      ajax('PUT', '/subscriptions', { url: oldSub.url, newUrl: url }, function (err, data) {
        if (err || !data) {
          alert('修改失败（网络错误）');
          return;
        }
        if (data.error) {
          alert(data.error);
          return;
        }
        if (!data.success) {
          alert('修改失败');
          return;
        }
        // 更新本地数据
        subscriptions[editingSubIdx] = data.subscription;
        cancelEdit();
      });
      return;
    }
    // 新增模式
    ajax('POST', '/subscriptions', { url: url }, function (err, data) {
      if (err || !data) {
        alert('添加失败（网络错误）');
        return;
      }
      if (data.error) {
        alert(data.error);
        return;
      }
      if (!data.success) {
        alert('添加失败');
        return;
      }
      subscriptions.push(data.subscription);
      input.value = '';
      renderSubList();
      // 自动更新该订阅
      updateSubscription(subscriptions.length - 1);
    });
  };

  window.removeSubscription = function (idx) {
    var sub = subscriptions[idx];
    if (!sub) return;
    if (!confirm('确认删除此订阅源？')) return;
    ajax('DELETE', '/subscriptions', { url: sub.url }, function (err, data) {
      if (err || !data || !data.success) {
        alert('删除失败');
        return;
      }
      subscriptions.splice(idx, 1);
      renderSubList();
    });
  };

  // 从订阅地址获取插件 URL 列表
  function fetchSubPlugins(url, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        // 支持多种格式：数组、{plugins:[]}、{data:[]}
        var list = [];
        if (Array.isArray(data)) {
          list = data;
        } else if (Array.isArray(data.plugins)) {
          list = data.plugins;
        } else if (Array.isArray(data.data)) {
          list = data.data;
        } else if (Array.isArray(data.list)) {
          list = data.list;
        }
        // 提取 URL：字符串直接用，对象取 url/link/uri 字段
        var urls = list.map(function (item) {
          if (typeof item === 'string') return item;
          return item.url || item.link || item.uri || '';
        }).filter(function (u) { return u && /^https?:\/\//i.test(u); });
        callback(null, urls);
      } catch (e) {
        callback(e, null);
      }
    };
    xhr.onerror = function () {
      callback(new Error('网络错误'), null);
    };
    xhr.send();
  }

  // 更新单个订阅（拉取插件列表并批量安装）
  function updateSubscription(idx, cb) {
    var sub = subscriptions[idx];
    if (!sub) { if (cb) cb(); return; }
    fetchSubPlugins(sub.url, function (err, urls) {
      if (err) {
        alert('订阅 ' + sub.url + ' 获取失败：' + err.message);
        if (cb) cb(err);
        return;
      }
      // 更新服务端的订阅记录（插件数量、更新时间）
      ajax('PUT', '/subscriptions', { url: sub.url, pluginCount: urls.length }, function () {
        sub.updatedAt = Date.now();
        sub.pluginCount = urls.length;
        renderSubList();
      });
      // 依次安装/更新插件
      var i = 0;
      function installNext() {
        if (i >= urls.length) {
          loadPluginList();
          if (cb) cb(null, urls.length);
          return;
        }
        ajax('POST', '/plugins', { url: urls[i], force: true }, function () {
          i++;
          installNext();
        });
      }
      installNext();
    });
  }

  window.updateAllSubscriptions = function () {
    if (subscriptions.length === 0) {
      showToast('暂无订阅源', true);
      return;
    }
    var btn = document.querySelector('#sub-modal .modal-footer .btn');
    var progressWrap = document.getElementById('sub-update-progress');
    var progressBar = document.getElementById('sub-update-bar');
    var progressText = document.getElementById('sub-update-text');
    var progressCount = document.getElementById('sub-update-count');

    btn.disabled = true;
    progressWrap.style.display = '';
    progressBar.style.width = '0%';
    progressCount.textContent = '0/' + subscriptions.length;

    var done = 0;
    var total = subscriptions.length;
    function next() {
      if (done >= total) {
        btn.disabled = false;
        progressText.textContent = '全部订阅已更新完成';
        progressBar.style.width = '100%';
        progressCount.textContent = total + '/' + total;
        setTimeout(function () { progressWrap.style.display = 'none'; }, 3000);
        return;
      }
      var sub = subscriptions[done];
      progressText.textContent = '正在更新：' + (sub.name || sub.url);
      updateSubscription(done, function () {
        done++;
        var pct = Math.round(done / total * 100);
        progressBar.style.width = pct + '%';
        progressCount.textContent = done + '/' + total;
        next();
      });
    }
    next();
  };

  // ===== 三方歌单导入 =====
  var tpSongs = [];
  var tpSelectedSongs = [];
  var _tpMatchCache = {};
  var _tpImportState = null;

  function switchToTpTab() {
    // no-op on tab switch
  }

  // 三方平台切换：更新 placeholder 与提示
  var tpPlatformHints = {
    kugou: {
      placeholder: '粘贴酷狗歌单链接或输入酷狗码（纯数字）',
      hint: '支持酷狗概念版/标准版歌单链接，或直接输入酷狗码（纯数字）'
    },
    kuwo: {
      placeholder: '粘贴酷我歌单分享链接，如 https://m.kuwo.cn/newh5app/playlist_detail/xxx',
      hint: '支持酷我音乐歌单分享链接（如 m.kuwo.cn/newh5app/playlist_detail/xxx）'
    },
    netease: {
      placeholder: '粘贴网易云歌单分享链接，如 https://music.163.com/#/playlist?id=xxx',
      hint: '支持网易云音乐歌单分享链接（如 music.163.com/playlist?id=xxx），可直接输入歌单ID'
    },
    qq: {
      placeholder: '粘贴QQ音乐歌单链接或短链',
      hint: '支持 y.qq.com/i2.y.qq.com 歌单直链、c6.y.qq.com 短链，或直接输入歌单ID'
    }
  };
  var tpPlatformEl = document.getElementById('tp-platform');
  var tpUrlEl = document.getElementById('tp-url');
  var tpHintEl = document.getElementById('tp-hint');
  function updateTpPlatformUI() {
    var p = tpPlatformEl.value || 'kugou';
    var cfg = tpPlatformHints[p] || tpPlatformHints.kugou;
    tpUrlEl.placeholder = cfg.placeholder;
    if (tpHintEl) tpHintEl.textContent = cfg.hint;
  }
  tpPlatformEl.addEventListener('change', updateTpPlatformUI);
  updateTpPlatformUI();

  document.getElementById('tp-parse-btn').addEventListener('click', async function () {
    var url = tpUrlEl.value.trim();
    if (!url) { alert('请输入歌单链接'); return; }
    var platform = tpPlatformEl.value || 'kugou';
    var btn = document.getElementById('tp-parse-btn');
    btn.disabled = true; btn.textContent = '解析中...';
    try {
      var resp = await fetch(apiUrl('/api/third-party/parse'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url, platform: platform }) });
      var data = await resp.json();
      if (data.error) { alert('解析失败: ' + data.error); return; }
      tpSongs = data.songs || [];
      tpSelectedSongs = [];
      _tpMatchCache = {};
      document.getElementById('tp-list-title').textContent = data.playlistName ? ('歌曲列表 (' + data.playlistName + ') - ' + tpSongs.length + ' 首') : ('歌曲列表 (' + tpSongs.length + ' 首)');
      renderTpSongList();
      document.getElementById('tp-list').style.display = '';
    } catch (e) { alert('解析失败: ' + String(e)); }
    finally { btn.disabled = false; btn.textContent = '解析歌单'; }
  });

  document.getElementById('tp-clear-btn').addEventListener('click', function () {
    document.getElementById('tp-url').value = '';
    document.getElementById('tp-list').style.display = 'none';
    tpSongs = []; tpSelectedSongs = []; _tpMatchCache = {};
  });

  function renderTpSongList() {
    var container = document.getElementById('tp-song-list');
    if (!tpSongs.length) { container.innerHTML = '<div class="empty-state">歌单为空</div>'; return; }
    var html = '<div class="music-list detail-song-list">' +
      '<div class="music-list-items tp-song-list-body">' +
      '<div class="music-list-colhead">' +
        '<div class="col-index"><input type="checkbox" id="tp-select-all-header" onchange="toggleAllTpSongs(this.checked)" /></div>' +
        '<div class="col-title">歌曲</div>' +
        '<div class="col-album">专辑</div>' +
        '<div class="col-duration">时长</div>' +
        '<div class="col-actions"></div>' +
      '</div>';
    tpSongs.forEach(function (item, idx) {
      var artist = item.singer || '';
      var album = item.albumName || '-';
      var cover = item.cover || '';
      var coverHtml = cover
        ? '<img src="' + escapeHtml(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'flex\'" /><div class="item-cover-placeholder" style="display:none"><span class="material-symbols-outlined">music_note</span></div>'
        : '<div class="item-cover-placeholder"><span class="material-symbols-outlined">music_note</span></div>';
      html += '<div class="music-list-item" id="tp-row-' + idx + '">' +
        '<div class="item-checkbox"><input type="checkbox" class="tp-song-cb" data-idx="' + idx + '" onchange="onTpCbChange(' + idx + ', this.checked)" /></div>' +
        '<div class="item-cover">' + coverHtml + '</div>' +
        '<div class="item-info col-title"><div class="item-title">' + escapeHtml(item.name || '未知') + '</div>' +
          '<div class="item-artist">' + escapeHtml(artist) + '</div></div>' +
        '<div class="item-album col-album" title="' + escapeHtml(album) + '">' + escapeHtml(album) + '</div>' +
        '<div class="item-duration col-duration">' + searchDurationText(item.duration) + '</div>' +
        '<div class="item-actions col-actions">' +
          '<button class="item-action-btn" type="button" onclick="playTpSong(' + idx + ', this)" title="播放"><span class="material-symbols-outlined">play_arrow</span></button>' +
          '<button class="item-action-btn btn-import" type="button" onclick="tpImportOne(' + idx + ', this)" title="导入"><span class="material-symbols-outlined">add</span></button>' +
        '</div></div>';
    });
    html += '</div></div>';
    container.innerHTML = html;
    updateTpSelectedCount();
  }

  window.onTpCbChange = function (idx, checked) {
    var song = tpSongs[idx];
    if (checked) {
      if (tpSelectedSongs.indexOf(song) === -1) tpSelectedSongs.push(song);
    } else {
      tpSelectedSongs = tpSelectedSongs.filter(function (s) { return s !== song; });
    }
    updateTpSelectedCount();
  };

  window.toggleAllTpSongs = function (checked) {
    if (checked) {
      tpSelectedSongs = tpSongs.slice();
    } else {
      tpSelectedSongs = [];
    }
    updateTpSelectedCount();
  };

  // 单曲导入：先弹窗选歌单，确认后匹配并导入
  window.tpImportOne = function (idx, btn) {
    var song = tpSongs[idx];
    if (!song) return;
    _tpImportState = { songs: [song], total: 1, matched: [], failed: [], localMatched: 0, pluginMatched: 0, localSkipped: 0, sourceButtons: [btn] };
    showTpPlaylistPicker();
  };

  // 批量导入：先弹窗选歌单，确认后批量匹配并导入
  document.getElementById('tp-batch-import-btn').addEventListener('click', function () {
    var checked = document.querySelectorAll('#tp-song-list .tp-song-cb:checked');
    if (checked.length === 0) { showToast('请先勾选歌曲', true); return; }
    var selectedSongs = [];
    checked.forEach(function (cb) { var idx = parseInt(cb.getAttribute('data-idx'), 10); if (tpSongs[idx]) selectedSongs.push(tpSongs[idx]); });
    if (selectedSongs.length === 0) return;
    // 收集对应的行按钮用于状态更新
    var buttons = [];
    selectedSongs.forEach(function (s) {
      var rowIdx = tpSongs.indexOf(s);
      var row = rowIdx >= 0 ? document.getElementById('tp-row-' + rowIdx) : null;
      if (row) {
        var b = row.querySelector('.btn-import');
        if (b) buttons.push(b);
      }
    });
    _tpImportState = { songs: selectedSongs, total: selectedSongs.length, matched: [], failed: [], localMatched: 0, pluginMatched: 0, localSkipped: 0, sourceButtons: buttons };
    showTpPlaylistPicker();
  });

  function showTpPlaylistPicker() {
    var listEl = document.getElementById('playlist-list');
    listEl.innerHTML = '<div class="empty-state">加载中...</div>';
    document.getElementById('playlist-modal').style.display = 'flex';
    _pickerState.playlistId = null;

    // 复用统一的歌单列表 API 与 renderPlaylistList
    var xhr = new XMLHttpRequest();
    xhr.open('GET', songloftApiUrl('/api/v1/playlists'), true);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        var playlists = data.playlists || data.data || [];
        renderPlaylistList(playlists);
        // 默认选中"不导入歌单"
        selectPlaylist('');
        // 覆盖确认函数，执行三方导入后恢复
        var origConfirm = window.confirmPlaylistImport;
        window.confirmPlaylistImport = function () {
          var playlistId = _pickerState.playlistId;
          if (playlistId === 'new') {
            var name = document.getElementById('playlist-new-name').value.trim();
            if (!name) { alert('请输入歌单名称'); return; }
          }
          closePlaylistModal();
          executeTpImport(playlistId);
          window.confirmPlaylistImport = origConfirm;
        };
      } catch (e) {
        listEl.innerHTML = '<div class="message error-message">加载歌单失败</div>';
      }
    };
    xhr.onerror = function () {
      listEl.innerHTML = '<div class="message error-message">网络错误</div>';
    };
    xhr.send();
  }

  function executeTpImport(playlistId) {
    var importBtn = document.getElementById('tp-batch-import-btn');
    var songs = _tpImportState.songs || [];
    var total = songs.length;
    var matched = [];
    var failed = [];
    var allSongIds = [];
    var localMatched = 0, pluginMatched = 0, localSkipped = 0, done = 0;
    var sourceButtons = _tpImportState.sourceButtons || [];

    // 标记按钮为匹配/导入中
    if (importBtn) { importBtn.disabled = true; importBtn.textContent = '匹配中...'; }
    sourceButtons.forEach(function (b) { if (b) { b.disabled = true; b.textContent = '匹配中...'; } });

    function setBtnText() {
      if (importBtn) importBtn.textContent = (done < total ? '匹配中 ' : '导入中 ') + (Math.min(done, total)) + '/' + total;
    }

    function onComplete() {
      // 处理新建歌单后添加歌曲
      function finish() {
        if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
        sourceButtons.forEach(function (b) { if (b) { b.disabled = false; b.textContent = '已导入'; b.classList.add('btn-imported'); } });
        if (targetPlaylistId && allSongIds.length > 0) {
          addSongsToPlaylist(targetPlaylistId, allSongIds);
        }
        var msg = '导入完成！共 ' + total + ' 首';
        if (localSkipped > 0) msg += '，本地已存在 ' + localSkipped + ' 首';
        var newCount = allSongIds.length - localSkipped;
        if (newCount > 0) msg += '，新导入 ' + newCount + ' 首';
        if (failed.length > 0) msg += '，' + failed.length + ' 首未匹配';
        showToast(msg);
        tpSelectedSongs = [];
        updateTpSelectedCount();
        _tpImportState = null;
      }

      var targetPlaylistId = playlistId;
      if (playlistId === 'new') {
        var defaultName = (songs[0] && songs[0].name) ? songs[0].name : '三方歌单导入';
        var newName = document.getElementById('playlist-new-name').value.trim() || defaultName;
        if (importBtn) importBtn.textContent = '创建歌单...';
        var createXhr = new XMLHttpRequest();
        createXhr.open('POST', songloftApiUrl('/api/v1/playlists'), true);
        createXhr.setRequestHeader('Accept', 'application/json');
        createXhr.setRequestHeader('Content-Type', 'application/json');
        createXhr.onload = function () {
          try {
            var pl = JSON.parse(createXhr.responseText);
            if (createXhr.status === 201 && pl.id) {
              targetPlaylistId = pl.id;
              finish();
            } else {
              if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
              sourceButtons.forEach(function (b) { if (b) { b.disabled = false; b.textContent = '导入'; } });
              showToast('创建歌单失败', true);
            }
          } catch (e) {
            if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
            showToast('创建歌单失败', true);
          }
        };
        createXhr.onerror = function () {
          if (importBtn) { importBtn.disabled = false; importBtn.textContent = '批量导入'; }
          showToast('创建歌单失败', true);
        };
        createXhr.send(JSON.stringify({ name: newName, type: 'normal' }));
      } else {
        finish();
      }
    }

    // 逐首：先匹配 → 匹配到本地直接记 ID → 匹配到插件走 remote 导入 → 否则记失败
    function processOne(i) {
      if (i >= total) { onComplete(); return; }
      var song = songs[i];
      var btn = sourceButtons[i] || null;
      setBtnText();
      matchTpSong(song).then(function (match) {
        done++;
        if (!match || !match.matched) {
          failed.push(song);
          if (btn) { btn.disabled = false; btn.textContent = '无资源'; btn.classList.remove('btn-imported'); }
          processOne(i + 1);
          return;
        }
        matched.push({ song: song, match: match });
        // 本地已存在：跳过创建，但需加入歌单（含新建歌单，finish 时 targetPlaylistId 已确定）
        if (match.source === 'local' && match.local_song_id) {
          localSkipped++;
          localMatched++;
          allSongIds.push(match.local_song_id);
          if (btn) { btn.disabled = false; btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
          if (importBtn) importBtn.textContent = '导入中 ' + done + '/' + total;
          processOne(i + 1);
          return;
        }
        if (match.source === 'plugin') pluginMatched++;
        else localMatched++;
        // 需要创建歌曲
        var item = match.source_data || { platform: 'unknown', id: '', title: match.title, artist: match.artist };
        var payload = [{
          title: match.title || song.name || '',
          artist: Array.isArray(match.artist) ? match.artist.join(', ') : (match.artist || song.singer || ''),
          album: match.album || '',
          cover_url: match.cover_url || '',
          url: '',
          duration: normalizeDuration(match.duration || 0),
          dedup_key: (item.platform && item.id) ? (item.platform + ':' + item.id) : '',
          plugin_entry_path: 'mfplus',
          source_data: JSON.stringify(item),
        }];
        if (btn) btn.textContent = '导入中...';
        if (importBtn) importBtn.textContent = '导入中 ' + done + '/' + total;
        ajax('POST', '/lyric', { musicItem: item }, function (err, lrcData) {
          if (!err && lrcData && lrcData.rawLrc) payload[0].lyric = lrcData.rawLrc;
          var xhr = new XMLHttpRequest();
          xhr.open('POST', songloftApiUrl('/api/v1/songs/remote'), true);
          xhr.setRequestHeader('Accept', 'application/json');
          xhr.setRequestHeader('Content-Type', 'application/json');
          xhr.onload = function () {
            try {
              var r = JSON.parse(xhr.responseText);
              if (xhr.status === 201 && r.songs) r.songs.forEach(function (s) { allSongIds.push(s.id); });
              if (btn) { btn.disabled = false; btn.textContent = '已导入'; btn.classList.add('btn-imported'); }
            } catch (e) {
              if (btn) { btn.disabled = false; btn.textContent = '导入'; }
            }
            processOne(i + 1);
          };
          xhr.onerror = function () {
            if (btn) { btn.disabled = false; btn.textContent = '导入'; }
            processOne(i + 1);
          };
          xhr.send(JSON.stringify(payload));
        });
      }).catch(function () {
        done++;
        failed.push(song);
        if (btn) { btn.disabled = false; btn.textContent = '失效'; }
        processOne(i + 1);
      });
    }

    processOne(0);
  }

  // 播放三方歌单歌曲：匹配后通过全局 gp-audio 播放，复用底部播放器 UI
  window.playTpSong = async function (idx, btn) {
    var song = tpSongs[idx];
    if (!song) return;
    window._tpSongs = tpSongs;
    btn.textContent = '搜索中...'; btn.disabled = true;
    player.classList.add('active');
    gpTitle.textContent = song.name || '未知';
    gpArtist.textContent = song.singer || '';
    setBarCover(song.cover || '');
    applyLyric([], '');
    updateLyricPageMeta();
    // 清除其他页面的行高亮，高亮当前行
    var prev = document.querySelector('.row-playing');
    if (prev) prev.classList.remove('row-playing');
    var tpRow = document.getElementById('tp-row-' + idx);
    if (tpRow) tpRow.classList.add('row-playing');
    try {
      var match = await matchTpSong(song);
      if (!match || !match.matched) {
        btn.textContent = '无资源'; btn.disabled = false;
        console.warn('[player] no playable resource for', song.name);
        return;
      }
      // 构造标准 musicItem，追加到 lastResults 以支持上一首/下一首切换
      // 本地匹配且 source_data 有效（带插件 platform/id）→ 走 resolveAndPlay（通过插件 getMediaSource 解析）
      // 本地匹配但无有效 source_data、或插件匹配后需通过 external 搜索 → 走 external/search 获取直链
      var srcItem = match.source_data;
      var canResolve = (match.source !== 'local' || match.playable !== false) && srcItem && srcItem.platform && srcItem.id && srcItem.platform !== 'local';
      var playItem;
      if (canResolve) {
        playItem = {
          platform: srcItem.platform,
          id: srcItem.id,
          title: match.title || song.name || srcItem.title || '未知',
          artist: match.artist || song.singer || srcItem.artist || '',
          artwork: match.cover_url || srcItem.artwork || '',
          album: match.album || srcItem.album || '',
          qualities: srcItem.qualities
        };
        lastResults = [playItem];
        currentIdx = 0;
        btn.textContent = '播放'; btn.disabled = false;
        resolveAndPlay(playItem, defaultQuality);
        return;
      }
      // 无有效插件 source_data：走 external/search 获取直链
      var keyword = (match.title || '') + ' ' + (match.artist || '');
      var resp = await fetch(apiUrl('/external/search'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: keyword.trim(), hint: { title: match.title, artist: match.artist, duration: match.duration } }) });
      var data = await resp.json();
      if (data.code !== 0 || !data.data || !data.data.url) {
        btn.textContent = '无资源'; btn.disabled = false;
        console.warn('[player] external search returned no url for', keyword);
        return;
      }
      playItem = {
        platform: data.data.platform || 'external',
        id: data.data.id || ('tp-' + idx),
        title: data.data.title || match.title || song.name,
        artist: data.data.artist || match.artist || song.singer,
        artwork: data.data.artwork || match.cover_url || '',
        album: data.data.album || match.album || ''
      };
      gpTitle.textContent = playItem.title;
      gpArtist.textContent = playItem.artist;
      if (playItem.artwork) setBarCover(playItem.artwork);
      else if (match.cover_url) setBarCover(hostCoverFor(match));
      gpAudio.src = data.data.url;
      var p2 = gpAudio.play();
      if (p2 && p2.catch) { p2.catch(function () { /* 自动播放被拦截时保持静默 */ }); }
      btn.textContent = '播放中'; btn.disabled = false;
      // 直链不支持重解析，记录当前项供显示用
      lastResults = [playItem];
      currentIdx = 0;
      // 尝试获取歌词（本地匹配的歌曲可能通过 source_data 查到歌词）
      if (srcItem && srcItem.platform && srcItem.id) {
        fetchLyric(srcItem, newLyricToken());
      }
    } catch (e) {
      btn.textContent = '失效'; btn.disabled = false;
      console.warn('[player] play third-party song failed:', e);
    }
  };

  // 匹配单曲（先本地再插件）
  async function matchTpSong(song) {
    var cacheKey = (song.name || '') + '|' + (song.singer || '');
    if (_tpMatchCache[cacheKey]) return _tpMatchCache[cacheKey];
    try {
      var resp = await fetch(apiUrl('/api/third-party/match'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: song.name || '', singer: song.singer || '' }) });
      var data = await resp.json();
      if (data.matched) data.songName = song.name;
      _tpMatchCache[cacheKey] = data;
      return data;
    } catch { return null; }
  }

  function updateTpSelectedCount() {
    // 同步选中状态到复选框
    var cbs = document.querySelectorAll('.tp-song-cb');
    var checkedCount = 0;
    cbs.forEach(function (cb) {
      var idx = parseInt(cb.getAttribute('data-idx'), 10);
      var song = tpSongs[idx];
      var isSelected = tpSelectedSongs.indexOf(song) !== -1;
      cb.checked = isSelected;
      if (isSelected) checkedCount++;
    });
    var allCb = document.getElementById('tp-select-all-header');
    if (allCb) allCb.checked = cbs.length > 0 && checkedCount === cbs.length;
    var btn = document.getElementById('tp-batch-import-btn');
    if (btn) btn.textContent = checkedCount > 0 ? ('批量导入 (' + checkedCount + ')') : '批量导入';
  }

  // 页面初始化时加载首页热门歌曲（所有 DOM 变量和函数均已定义完成后执行）
  searchResultsWrap.style.display = 'none';
  loadHomeData();
})();