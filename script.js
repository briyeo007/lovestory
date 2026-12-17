(() => {
  const STORAGE_KEY = 'loveBucketListState';       // { "item-N": true } — unchanged from v1
  const MEMORY_KEY = 'loveBucketListMemories';     // { "item-N": { date, note, hasPhoto } }
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- duplicate guard ----------
  // Each bucket item must have a unique checkbox id (it keys saved progress) and each
  // place a unique name. If a duplicate slips into the markup, keep the first one,
  // drop the rest and warn, so counts and saved data are never doubled.
  const placeKey = (item) => {
    if (item.dataset.place) return 'place:' + item.dataset.place;
    const nameEl = item.querySelector('.dest-name, .txt');
    return nameEl ? 'name:' + nameEl.textContent.replace(/[\s·&.,]/g, '').toLowerCase() : null;
  };
  const seenIds = new Set();
  const seenPlaces = new Set();
  const checkboxes = Array.from(document.querySelectorAll('.bucket-list input[type="checkbox"]')).filter((cb) => {
    const item = cb.closest('.bucket-item');
    const key = placeKey(item);
    if (seenIds.has(cb.id) || (key && seenPlaces.has(key))) {
      console.warn('[Someday With You] 중복 항목을 건너뛰었어요:', cb.id, key);
      item.remove();
      return false;
    }
    seenIds.add(cb.id);
    if (key) seenPlaces.add(key);
    return true;
  });
  const sections = Array.from(document.querySelectorAll('[data-section]'));
  const itemById = new Map(checkboxes.map((cb) => [cb.id, cb.closest('.bucket-item')]));

  const readJSON = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch (e) {
      return {};
    }
  };

  const writeJSON = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* storage full or blocked */ }
  };

  const state = readJSON(STORAGE_KEY);
  const memories = readJSON(MEMORY_KEY);
  const saveState = () => writeJSON(STORAGE_KEY, state);
  const saveMemories = () => writeJSON(MEMORY_KEY, memories);

  checkboxes.forEach((cb) => {
    if (state[cb.id]) cb.checked = true;
  });

  // ---------- helpers ----------
  const pad = (n) => String(n).padStart(2, '0');

  const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  const formatDate = (iso) => (iso ? iso.replace(/-/g, '.') : '');

  const getTitle = (item) => {
    if (item.dataset.title) return item.dataset.title;
    const dest = item.querySelector('.dest-name');
    const txt = item.querySelector('.txt, .dest-desc');
    return dest ? `${dest.textContent} · ${txt.textContent}` : txt.textContent;
  };

  const getSection = (item) => item.closest('[data-section]');

  const hasMemoryContent = (mem) => Boolean(mem && (mem.note || mem.hasPhoto));

  // ---------- photo store (IndexedDB, this browser only) ----------
  const photoStore = (() => {
    let dbPromise;
    const open = () => {
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          if (!('indexedDB' in window)) {
            reject(new Error('IndexedDB unsupported'));
            return;
          }
          const req = indexedDB.open('someday-with-you', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('photos');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      return dbPromise;
    };
    const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction('photos', mode);
      const req = fn(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    }));
    return {
      get: (id) => run('readonly', (s) => s.get(id)),
      set: (id, blob) => run('readwrite', (s) => s.put(blob, id)),
      remove: (id) => run('readwrite', (s) => s.delete(id)),
    };
  })();

  const photoUrls = new Map();

  const getPhotoUrl = async (id) => {
    if (photoUrls.has(id)) return photoUrls.get(id);
    try {
      const blob = await photoStore.get(id);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      photoUrls.set(id, url);
      return url;
    } catch (e) {
      return null;
    }
  };

  const dropPhotoUrl = (id) => {
    if (photoUrls.has(id)) {
      URL.revokeObjectURL(photoUrls.get(id));
      photoUrls.delete(id);
    }
  };

  // Downscale before storing so photos stay light (max 1600px, JPEG).
  const resizeImage = (file, maxSize = 1600, quality = 0.85) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode failed'))), 'image/jpeg', quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode failed'));
    };
    img.src = url;
  });

  // ---------- card footer (date + memory button) ----------
  checkboxes.forEach((cb) => {
    const item = itemById.get(cb.id);
    const foot = document.createElement('div');
    foot.className = 'item-foot';
    foot.innerHTML = '<span class="item-date"></span><button type="button" class="memory-btn"></button>';
    foot.querySelector('.memory-btn').addEventListener('click', () => openEditor(cb.id));
    item.querySelector('label').after(foot);   // before any place links
  });

  function renderItem(cb) {
    const item = itemById.get(cb.id);
    const mem = memories[cb.id];
    const done = cb.checked;
    const isDest = item.classList.contains('destination-card');
    item.classList.toggle('is-done', done);

    const dateEl = item.querySelector('.item-date');
    if (done) {
      if (mem && mem.date) dateEl.textContent = isDest ? formatDate(mem.date) : `✓ ${formatDate(mem.date)}`;
      else dateEl.textContent = isDest ? '' : '✓ 함께 했어요';
    } else {
      dateEl.textContent = isDest ? '' : '♡ 언젠가 함께';
    }

    const btn = item.querySelector('.memory-btn');
    btn.hidden = !done;
    btn.textContent = hasMemoryContent(mem) ? '추억 보기' : '추억 남기기';
    btn.setAttribute('aria-label', `${getTitle(item)} — ${btn.textContent}`);
  }

  // ---------- progress ----------
  const overallFill = document.getElementById('overall-fill');
  const overallTrack = overallFill.parentElement;
  const overallCount = document.getElementById('overall-count');
  const overallPercent = document.getElementById('overall-percent');
  const overallTotal = document.getElementById('overall-total');

  function updateProgress() {
    const total = checkboxes.length;
    const done = checkboxes.filter((cb) => cb.checked).length;
    const percent = total ? Math.round((done / total) * 100) : 0;

    overallFill.style.width = percent + '%';
    overallTrack.setAttribute('aria-valuenow', percent);
    overallCount.textContent = done;
    overallPercent.textContent = percent;
    overallTotal.textContent = total;

    const allCount = document.querySelector('[data-count="all"]');
    if (allCount) allCount.textContent = `${done}/${total}`;

    sections.forEach((section) => {
      const sectionBoxes = Array.from(section.querySelectorAll('input[type="checkbox"]'));
      const sectionDone = sectionBoxes.filter((cb) => cb.checked).length;
      const doneEl = section.querySelector('.cat-progress .done');
      if (doneEl) doneEl.textContent = sectionDone;
      const totalEl = section.querySelector('.cat-progress .total');
      if (totalEl) totalEl.textContent = sectionBoxes.length;
      const bar = section.querySelector('.cat-bar-fill');
      if (bar) bar.style.width = (sectionBoxes.length ? (sectionDone / sectionBoxes.length) * 100 : 0) + '%';
      const chipCount = document.querySelector(`[data-count="${section.id}"]`);
      if (chipCount) chipCount.textContent = `${sectionDone}/${sectionBoxes.length}`;
    });
  }

  function spawnBurst(labelEl) {
    if (reduceMotion.matches) return;
    for (let i = 0; i < 6; i++) {
      const el = document.createElement('span');
      el.className = 'burst-heart';
      el.setAttribute('aria-hidden', 'true');
      el.textContent = '♥';
      const angle = (-Math.PI / 2) + (Math.random() - 0.5) * 2.2;
      const dist = 28 + Math.random() * 26;
      el.style.setProperty('--bx', Math.cos(angle) * dist + 'px');
      el.style.setProperty('--by', Math.sin(angle) * dist + 'px');
      el.style.fontSize = (9 + Math.random() * 6) + 'px';
      el.style.opacity = 0.6 + Math.random() * 0.4;
      el.style.animationDelay = (i * 0.03) + 's';
      labelEl.appendChild(el);
      setTimeout(() => el.remove(), 1100);
    }
  }

  checkboxes.forEach((cb) => {
    cb.addEventListener('change', () => {
      state[cb.id] = cb.checked;
      saveState();

      // record the completion date the first time an item is checked
      if (cb.checked && !(memories[cb.id] && memories[cb.id].date)) {
        memories[cb.id] = { ...memories[cb.id], date: todayISO() };
        saveMemories();
      }

      renderItem(cb);
      updateProgress();
      renderMemories();

      const item = itemById.get(cb.id);
      item.classList.remove('pop');
      void item.offsetWidth;
      if (cb.checked) {
        item.classList.add('pop');
        spawnBurst(cb.nextElementSibling);
      }
    });
  });

  // ---------- memories ----------
  const memoryGrid = document.getElementById('memory-grid');
  const memoryEmpty = document.getElementById('memory-empty');
  const memoryCount = document.getElementById('memory-count');
  const domOrder = new Map(checkboxes.map((cb, i) => [cb.id, i]));
  let renderToken = 0;

  function renderMemories() {
    const token = ++renderToken;
    const done = checkboxes.filter((cb) => cb.checked).map((cb) => cb.id);

    // newest first; undated memories keep list order at the end
    done.sort((a, b) => {
      const da = (memories[a] && memories[a].date) || '';
      const db = (memories[b] && memories[b].date) || '';
      if (da !== db) return da < db ? 1 : -1;
      return domOrder.get(a) - domOrder.get(b);
    });

    memoryCount.textContent = done.length;
    memoryEmpty.hidden = done.length > 0;

    const fragment = document.createDocumentFragment();
    done.forEach((id) => {
      const item = itemById.get(id);
      const section = getSection(item);
      const mem = memories[id] || {};

      const li = document.createElement('li');
      li.className = 'memory-card';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'memory-card-btn';
      btn.addEventListener('click', () => openEditor(id));

      const photo = document.createElement('span');
      photo.className = 'memory-photo';
      const emoji = document.createElement('span');
      emoji.className = 'memory-photo-emoji';
      emoji.setAttribute('aria-hidden', 'true');
      emoji.textContent = section.dataset.emoji || '♥';
      photo.appendChild(emoji);

      if (mem.hasPhoto) {
        getPhotoUrl(id).then((url) => {
          if (!url || token !== renderToken) return;
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.src = url;
          photo.appendChild(img);
        });
      }

      const body = document.createElement('span');
      body.className = 'memory-body';

      const meta = document.createElement('span');
      meta.className = 'memory-meta';
      const date = document.createElement('span');
      date.className = 'memory-date';
      date.textContent = mem.date ? formatDate(mem.date) : 'Someday';
      const cat = document.createElement('span');
      cat.textContent = section.dataset.label;
      meta.append(date, cat);

      const title = document.createElement('span');
      title.className = 'memory-title';
      title.textContent = getTitle(item);

      body.append(meta, title);

      if (mem.note) {
        const note = document.createElement('span');
        note.className = 'memory-note';
        note.textContent = mem.note;
        body.appendChild(note);
      }

      btn.append(photo, body);
      btn.setAttribute('aria-label', `${getTitle(item)} 추억 열기`);
      li.appendChild(btn);
      fragment.appendChild(li);
    });

    memoryGrid.replaceChildren(fragment);
  }

  // ---------- memory editor ----------
  const dialog = document.getElementById('memory-dialog');
  const form = document.getElementById('memory-form');
  const dialogTitle = document.getElementById('memory-dialog-title');
  const dateInput = document.getElementById('memory-date');
  const noteInput = document.getElementById('memory-note');
  const noteCount = document.getElementById('memory-note-count');
  const photoInput = document.getElementById('memory-photo');
  const photoPreview = document.getElementById('memory-photo-preview');
  const photoRemove = document.getElementById('memory-photo-remove');
  const photoHint = document.getElementById('memory-photo-hint');
  const saveBtn = document.getElementById('memory-save');
  const defaultHint = photoHint.textContent;

  let editingId = null;
  let pendingPhoto;           // undefined = unchanged, null = remove, Blob = replace
  let previewUrl = null;      // temporary object URL for a newly picked photo

  const setHint = (text, isError) => {
    photoHint.textContent = text;
    photoHint.classList.toggle('is-error', Boolean(isError));
  };

  const clearPreviewUrl = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
  };

  const showPreview = (url) => {
    photoPreview.hidden = !url;
    photoRemove.hidden = !url;
    if (url) photoPreview.src = url;
    else photoPreview.removeAttribute('src');
  };

  async function openEditor(id) {
    const item = itemById.get(id);
    const mem = memories[id] || {};
    editingId = id;
    pendingPhoto = undefined;
    clearPreviewUrl();
    setHint(defaultHint);
    saveBtn.disabled = false;

    dialogTitle.textContent = getTitle(item);
    dateInput.max = todayISO();
    dateInput.value = mem.date || '';
    noteInput.value = mem.note || '';
    noteCount.textContent = noteInput.value.length;
    photoInput.value = '';
    photoPreview.alt = `${getTitle(item)} 추억 사진`;
    showPreview(null);

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');

    if (mem.hasPhoto) {
      const url = await getPhotoUrl(id);
      if (editingId === id && pendingPhoto === undefined) showPreview(url);
    }
  }

  const closeEditor = () => {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  };

  noteInput.addEventListener('input', () => {
    noteCount.textContent = noteInput.value.length;
  });

  photoInput.addEventListener('change', async () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;
    setHint('사진을 준비하고 있어요…');
    try {
      const blob = await resizeImage(file);
      pendingPhoto = blob;
      clearPreviewUrl();
      previewUrl = URL.createObjectURL(blob);
      showPreview(previewUrl);
      setHint(defaultHint);
    } catch (e) {
      setHint('이 사진은 불러올 수 없어요. JPG나 PNG 사진으로 다시 시도해 주세요.', true);
    }
  });

  photoRemove.addEventListener('click', () => {
    pendingPhoto = null;
    clearPreviewUrl();
    photoInput.value = '';
    showPreview(null);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = editingId;
    if (!id) return;
    const mem = { ...memories[id] };
    mem.date = dateInput.value || '';
    mem.note = noteInput.value.trim();

    saveBtn.disabled = true;
    try {
      if (pendingPhoto instanceof Blob) {
        await photoStore.set(id, pendingPhoto);
        mem.hasPhoto = true;
        dropPhotoUrl(id);
      } else if (pendingPhoto === null) {
        await photoStore.remove(id);
        mem.hasPhoto = false;
        dropPhotoUrl(id);
      }
    } catch (err) {
      setHint('사진을 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.', true);
      saveBtn.disabled = false;
      return;
    }

    if (mem.date || mem.note || mem.hasPhoto) memories[id] = mem;
    else delete memories[id];
    saveMemories();

    renderItem(itemById.get(id).querySelector('input'));
    renderMemories();
    closeEditor();
  });

  dialog.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', closeEditor));

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeEditor();   // backdrop click
  });

  dialog.addEventListener('close', () => {
    clearPreviewUrl();
    editingId = null;
  });

  // ---------- filters ----------
  const filterButtons = Array.from(document.querySelectorAll('[data-filter]'));
  const statusButtons = Array.from(document.querySelectorAll('[data-status]'));
  const listEl = document.getElementById('list');
  const addDestination = document.querySelector('.add-destination-card');
  let currentFilter = 'all';
  let currentStatus = 'all';

  sections.forEach((section) => {
    const empty = document.createElement('p');
    empty.className = 'category-empty';
    empty.hidden = true;
    section.appendChild(empty);
  });

  function applyFilters(animate) {
    sections.forEach((section) => {
      const matchCat = currentFilter === 'all' || section.id === currentFilter;
      let visible = 0;

      section.querySelectorAll('.bucket-list').forEach((list) => {
        let listVisible = 0;
        list.querySelectorAll('.bucket-item').forEach((item) => {
          const done = item.classList.contains('is-done');
          const show = currentStatus === 'all' || (currentStatus === 'done') === done;
          item.hidden = !show;
          if (show) listVisible++;
        });
        list.hidden = listVisible === 0;
        const subhead = list.previousElementSibling;
        if (subhead && subhead.classList.contains('section-subhead')) subhead.hidden = listVisible === 0;
        visible += listVisible;
      });

      const empty = section.querySelector('.category-empty');
      empty.hidden = visible > 0;
      empty.textContent = currentStatus === 'done' ? '아직 함께 이룬 항목이 없어요. 곧 채워질 거예요 ♡' : '모두 함께 이뤘어요 ♥';

      section.hidden = !matchCat;
      if (animate && matchCat && !reduceMotion.matches) {
        section.classList.remove('fade-in');
        void section.offsetWidth;
        section.classList.add('fade-in');
      }
    });

    if (addDestination) addDestination.hidden = currentStatus !== 'all';

    filterButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === currentFilter)));
    statusButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.status === currentStatus)));
  }

  const scrollToListIfNeeded = () => {
    if (listEl.getBoundingClientRect().top < 0) {
      listEl.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    }
  };

  filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentFilter = btn.dataset.filter;
      applyFilters(true);
      scrollToListIfNeeded();
      const hash = currentFilter === 'all' ? '' : '#' + currentFilter;
      history.replaceState(null, '', location.pathname + location.search + hash);
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  });

  statusButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentStatus = btn.dataset.status;
      applyFilters(true);
    });
  });

  // ---------- initial render ----------
  checkboxes.forEach(renderItem);
  updateProgress();
  renderMemories();

  const filterFromHash = () => {
    const hash = location.hash.slice(1);
    if (!sections.some((s) => s.id === hash)) return false;
    currentFilter = hash;
    return true;
  };

  filterFromHash();
  applyFilters(false);

  window.addEventListener('hashchange', () => {
    if (filterFromHash()) applyFilters(true);
  });

  // ---------- date routine: gentle "this week" hint ----------
  // Alternates every week (Seoul ↔ drive). Purely a suggestion — nothing is enforced or saved.
  (() => {
    const cards = Array.from(document.querySelectorAll('[data-routine]'));
    if (!cards.length) return;
    const anchor = new Date(2026, 0, 5);   // a Monday; week of 2026-01-05 = Seoul week
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weeks = Math.floor(Math.round((today - anchor) / 86400000) / 7);
    const turn = ((weeks % 2) + 2) % 2;
    cards.forEach((card) => {
      const isNow = Number(card.dataset.routine) === turn;
      card.classList.toggle('is-now', isNow);
      card.querySelector('.routine-now').hidden = !isNow;
    });
  })();

  // ---------- scroll reveal ----------
  document.querySelectorAll('.bucket-list').forEach((list) => {
    Array.from(list.children).forEach((item, i) => {
      item.classList.add('reveal');
      item.style.setProperty('--i', Math.min(i % 6, 5));
    });
  });

  const revealTargets = Array.from(document.querySelectorAll('.reveal'));
  const finishReveal = (el) => {
    el.classList.add('is-visible');
    // drop the reveal transition afterwards so it doesn't delay hover effects
    setTimeout(() => {
      el.classList.remove('reveal', 'is-visible');
      el.style.removeProperty('--i');
    }, 1100);
  };

  if ('IntersectionObserver' in window && !reduceMotion.matches) {
    const revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          finishReveal(entry.target);
          revealObserver.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });
    revealTargets.forEach((el) => revealObserver.observe(el));
  } else {
    revealTargets.forEach((el) => el.classList.remove('reveal'));
  }

  // ---------- floating hearts background ----------
  const field = document.getElementById('heart-field');
  const heartGlyphs = ['♥', '♡'];

  function spawnFloatingHeart() {
    if (document.hidden || reduceMotion.matches) return;
    const el = document.createElement('span');
    el.className = 'floating-heart';
    el.textContent = heartGlyphs[Math.floor(Math.random() * heartGlyphs.length)];
    const size = 10 + Math.random() * 14;
    const duration = 12 + Math.random() * 8;
    const drift = (Math.random() - 0.5) * 120;

    el.style.left = Math.random() * 100 + 'vw';
    el.style.fontSize = size + 'px';
    el.style.animationDuration = duration + 's';
    el.style.setProperty('--drift', drift + 'px');

    field.appendChild(el);
    setTimeout(() => el.remove(), duration * 1000 + 200);
  }

  setInterval(spawnFloatingHeart, 2400);
  for (let i = 0; i < 3; i++) {
    setTimeout(spawnFloatingHeart, i * 600);
  }
})();
