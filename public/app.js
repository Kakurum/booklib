const state = {
  books: [],
  filter: 'all',
  sort: 'custom',
  query: '',
  activeEditId: null,
  theme: loadTheme(),
  spineColors: loadSpineColors(),
  bookOrder: loadBookOrder()
};

const el = (sel) => document.querySelector(sel);
const libraryEl = el('#library');
const emptyEl = el('#emptyState');
const loginModal = el('#loginModal');

const THEMES = {
  newyear: { label: 'Новый год', particles: 'snow' },
  classic: { label: 'Классика', particles: null },
  evening: { label: 'Вечерний уют', particles: null },
  winter: { label: 'Зима', particles: 'snow' },
  spring: { label: 'Весна', particles: null },
  summer: { label: 'Лето', particles: null },
  autumn: { label: 'Осень', particles: 'leaf' }
};

const SPINE_PRESETS = [
  '#7a3b3b',
  '#3f5d4a',
  '#5a4a7a',
  '#8a5a32',
  '#3c5a6e',
  '#6e4f3a',
  '#7a5c32',
  '#4b5d6b'
];

function loadTheme() {
  try {
    const saved = localStorage.getItem('booklib_atmosphere');
    return saved && THEMES[saved] ? saved : 'newyear';
  } catch {
    return 'newyear';
  }
}

function saveTheme(themeKey) {
  try {
    localStorage.setItem('booklib_atmosphere', themeKey);
  } catch {}
}

function renderParticlesForTheme(themeKey) {
  const layer = el('#ambientLayer');
  if (!layer) return;
  const cfg = THEMES[themeKey] || THEMES.newyear;
  layer.innerHTML = '';
  if (!cfg.particles) return;

  const count = cfg.particles === 'leaf' ? 14 : 24;
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = 'flake';
    const size = cfg.particles === 'leaf'
      ? 9 + (i % 6)
      : 4 + (i % 5);
    p.style.width = `${size}px`;
    p.style.height = `${cfg.particles === 'leaf' ? Math.round(size * 0.72) : size}px`;
    p.style.left = `${((i * 17) % 98) + 1}%`;
    const duration = 7 + (i % 7) * 1.4;
    const delay = -((i * 1.3) % duration);
    p.style.animationDuration = `${duration}s`;
    p.style.animationDelay = `${delay}s`;
    p.style.opacity = String(0.45 + ((i % 5) * 0.1));
    layer.appendChild(p);
  }
}

function applyTheme(themeKey) {
  const validKey = THEMES[themeKey] ? themeKey : 'newyear';
  state.theme = validKey;
  saveTheme(validKey);

  document.body.classList.remove(
    'theme-newyear',
    'theme-classic',
    'theme-evening',
    'theme-winter',
    'theme-spring',
    'theme-summer',
    'theme-autumn'
  );
  document.body.classList.add(`theme-${validKey}`);

  const labelEl = el('#atmosphereLabel');
  if (labelEl) labelEl.textContent = THEMES[validKey].label;

  document.querySelectorAll('.atmosphere-option').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.theme === validKey);
  });

  renderParticlesForTheme(validKey);
}

function loadSpineColors() {
  try {
    return JSON.parse(localStorage.getItem('booklib_spine_colors') || '{}') || {};
  } catch {
    return {};
  }
}

function saveSpineColors() {
  try {
    localStorage.setItem('booklib_spine_colors', JSON.stringify(state.spineColors));
  } catch {}
}

function loadBookOrder() {
  try {
    const raw = JSON.parse(localStorage.getItem('booklib_book_order') || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveBookOrder() {
  try {
    localStorage.setItem('booklib_book_order', JSON.stringify(state.bookOrder));
  } catch {}
}

function defaultSpineColorFor(title) {
  let hash = 0;
  const s = title || '';
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash) + s.charCodeAt(i);
    hash |= 0;
  }
  return SPINE_PRESETS[Math.abs(hash) % SPINE_PRESETS.length];
}

function getSpineColor(book) {
  if (book && state.spineColors[book.id]) return state.spineColors[book.id];
  return defaultSpineColorFor(book?.title);
}

// Returns true if hex color has high relative luminance so dark ink is readable
function isLightHexColor(hex) {
  if (!hex || typeof hex !== 'string') return false;
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;

  const toLinear = (channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };

  const r = toLinear(parseInt(full.slice(0, 2), 16));
  const g = toLinear(parseInt(full.slice(2, 4), 16));
  const b = toLinear(parseInt(full.slice(4, 6), 16));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.34;
}

function showLogin(msg = '') {
  document.body.classList.add('logged-out');
  const errEl = el('#loginError');
  if (errEl) {
    errEl.textContent = msg;
    errEl.style.display = msg ? 'block' : 'none';
  }
  if (loginModal) {
    loginModal.classList.remove('hidden');
    loginModal.style.display = 'flex';
  }
}

function hideLogin() {
  document.body.classList.remove('logged-out');
  if (loginModal) {
    loginModal.classList.add('hidden');
    loginModal.style.display = 'none';
  }
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    showLogin();
    throw new Error('Unauthorized');
  }
  return res;
}

function resizeImageToDataUrl(file, maxWidth, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// --- Atmosphere menu controls ---
const atmosphereToggle = el('#atmosphereToggle');
const atmosphereMenu = el('#atmosphereMenu');

atmosphereToggle?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isHidden = atmosphereMenu.classList.toggle('hidden');
  atmosphereToggle.setAttribute('aria-expanded', String(!isHidden));
});

document.querySelectorAll('.atmosphere-option').forEach(btn => {
  btn.addEventListener('click', () => {
    applyTheme(btn.dataset.theme);
    atmosphereMenu.classList.add('hidden');
    atmosphereToggle?.setAttribute('aria-expanded', 'false');
  });
});

document.addEventListener('click', (e) => {
  if (atmosphereMenu && !atmosphereMenu.classList.contains('hidden')) {
    if (!e.target.closest('#atmosphereBar')) {
      atmosphereMenu.classList.add('hidden');
      atmosphereToggle?.setAttribute('aria-expanded', 'false');
    }
  }
});

// --- Cover preview popover (hover on desktop, smooth long-press on touch) ---
const previewEl = document.createElement('div');
previewEl.className = 'cover-preview';
document.body.appendChild(previewEl);

let hoverTimer = null;
let previewOpen = false;
let activePreviewId = null;

function positionPreview(anchorEl) {
  const rect = anchorEl.getBoundingClientRect();
  const popWidth = 260;
  const margin = 12;

  let left = rect.left + rect.width / 2 - popWidth / 2;
  left = Math.max(margin, Math.min(window.innerWidth - popWidth - margin, left));

  const arrowX = Math.max(22, Math.min(popWidth - 22, rect.left + rect.width / 2 - left));
  previewEl.style.setProperty('--arrow-x', `${arrowX}px`);
  previewEl.style.left = `${left}px`;

  const estHeight = previewEl.offsetHeight || 140;
  previewEl.classList.remove('arrow-top', 'arrow-bottom');

  let top = rect.top - estHeight - 12;
  if (top < margin) {
    top = rect.bottom + 12;
    previewEl.classList.add('arrow-top');
  } else {
    previewEl.classList.add('arrow-bottom');
  }
  previewEl.style.top = `${top}px`;
}

function showPreview(book, anchorEl) {
  if (previewOpen && activePreviewId === book.id) {
    positionPreview(anchorEl);
    return;
  }

  const statusLabel = { read: 'Прочитано', reading: 'Читаю', planned: 'В планах' }[book.status] || 'В планах';
  const stars = '★'.repeat(book.rating || 0) + '☆'.repeat(5 - (book.rating || 0));
  const cover = book.cover_url
    ? `<img src="${book.cover_url}" alt="">`
    : `<div class="cover-preview-placeholder">📖</div>`;

  previewEl.innerHTML = `
    ${cover}
    <div class="cover-preview-info">
      <h4>${escapeHtml(book.title)}</h4>
      <p>${escapeHtml(book.authors || 'Автор неизвестен')}</p>
      <div class="cover-preview-meta">
        <span class="stars">${stars}</span>
        <span class="badge ${book.status || 'planned'}">${statusLabel}</span>
      </div>
    </div>
  `;

  positionPreview(anchorEl);
  activePreviewId = book.id;
  previewOpen = true;
  requestAnimationFrame(() => {
    positionPreview(anchorEl);
    previewEl.classList.add('visible');
  });
}

function hidePreview() {
  clearTimeout(hoverTimer);
  hoverTimer = null;
  activePreviewId = null;
  previewOpen = false;
  previewEl.classList.remove('visible');
}

window.addEventListener('scroll', hidePreview, { passive: true });
window.addEventListener('resize', hidePreview);

// --- Custom confirm modal ---
const confirmModal = el('#confirmModal');
function confirmAction(message, title = 'Удалить книгу?') {
  return new Promise((resolve) => {
    el('#confirmTitle').textContent = title;
    el('#confirmMessage').textContent = message;
    confirmModal.classList.remove('hidden');

    const cleanup = (result) => {
      confirmModal.classList.add('hidden');
      el('#confirmCancel').removeEventListener('click', onCancel);
      el('#confirmOk').removeEventListener('click', onOk);
      confirmModal.removeEventListener('click', onBackdrop);
      resolve(result);
    };

    const onCancel = () => cleanup(false);
    const onOk = () => cleanup(true);
    const onBackdrop = (e) => { if (e.target === confirmModal) cleanup(false); };

    el('#confirmCancel').addEventListener('click', onCancel);
    el('#confirmOk').addEventListener('click', onOk);
    confirmModal.addEventListener('click', onBackdrop);
  });
}

function syncOrderWithBooks() {
  const ids = state.books.map(b => b.id);
  const kept = state.bookOrder.filter(id => ids.includes(id));
  const missing = ids.filter(id => !kept.includes(id));
  state.bookOrder = [...missing, ...kept];
  saveBookOrder();
}

function getSortedBooks() {
  const list = [...state.books];
  if (state.sort === 'custom') {
    const posMap = new Map(state.bookOrder.map((id, idx) => [id, idx]));
    list.sort((a, b) => (posMap.get(a.id) ?? 999999) - (posMap.get(b.id) ?? 999999));
  } else if (state.sort === 'title') {
    list.sort((a, b) => (a.title || '').localeCompare(b.title || '', ['ru', 'en'], { sensitivity: 'base' }));
  } else if (state.sort === 'author') {
    list.sort((a, b) => (a.authors || 'Я').localeCompare(b.authors || 'Я', ['ru', 'en'], { sensitivity: 'base' }));
  } else if (state.sort === 'rating') {
    list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
  }
  return list;
}

function moveBookInShelf(bookId, direction) {
  syncOrderWithBooks();
  const idx = state.bookOrder.indexOf(bookId);
  if (idx === -1) return;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= state.bookOrder.length) return;
  const [item] = state.bookOrder.splice(idx, 1);
  state.bookOrder.splice(targetIdx, 0, item);
  saveBookOrder();
  state.sort = 'custom';
  if (el('#sortSelect')) el('#sortSelect').value = 'custom';
  render();
}

async function loadBooks() {
  const res = await apiFetch('/api/books');
  state.books = await res.json();
  syncOrderWithBooks();
  render();
}

function render() {
  hidePreview();
  let books = getSortedBooks();
  if (state.filter !== 'all') books = books.filter(b => b.status === state.filter);
  if (state.query.trim()) {
    const q = state.query.toLowerCase();
    books = books.filter(b => (b.title + ' ' + b.authors).toLowerCase().includes(q));
  }

  libraryEl.innerHTML = '';
  emptyEl.classList.toggle('hidden', state.books.length > 0);

  for (const b of books) {
    const spineColor = getSpineColor(b);
    const lightSpine = isLightHexColor(spineColor);

    const spine = document.createElement('div');
    spine.className = lightSpine ? 'spine is-light-spine' : 'spine';
    spine.tabIndex = 0;
    spine.style.setProperty('--spine-bg', spineColor);

    const statusClass = ['read', 'reading', 'planned'].includes(b.status) ? `is-${b.status}` : 'is-planned';
    spine.innerHTML = `
      <span class="spine-status ${statusClass}" aria-hidden="true"></span>
      <span class="spine-title">${escapeHtml(b.title)}</span>
    `;

    // Hover preview on mouse devices only
    spine.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => showPreview(b, spine), 350);
    });
    spine.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      hidePreview();
    });

    // Smooth touch long-press without flicker on micro-movements
    let longPressTimer = null;
    let startX = 0;
    let startY = 0;
    let longPressed = false;
    let scrolled = false;
    let suppressNextClick = false;

    spine.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      startX = e.clientX;
      startY = e.clientY;
      longPressed = false;
      scrolled = false;
      clearTimeout(longPressTimer);
      longPressTimer = setTimeout(() => {
        if (!scrolled && !previewOpen) {
          longPressed = true;
          suppressNextClick = true;
          showPreview(b, spine);
        }
      }, 450);
    });

    spine.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch') return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) {
        scrolled = true;
        clearTimeout(longPressTimer);
        if (previewOpen && activePreviewId === b.id) {
          hidePreview();
        }
      }
    });

    const finishTouch = (e) => {
      if (e.pointerType !== 'touch') return;
      clearTimeout(longPressTimer);
      if (longPressed || previewOpen) {
        hidePreview();
        if (e.cancelable) e.preventDefault();
      }
      longPressed = false;
    };

    spine.addEventListener('pointerup', finishTouch);
    spine.addEventListener('pointercancel', finishTouch);
    spine.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    spine.addEventListener('click', (e) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        return;
      }
      hidePreview();
      openEdit(b.id);
    });

    spine.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        hidePreview();
        openEdit(b.id);
      }
    });

    libraryEl.appendChild(spine);
  }
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}

// --- Filters, sorting & search within library ---
document.querySelectorAll('.filter-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-chip').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    render();
  });
});

el('#sortSelect')?.addEventListener('change', (e) => {
  state.sort = e.target.value;
  render();
});

el('#librarySearch').addEventListener('input', (e) => {
  state.query = e.target.value;
  render();
});

// --- Add / search modal ---
const searchModal = el('#searchModal');
const editModal = el('#editModal');

el('#addBtn').addEventListener('click', () => {
  hidePreview();
  searchModal.classList.remove('hidden');
  el('#searchInput').value = '';
  el('#searchResults').innerHTML = '';
  el('#manualAddWrap').classList.add('hidden');
  el('#manualAddForm').classList.add('hidden');
  el('#m-title').value = '';
  el('#m-authors').value = '';
  el('#m-year').value = '';
  el('#searchInput').focus();
});

el('#manualAddToggle').addEventListener('click', () => {
  el('#manualAddForm').classList.toggle('hidden');
});

el('#manualSaveBtn').addEventListener('click', async () => {
  const title = el('#m-title').value.trim();
  if (!title) { el('#m-title').focus(); return; }
  const res = await apiFetch('/api/books', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      authors: el('#m-authors').value.trim(),
      year: el('#m-year').value.trim(),
      status: 'planned',
      rating: 0
    })
  });
  const added = await res.json();
  state.books.unshift(added);
  state.bookOrder.unshift(added.id);
  saveBookOrder();
  render();
  searchModal.classList.add('hidden');
});

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => {
    searchModal.classList.add('hidden');
    editModal.classList.add('hidden');
  });
});
[searchModal, editModal].forEach(m => {
  m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); });
});

let searchTimer = null;
el('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (!q) { el('#searchResults').innerHTML = ''; return; }
  searchTimer = setTimeout(() => doSearch(q), 400);
});

async function doSearch(q) {
  el('#searchResults').innerHTML = '<p style="color:var(--muted)">Ищу…</p>';
  el('#manualAddWrap').classList.add('hidden');
  try {
    const res = await apiFetch('/api/search?q=' + encodeURIComponent(q));
    const results = await res.json();
    el('#manualAddWrap').classList.remove('hidden');
    if (!results.length) {
      el('#searchResults').innerHTML = '<p style="color:var(--muted)">Ничего не найдено по этому запросу.</p>';
      el('#manualAddForm').classList.remove('hidden');
      el('#m-title').value = q;
      return;
    }
    el('#searchResults').innerHTML = '';
    for (const r of results) {
      const item = document.createElement('div');
      item.className = 'result-item';
      const cover = r.cover_url ? `<img src="${r.cover_url}">` : `<div style="width:46px;height:66px;background:var(--accent-light);border-radius:4px"></div>`;
      item.innerHTML = `
        ${cover}
        <div class="info">
          <h4>${escapeHtml(r.title)}</h4>
          <p>${escapeHtml(r.authors || '')} ${r.year ? '· ' + r.year : ''}</p>
          <span class="src">${r.source}</span>
        </div>
        <button class="btn btn-secondary" style="font-size:0.8rem">Добавить</button>
      `;
      item.querySelector('button').addEventListener('click', async (e) => {
        e.stopPropagation();
        const addRes = await apiFetch('/api/books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...r, status: 'planned', rating: 0 })
        });
        const added = await addRes.json();
        state.books.unshift(added);
        state.bookOrder.unshift(added.id);
        saveBookOrder();
        render();
        searchModal.classList.add('hidden');
      });
      el('#searchResults').appendChild(item);
    }
  } catch (err) {
    if (err.message !== 'Unauthorized') {
      el('#searchResults').innerHTML = '<p style="color:var(--muted)">Ошибка поиска. Проверьте соединение.</p>';
    }
  }
}

// --- Edit modal ---
function openEdit(id) {
  const b = state.books.find(x => x.id === id);
  if (!b) return;
  state.activeEditId = id;
  syncOrderWithBooks();

  const cover = b.cover_url
    ? `<img class="edit-cover" id="coverPreview" src="${b.cover_url}">`
    : `<div class="edit-cover cover-placeholder" id="coverPreview">📖</div>`;

  const currentColor = getSpineColor(b);
  const currentPos = state.bookOrder.indexOf(id);
  const canLeft = currentPos > 0;
  const canRight = currentPos !== -1 && currentPos < state.bookOrder.length - 1;

  el('#editForm').innerHTML = `
    ${cover}
    <input type="text" id="f-title" value="${escapeHtml(b.title)}" placeholder="Название">
    <input type="text" id="f-authors" value="${escapeHtml(b.authors || '')}" placeholder="Автор(ы)">
    <label class="btn btn-secondary cover-upload-btn" style="font-size:0.78rem">
      Загрузить свою обложку
      <input type="file" id="f-cover-file" accept="image/*" hidden>
    </label>
    <span class="field-label">Цвет корешка</span>
    <div class="color-picker-row">
      ${SPINE_PRESETS.map(hex => `<button type="button" class="color-swatch" data-color="${hex}" style="background:${hex}" aria-label="Цвет ${hex}"></button>`).join('')}
      <input type="color" id="f-spine-color" class="custom-color-input" value="${currentColor}" title="Свой цвет корешка">
    </div>
    <span class="field-label">Положение на полке</span>
    <div class="move-row">
      <button type="button" class="btn btn-secondary" id="moveLeftBtn" ${canLeft ? '' : 'disabled'}>← Левее</button>
      <button type="button" class="btn btn-secondary" id="moveRightBtn" ${canRight ? '' : 'disabled'}>Правее →</button>
    </div>
    <span class="field-label">Статус</span>
    <div class="status-row">
      <button type="button" class="status-opt" data-status="planned">В планах</button>
      <button type="button" class="status-opt" data-status="reading">Читаю</button>
      <button type="button" class="status-opt" data-status="read">Прочитано</button>
    </div>
    <span class="field-label">Оценка</span>
    <div class="rating-row">
      ${[1,2,3,4,5].map(n => `<button type="button" class="star-btn" data-star="${n}">★</button>`).join('')}
    </div>
    <span class="field-label">Заметки</span>
    <textarea id="f-notes" rows="3" placeholder="Ваши заметки…">${escapeHtml(b.notes || '')}</textarea>
    <div class="form-actions">
      <button class="btn btn-danger" id="deleteBtn" type="button">Удалить</button>
      <button class="btn btn-primary" id="saveBtn" type="button">Сохранить</button>
    </div>
  `;

  let currentStatus = b.status || 'planned';
  let currentRating = b.rating || 0;
  let currentCover = b.cover_url || '';
  let selectedSpineColor = currentColor;

  function paintSwatches() {
    document.querySelectorAll('.color-swatch').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.color.toLowerCase() === selectedSpineColor.toLowerCase());
    });
    if (el('#f-spine-color')) el('#f-spine-color').value = selectedSpineColor;
  }
  paintSwatches();

  document.querySelectorAll('.color-swatch').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedSpineColor = btn.dataset.color;
      paintSwatches();
    });
  });

  el('#f-spine-color')?.addEventListener('input', (e) => {
    selectedSpineColor = e.target.value;
    paintSwatches();
  });

  el('#moveLeftBtn')?.addEventListener('click', () => {
    moveBookInShelf(id, -1);
    openEdit(id);
  });

  el('#moveRightBtn')?.addEventListener('click', () => {
    moveBookInShelf(id, 1);
    openEdit(id);
  });

  el('#f-cover-file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    resizeImageToDataUrl(file, 400, 0.82).then(dataUrl => {
      currentCover = dataUrl;
      const preview = el('#coverPreview');
      const img = document.createElement('img');
      img.id = 'coverPreview';
      img.className = 'edit-cover';
      img.src = dataUrl;
      preview.replaceWith(img);
    }).catch(() => alert('Не удалось загрузить изображение. Попробуйте другой файл.'));
  });

  function paintStatus() {
    document.querySelectorAll('.status-opt').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.status === currentStatus);
    });
  }
  function paintStars() {
    document.querySelectorAll('.star-btn').forEach(btn => {
      btn.classList.toggle('filled', Number(btn.dataset.star) <= currentRating);
    });
  }
  paintStatus(); paintStars();

  document.querySelectorAll('.status-opt').forEach(btn => {
    btn.addEventListener('click', () => { currentStatus = btn.dataset.status; paintStatus(); });
  });
  document.querySelectorAll('.star-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = Number(btn.dataset.star);
      currentRating = (currentRating === v) ? 0 : v;
      paintStars();
    });
  });

  el('#saveBtn').addEventListener('click', async () => {
    const payload = {
      title: el('#f-title').value,
      authors: el('#f-authors').value,
      status: currentStatus,
      rating: currentRating,
      notes: el('#f-notes').value,
      cover_url: currentCover
    };
    const resp = await apiFetch('/api/books/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      alert('Не удалось сохранить изменения');
      return;
    }
    const updated = await resp.json();
    const idx = state.books.findIndex(x => x.id === id);
    if (idx !== -1) state.books[idx] = { ...state.books[idx], ...updated };
    state.spineColors[id] = selectedSpineColor;
    saveSpineColors();
    render();
    editModal.classList.add('hidden');
  });

  el('#deleteBtn').addEventListener('click', async () => {
    const ok = await confirmAction(`Удалить «${b.title}»?`);
    if (!ok) return;
    await apiFetch('/api/books/' + id, { method: 'DELETE' });
    state.books = state.books.filter(x => x.id !== id);
    state.bookOrder = state.bookOrder.filter(x => x !== id);
    delete state.spineColors[id];
    saveBookOrder();
    saveSpineColors();
    render();
    editModal.classList.add('hidden');
  });

  editModal.classList.remove('hidden');
}

el('#loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = el('#loginUser').value.trim();
  const password = el('#loginPass').value;
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    showLogin(data.error || 'Ошибка входа');
    return;
  }
  el('#loginPass').value = '';
  hideLogin();
  await loadBooks();
});

el('#logoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  state.books = [];
  render();
  showLogin();
});

async function checkAuthAndLoad() {
  applyTheme(state.theme);
  const me = await fetch('/api/me');
  if (!me.ok) {
    showLogin();
    return;
  }
  hideLogin();
  await loadBooks();
}

checkAuthAndLoad();
