const state = { books: [], filter: 'all', query: '', activeEditId: null };

const el = (sel) => document.querySelector(sel);
const libraryEl = el('#library');
const emptyEl = el('#emptyState');
const loginModal = el('#loginModal');

function showLogin(msg = '') {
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

// Downscales an uploaded image to a reasonable cover size and returns a
// compressed JPEG data URL, so custom covers don't bloat the database.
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

async function loadBooks() {
  const res = await apiFetch('/api/books');
  state.books = await res.json();
  render();
}

function render() {
  let books = state.books;
  if (state.filter !== 'all') books = books.filter(b => b.status === state.filter);
  if (state.query.trim()) {
    const q = state.query.toLowerCase();
    books = books.filter(b => (b.title + ' ' + b.authors).toLowerCase().includes(q));
  }

  libraryEl.innerHTML = '';
  emptyEl.classList.toggle('hidden', state.books.length > 0);

  for (const b of books) {
    const card = document.createElement('div');
    card.className = 'card';
    card.onclick = () => openEdit(b.id);

    const cover = b.cover_url
      ? `<img class="cover" src="${b.cover_url}" alt="">`
      : `<div class="cover placeholder">📖</div>`;

    const statusLabel = { read: 'Прочитано', reading: 'Читаю', planned: 'В планах' }[b.status] || 'В планах';
    const stars = '★'.repeat(b.rating || 0) + '☆'.repeat(5 - (b.rating || 0));

    card.innerHTML = `
      ${cover}
      <h3>${escapeHtml(b.title)}</h3>
      <p class="authors">${escapeHtml(b.authors || 'Автор неизвестен')}</p>
      <div class="meta-row">
        <span class="stars">${stars}</span>
        <span class="badge ${b.status}">${statusLabel}</span>
      </div>
    `;
    libraryEl.appendChild(card);
  }
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}

// --- Filters & search within library ---
document.querySelectorAll('.filter-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-chip').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    render();
  });
});

el('#librarySearch').addEventListener('input', (e) => {
  state.query = e.target.value;
  render();
});

// --- Add / search modal ---
const searchModal = el('#searchModal');
const editModal = el('#editModal');

el('#addBtn').addEventListener('click', () => {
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
  const cover = b.cover_url
    ? `<img class="edit-cover" id="coverPreview" src="${b.cover_url}">`
    : `<div class="edit-cover cover-placeholder" id="coverPreview">📖</div>`;

  el('#editForm').innerHTML = `
    ${cover}
    <input type="text" id="f-title" value="${escapeHtml(b.title)}" placeholder="Название">
    <input type="text" id="f-authors" value="${escapeHtml(b.authors || '')}" placeholder="Автор(ы)">
    <label class="btn btn-secondary cover-upload-btn" style="font-size:0.78rem">
      Загрузить свою обложку
      <input type="file" id="f-cover-file" accept="image/*" hidden>
    </label>
    <span class="field-label">Статус</span>
    <div class="status-row">
      <button class="status-opt" data-status="planned">В планах</button>
      <button class="status-opt" data-status="reading">Читаю</button>
      <button class="status-opt" data-status="read">Прочитано</button>
    </div>
    <span class="field-label">Оценка</span>
    <div class="rating-row">
      ${[1,2,3,4,5].map(n => `<button class="star-btn" data-star="${n}">★</button>`).join('')}
    </div>
    <span class="field-label">Заметки</span>
    <textarea id="f-notes" rows="3" placeholder="Ваши заметки…">${escapeHtml(b.notes || '')}</textarea>
    <div class="form-actions">
      <button class="btn" id="deleteBtn" style="background:#f3e4e4;color:#a3453f">Удалить</button>
      <button class="btn btn-primary" id="saveBtn">Сохранить</button>
    </div>
  `;

  let currentStatus = b.status || 'planned';
  let currentRating = b.rating || 0;
  let currentCover = b.cover_url || '';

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
    render();
    editModal.classList.add('hidden');
  });

  el('#deleteBtn').addEventListener('click', async () => {
    if (!confirm('Удалить эту книгу из библиотеки?')) return;
    await apiFetch('/api/books/' + id, { method: 'DELETE' });
    state.books = state.books.filter(x => x.id !== id);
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
  const me = await fetch('/api/me');
  if (!me.ok) {
    showLogin();
    return;
  }
  hideLogin();
  await loadBooks();
}

checkAuthAndLoad();
