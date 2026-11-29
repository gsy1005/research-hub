'use strict';

/* ============================================================
 * 研究总台 · 管理员后台逻辑
 * 密码门 → 入口管理 / 数据上传 / 底层逻辑
 * 所有改动写入本机 localStorage，展示端（index.html）启动时合并。
 * ============================================================ */

const AUTH_KEY = 'researchHubAdminAuth';
const AUTH_HASH = 'a9fffccd3fd2abd108b00d4ff973a69a1f0d3117a2e015478f459710e8903b4e';
const AUTH_FALLBACK = 2018885153; /* djb2 降级校验 */
const OVERRIDES_KEY = 'research-hub-admin-overrides';
const LOG_KEY = 'research-hub-admin-log';

const GROUP_LABELS = { metals: '金属', macro: '宏观', data: '数据', financials: '财报', strategy: '策略' };

/* ---------- 工具 ---------- */
function djb2(s) { let h = 5381; for (let i = 0; i < s.length; i++) { h = ((h * 33) + s.charCodeAt(i)) >>> 0; } return h; }

function digest(text) {
  if (window.crypto && crypto.subtle && crypto.subtle.digest) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(buf =>
      Array.prototype.map.call(new Uint8Array(buf), b => ('0' + b.toString(16)).slice(-2)).join(''));
  }
  return Promise.resolve(djb2(text) === AUTH_FALLBACK ? AUTH_HASH : '');
}

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove('show'), 2200);
}

function readOverrides() {
  try {
    const value = JSON.parse(localStorage.getItem(OVERRIDES_KEY) || 'null');
    if (value && typeof value === 'object') {
      return {
        added: Array.isArray(value.added) ? value.added : [],
        edited: value.edited && typeof value.edited === 'object' ? value.edited : {},
        deleted: Array.isArray(value.deleted) ? value.deleted : []
      };
    }
  } catch (_) { /* 忽略损坏数据 */ }
  return { added: [], edited: {}, deleted: [] };
}

function writeOverrides(overrides) {
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides));
  renderOverridesView();
}

function logAction(action) {
  let log = [];
  try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) {}
  log.unshift({ t: new Date().toLocaleString('zh-CN', { hour12: false }), action });
  try { localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(0, 200))); } catch (_) {}
  renderLog();
}

/* ---------- 密码门 ---------- */
function setupGate(onUnlock) {
  if (!document.documentElement.classList.contains('locked')) { onUnlock(); return; }
  const form = document.getElementById('gateForm');
  const input = document.getElementById('gateInput');
  const error = document.getElementById('gateError');
  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    digest(value).then(hex => {
      if (hex === AUTH_HASH) {
        document.documentElement.classList.remove('locked');
        try { localStorage.setItem(AUTH_KEY, AUTH_HASH); } catch (_) {}
        onUnlock();
      } else {
        error.textContent = '密码不正确，请重试';
        input.value = '';
        input.focus();
      }
    });
  });
  setTimeout(() => input.focus(), 80);
}

document.getElementById('lockButton').addEventListener('click', () => {
  try { localStorage.removeItem(AUTH_KEY); } catch (_) {}
  location.reload();
});

/* ---------- 标签页 ---------- */
document.querySelectorAll('.tabs button').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(item => item.classList.toggle('active', item === button));
    document.querySelectorAll('.panel').forEach(panel => panel.classList.toggle('active', panel.id === 'panel-' + button.dataset.tab));
  });
});

/* ---------- 数据层 ---------- */
let baseEntries = [];
let editingId = null;

function effectiveEntries() {
  const overrides = readOverrides();
  const deleted = new Set(overrides.deleted);
  const result = baseEntries
    .filter(entry => !deleted.has(entry.id))
    .map(entry => overrides.edited[entry.id]
      ? Object.assign({}, entry, overrides.edited[entry.id], { id: entry.id, _origin: 'edited' })
      : Object.assign({}, entry, { _origin: 'base' }));
  overrides.added.forEach(item => {
    if (item && item.id && !result.some(entry => entry.id === item.id)) {
      result.push(Object.assign({ kind: '自定义', groups: ['metals'], description: '', tags: [], keywords: '' }, item, { _origin: 'added' }));
    }
  });
  return result;
}

function loadBaseEntries() {
  return fetch('./app.js').then(response => response.text()).then(source => {
    const match = source.match(/const ENTRIES = (\[[\s\S]*?\n\]);/);
    if (!match) throw new Error('未找到入口数据');
    baseEntries = (new Function('location', 'return ' + match[1]))(location);
  });
}

/* ---------- 入口管理 ---------- */
function renderRows() {
  const rows = effectiveEntries();
  const tbody = document.getElementById('entryRows');
  tbody.innerHTML = rows.map(entry => {
    const origin = entry._origin === 'added'
      ? '<span class="badge added">自定义</span>'
      : entry._origin === 'edited'
        ? '<span class="badge edited">已修改</span>'
        : '<span class="badge base">内置</span>';
    const groups = (entry.groups || []).map(group => GROUP_LABELS[group] || group).join(' / ');
    return `<tr>
      <td><strong>${escapeHtml(entry.title)}</strong><br><span style="color:#9aa3af;font-size:12px;">${escapeHtml(entry.id)}</span></td>
      <td>${groups}</td>
      <td class="url">${escapeHtml(entry.url)}</td>
      <td>${origin}</td>
      <td>
        <button class="btn small" type="button" data-edit="${escapeHtml(entry.id)}">编辑</button>
        <button class="btn small danger" type="button" data-del="${escapeHtml(entry.id)}">删除</button>
      </td>
    </tr>`;
  }).join('');
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function resetForm() {
  editingId = null;
  document.getElementById('formTitle').textContent = '新增入口';
  document.getElementById('entryForm').reset();
  document.querySelector('input[name="fGroup"][value="metals"]').checked = true;
  document.getElementById('cancelEdit').hidden = true;
}

function fillForm(entry) {
  editingId = entry.id;
  document.getElementById('formTitle').textContent = '编辑入口：' + entry.title;
  document.getElementById('fTitle').value = entry.title || '';
  document.getElementById('fKind').value = entry.kind || '';
  document.getElementById('fUrl').value = entry.url || '';
  document.getElementById('fDesc').value = entry.description || '';
  document.getElementById('fTags').value = (entry.tags || []).join(', ');
  document.getElementById('fKeywords').value = entry.keywords || '';
  document.querySelectorAll('input[name="fGroup"]').forEach(box => { box.checked = (entry.groups || []).includes(box.value); });
  document.getElementById('cancelEdit').hidden = false;
  document.getElementById('entryForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

document.getElementById('entryRows').addEventListener('click', event => {
  const editBtn = event.target.closest('[data-edit]');
  const delBtn = event.target.closest('[data-del]');
  if (editBtn) {
    const entry = effectiveEntries().find(item => item.id === editBtn.dataset.edit);
    if (entry) fillForm(entry);
    return;
  }
  if (delBtn) {
    const id = delBtn.dataset.del;
    const entry = effectiveEntries().find(item => item.id === id);
    if (!entry || !confirm(`确定删除「${entry.title}」？展示界面将立即隐藏该入口。`)) return;
    const overrides = readOverrides();
    if (entry._origin === 'added') {
      overrides.added = overrides.added.filter(item => item.id !== id);
    } else {
      if (!overrides.deleted.includes(id)) overrides.deleted.push(id);
      delete overrides.edited[id];
    }
    writeOverrides(overrides);
    logAction(`删除入口「${entry.title}」`);
    if (editingId === id) resetForm();
    renderRows();
    toast('已删除');
  }
});

document.getElementById('cancelEdit').addEventListener('click', resetForm);

document.getElementById('entryForm').addEventListener('submit', event => {
  event.preventDefault();
  const title = document.getElementById('fTitle').value.trim();
  const url = document.getElementById('fUrl').value.trim();
  const groups = [...document.querySelectorAll('input[name="fGroup"]:checked')].map(box => box.value);
  if (!title || !url) { toast('名称和链接必填'); return; }
  if (!groups.length) { toast('请至少勾选一个分类'); return; }
  const fields = {
    title,
    url,
    kind: document.getElementById('fKind').value.trim() || '自定义',
    groups,
    description: document.getElementById('fDesc').value.trim(),
    tags: document.getElementById('fTags').value.split(/[,，]/).map(tag => tag.trim()).filter(Boolean).slice(0, 3),
    keywords: document.getElementById('fKeywords').value.trim()
  };
  const overrides = readOverrides();
  if (editingId) {
    if (overrides.added.some(item => item.id === editingId)) {
      overrides.added = overrides.added.map(item => item.id === editingId ? Object.assign({}, item, fields) : item);
    } else {
      overrides.edited[editingId] = fields;
    }
    writeOverrides(overrides);
    logAction(`编辑入口「${title}」`);
    toast('已保存修改');
  } else {
    const id = 'custom-' + Date.now().toString(36);
    overrides.added.push(Object.assign({ id }, fields));
    writeOverrides(overrides);
    logAction(`新增入口「${title}」`);
    toast('已新增，展示界面即时可见');
  }
  resetForm();
  renderRows();
});

/* ---------- 数据上传 ---------- */
let pendingImport = [];

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(value => value.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some(value => value.trim() !== '')) rows.push(row); }
  if (rows.length < 2) return [];
  const header = rows[0].map(h => h.trim());
  return rows.slice(1).map(values => {
    const item = {};
    header.forEach((key, index) => { item[key] = (values[index] || '').trim(); });
    return item;
  });
}

function normalizeImported(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.entries) ? raw.entries : []);
  return list.map(item => ({
    id: item.id ? String(item.id) : 'custom-' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36),
    title: String(item.title || '').trim(),
    url: String(item.url || '').trim(),
    kind: String(item.kind || '自定义').trim(),
    groups: Array.isArray(item.groups) ? item.groups.map(String) : String(item.groups || 'metals').split(/[;；]/).map(g => g.trim()).filter(Boolean),
    description: String(item.description || '').trim(),
    tags: Array.isArray(item.tags) ? item.tags.map(String).slice(0, 3) : String(item.tags || '').split(/[;；,，]/).map(t => t.trim()).filter(Boolean).slice(0, 3),
    keywords: String(item.keywords || '').trim()
  })).filter(item => item.title && item.url);
}

function handleFile(file) {
  if (!file) return;
  document.getElementById('fileName').textContent = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const text = String(reader.result || '');
      const raw = file.name.toLowerCase().endsWith('.csv') ? parseCsv(text) : JSON.parse(text);
      pendingImport = normalizeImported(raw);
      if (!pendingImport.length) { toast('未解析到有效条目（title、url 必填）'); return; }
      document.getElementById('previewWrap').hidden = false;
      document.getElementById('previewCount').textContent = pendingImport.length;
      document.getElementById('previewRows').innerHTML = pendingImport
        .map(item => `<tr><td><strong>${escapeHtml(item.title)}</strong></td><td class="url">${escapeHtml(item.url)}</td><td>${escapeHtml(item.kind)}</td></tr>`)
        .join('');
    } catch (error) {
      toast('文件解析失败：' + error.message);
    }
  };
  reader.readAsText(file, 'utf-8');
}

const dropZone = document.getElementById('dropZone');
['dragover', 'dragenter'].forEach(name => dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.add('over'); }));
['dragleave', 'drop'].forEach(name => dropZone.addEventListener(name, event => { event.preventDefault(); dropZone.classList.remove('over'); }));
dropZone.addEventListener('drop', event => handleFile(event.dataTransfer.files[0]));
document.getElementById('fileInput').addEventListener('change', event => handleFile(event.target.files[0]));

document.getElementById('confirmImport').addEventListener('click', () => {
  if (!pendingImport.length) return;
  const overrides = readOverrides();
  const existing = new Set(effectiveEntries().map(entry => entry.id));
  let count = 0;
  pendingImport.forEach(item => {
    if (existing.has(item.id)) item.id = item.id + '-' + Date.now().toString(36);
    overrides.added.push(item);
    count++;
  });
  writeOverrides(overrides);
  logAction(`批量上传入库 ${count} 条入口`);
  pendingImport = [];
  document.getElementById('previewWrap').hidden = true;
  document.getElementById('fileName').textContent = '';
  document.getElementById('fileInput').value = '';
  renderRows();
  toast(`已入库 ${count} 条，展示界面即时可见`);
});

/* ---------- 配置维护 ---------- */
document.getElementById('exportConfig').addEventListener('click', () => {
  const data = effectiveEntries().map(entry => {
    const copy = Object.assign({}, entry);
    delete copy._origin;
    return copy;
  });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'research-hub-config.json';
  link.click();
  URL.revokeObjectURL(link.href);
  logAction('导出当前配置 JSON');
  toast('已导出，可发回写入正式版本');
});

document.getElementById('resetOverrides').addEventListener('click', () => {
  if (!confirm('确定恢复默认入口？本机全部增删改将被清空。')) return;
  localStorage.removeItem(OVERRIDES_KEY);
  logAction('恢复默认入口（清空全部改动）');
  resetForm();
  renderRows();
  renderOverridesView();
  toast('已恢复默认');
});

/* ---------- 底层逻辑 ---------- */
function renderOverridesView() {
  const overrides = readOverrides();
  const empty = !overrides.added.length && !Object.keys(overrides.edited).length && !overrides.deleted.length;
  document.getElementById('overridesView').textContent = empty ? '（暂无改动）' : JSON.stringify(overrides, null, 2);
}

function renderLog() {
  let log = [];
  try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) {}
  const list = document.getElementById('logList');
  list.innerHTML = log.length
    ? log.map(item => `<div class="log-item"><time>${escapeHtml(item.t)}</time>${escapeHtml(item.action)}</div>`).join('')
    : '<p class="hint" style="margin:0;">（暂无操作记录）</p>';
}

/* ---------- 启动 ---------- */
setupGate(() => {
  loadBaseEntries().then(() => {
    renderRows();
    renderOverridesView();
    renderLog();
    logAction('进入管理员后台');
  }).catch(error => toast('加载入口数据失败：' + error.message));
});
