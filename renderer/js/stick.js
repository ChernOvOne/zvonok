// Rumpus — стикеры: выбор рядом с полем ввода, паки сервера, свои паки из картинок и обмен паками одним файлом.
import { icon } from './icons.js';
import * as U from './util.js';

const esc = U.esc;
const $ = (s, r = document) => r.querySelector(s);
const MAX = 512 * 1024, SIDE = 512, PER = 120;

export function createStick(A) {
  const { S, net, toast } = A;
  S.packs = [];
  const srv = () => A.talk().srv();
  const canAdd = () => !S.info?.managed || S.info?.membersRooms !== false || A.myCan('assets');
  const own = (p) => !S.info?.managed || p.byId === S.me?.id || A.myCan('assets');
  let tab = 'emo', cur = '', wait = null;
  const img = (f, c = '') => `<img src="${esc(A.fileUrl(f))}" alt="" loading="lazy" draggable="false"${c ? ` class="${c}"` : ''}>`;
  const recent = () => { const all = new Set(S.packs.flatMap((p) => p.list)); return (S.cfg.stRecent || []).filter((f) => all.has(f)).slice(0, 16); };
  const html = (m) => `<button type="button" class="stk1" data-pack="${esc(m.st.p || '')}" title="${esc(S.packs.find((p) => p.id === m.st.p)?.name || 'Стикер')}">${img(m.st.f)}</button>`;

  // ---------- выбор ----------
  const cells = () => {
    const l = cur === 'last' ? recent() : S.packs.find((x) => x.id === cur)?.list || [];
    return l.length ? l.map((f) => `<button type="button" data-st="${esc(f)}">${img(f)}</button>`).join('') : `<div class="empty"><span class="big-ico">${icon('sticker', 26)}</span><b>${S.packs.length ? 'Здесь появятся ваши последние стикеры' : 'Паков пока нет'}</b>${S.packs.length || !canAdd() ? '' : '<span>Соберите пак из своих картинок или добавьте готовый файл</span>'}</div>`;
  };
  function grid() {
    const p = S.packs.find((x) => x.id === cur), e = $('#st-g'); if (!e) return; e.scrollTop = 0; e.innerHTML = cells();
    const n = $('#st-n'); if (n) n.innerHTML = cur === 'last' ? 'Недавние' : p ? `<span data-nt>${esc(p.name)}</span>` : '';
    for (const b of document.querySelectorAll('#st-p [data-p]')) b.setAttribute('aria-pressed', String(b.dataset.p === cur));
  }
  function body() {
    if (tab === 'emo') return A.emojiHtml();
    if (!S.packs.some((p) => p.id === cur) && cur !== 'last') cur = '';
    cur ||= recent().length ? 'last' : S.packs[0]?.id || 'last';
    return `<div class="st-h"><b id="st-n"></b><button type="button" class="btn small" id="st-m">${icon('gear', 14)}Паки</button></div><div class="st-g" id="st-g">${cells()}</div>
      ${S.packs.length ? `<div class="st-p" id="st-p"><button type="button" data-p="last" title="Недавние" aria-label="Недавние">${icon('clock', 20)}</button>${S.packs.map((p) => `<button type="button" data-p="${p.id}" title="${esc(p.name)}" aria-label="${esc(p.name)}">${img(p.list[0])}</button>`).join('')}</div>` : ''}`;
  }
  function open(anchor, to) {
    if (to) { tab = 'st'; if (to !== true) cur = to; }
    const two = srv(); if (!two) tab = 'emo';
    A.openMenu(anchor, `<div class="emo-pick${two ? ' two' : ''}">${two ? `<div class="sg"><button type="button" data-tab="emo" aria-pressed="${tab === 'emo'}">Эмодзи</button><button type="button" data-tab="st" aria-pressed="${tab === 'st'}">Стикеры</button></div>` : ''}<div class="pk-b" id="pk-b">${body()}</div></div>`, { pop: true });
    grid(); $('#st-p [aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    $('#menu').onclick = (e) => {
      const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; return open(anchor); }
      const p = e.target.closest('[data-p]'); if (p) { cur = p.dataset.p; return grid(); }
      if (e.target.closest('#st-m')) { A.closeMenu(); return manage(); }
      const s = e.target.closest('[data-st]'); if (s) { if (send(s.dataset.st) && !e.shiftKey) A.closeMenu(); return; }
      A.emojiClick(e);
    };
  }
  function send(f) {
    if (!net.send({ t: 'msg', room: S.sel, st: f, reply: S.replyTo?.id })) { toast('Нет связи с сервером', 'warn'); return false; }
    if (S.replyTo) A.cancelReply(); A.saveCfg({ stRecent: [f, ...(S.cfg.stRecent || []).filter((x) => x !== f)].slice(0, 24) }); return true;
  }

  // ---------- картинка → стикер ----------
  async function moving(b) { if (b.type === 'image/gif') return true; const u = new Uint8Array(await b.slice(0, 64).arrayBuffer()), s = String.fromCharCode(...u); return (s.startsWith('RIFF') && s.includes('ANIM')) || (s.includes('PNG') && s.includes('acTL')); }
  async function make(b) {
    if (await moving(b)) { if (b.size > MAX) throw new Error('движущаяся картинка больше 512 КБ'); return { blob: b, mime: b.type || 'image/webp' }; }
    const im = await createImageBitmap(b, { imageOrientation: 'from-image' }), k = Math.min(1, SIDE / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k)); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); im.close?.();
    for (const q of [.92, .8, .6]) { const o = await new Promise((ok) => c.toBlob(ok, 'image/webp', q)); if (o && o.size <= MAX) return { blob: o, mime: 'image/webp', w: c.width, h: c.height }; }
    throw new Error('картинка слишком большая');
  }
  async function put(blobs, say) {
    const ids = [], bad = [];
    for (const [i, b] of blobs.entries()) {
      say?.(i + 1, blobs.length);
      try { const s = await make(b); ids.push((await A.upload({ file: s.blob, name: 'sticker.' + (s.mime.split('/')[1] || 'webp'), mime: s.mime, w: s.w, h: s.h })).id); } catch (e) { bad.push(`${b.name || i + 1}: ${/decode|source image/i.test(e.message) ? 'это не картинка' : e.message}`); }
    }
    if (bad.length) toast(`Не получилось добавить: ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? ` и ещё ${bad.length - 3}` : ''}`, 'warn', null, 7000);
    return ids;
  }
  const made = (name, files) => new Promise((ok) => { const nonce = U.uid(); wait = { nonce, ok }; if (!net.send({ t: 'pack_new', name, files, nonce })) { wait = null; ok(''); } setTimeout(() => ok(''), 8000); });

  // ---------- паки сервера ----------
  function manage() {
    A.openModal(`<div class="dlg wide-list pks"><h2>${icon('sticker', 18)}Паки стикеров</h2><div class="pk-l" id="pk-l"></div><input type="file" id="pk-i" accept="image/png,image/webp,image/gif,image/jpeg" multiple hidden><input type="file" id="pk-f"${window.zv?.mobile ? '' : ' accept=".rpack,application/json"'} multiple hidden><div class="hint" id="pk-s"></div>
      <div class="dlg-btns">${canAdd() ? `<button type="button" class="btn" id="pk-in">${icon('download', 16)}Из файла</button><button type="button" class="btn primary" id="pk-n">${icon('plus', 16)}Новый пак</button><span class="sp_"></span>` : ''}<button type="button" class="btn" data-close>Закрыть</button></div></div>`);
    list(); let to = null; const st = (t) => { const e = $('#pk-s'); if (e) e.textContent = t || ''; }, busy = (on) => { for (const b of document.querySelectorAll('.pks .btn, .pks .icon-btn')) if (!b.hasAttribute('data-close')) b.disabled = on; };
    if (canAdd()) {
      $('#pk-n').onclick = () => { to = null; $('#pk-i').click(); }; $('#pk-in').onclick = () => $('#pk-f').click();
      $('#pk-f').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; busy(true); const got = []; try { for (const f of fs) { const n = await load(f, st); if (n) got.push(n); } } finally { st(''); busy(false); } if (got.length) toast(got.length > 1 ? `Добавлено паков: ${got.length}` : `Пак «${got[0]}» добавлен`, 'ok'); };
    }
    $('#pk-i').onchange = async (e) => {
      const fs = [...e.target.files].slice(0, PER); e.target.value = ''; if (!fs.length) return; if (!to) return naming(fs);
      busy(true); const ids = await put(fs, (i, n) => st(`Добавляю ${i} из ${n}…`)); st(''); busy(false); if (ids.length) net.send({ t: 'pack_add', id: to, files: ids });
    };
    $('#pk-l').onclick = (e) => {
      const b = e.target.closest('[data-k]'), p = b && S.packs.find((x) => x.id === b.closest('[data-id]').dataset.id); if (!p) return;
      if (b.dataset.k === 'more') return A.openMenu(b, [...(A.MOBILE ? [] : [{ label: 'Сохранить файлом, чтобы поделиться', icon: 'download', fn: () => save(p) }]), ...(own(p) ? [{ label: 'Добавить стикеры', icon: 'plus', fn: () => { to = p.id; $('#pk-i')?.click(); } }, { label: 'Убрать лишние', icon: 'x', fn: () => prune(p.id) }, { label: 'Переименовать', icon: 'edit', fn: () => rename(p) }, '-', { label: 'Удалить пак', icon: 'trash', danger: true, fn: () => A.dialog({ title: `Удалить пак «${p.name}»?`, ico: 'trash', danger: true, ok: 'Удалить', text: 'Он пропадёт у всех на сервере. В переписке останутся пустые места.', onOk: () => { net.send({ t: 'pack_del', id: p.id }); }, onClose: () => setTimeout(manage, 0) }) }] : [])]);
      A.closeModal(); open($('#emo'), p.id);
    };
  }
  const n_ = (n) => `${n} ${U.plural(n, 'стикер', 'стикера', 'стикеров')}`;
  function list() { const e = $('#pk-l'); if (e) e.innerHTML = S.packs.length ? S.packs.map((p) => `<div class="pk1" data-id="${p.id}"><button type="button" class="pk0" data-k="open"><span class="pkt"><b data-nt>${esc(p.name)}</b><small>${n_(p.list.length)} · <span data-nt>${esc(p.by)}</span></small></span><span class="pkv">${p.list.slice(0, 6).map((f) => img(f)).join('')}</span></button><button type="button" class="icon-btn" data-k="more" title="Ещё" aria-label="Ещё">${icon('dots', 18)}</button></div>`).join('') : `<p class="hint">${canAdd() ? 'Паков пока нет. Выберите сразу несколько картинок, и из них получится пак для всех на сервере. Готовый пак добавляется файлом .rpack.' : 'Паков пока нет. Добавить их может модератор.'}</p>`; }
  const rename = (p) => A.dialog({ title: 'Название пака', field: { label: 'Название', value: p.name, max: 40 }, ok: 'Сохранить', onOk: (v, err) => { if (!v.f1.trim()) { err('Введите название'); return false; } net.send({ t: 'pack_name', id: p.id, name: v.f1.trim() }); }, onClose: () => setTimeout(manage, 0) });
  function naming(files) {
    const urls = files.slice(0, 12).map((f) => URL.createObjectURL(f));
    A.openModal(`<form class="dlg" id="pkn" autocomplete="off"><h2>${icon('sticker', 18)}Новый пак</h2><div class="pkv big">${urls.map((u) => `<img src="${u}" alt="">`).join('')}</div><label class="field"><span class="lbl">Название</span><input class="txt" id="pkn-n" maxlength="40" placeholder="Например, Наши" autofocus></label><div class="dlg-err" id="pkn-e"></div><div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="submit" class="btn primary" id="pkn-ok">Создать</button></div></form>`, { onClose: () => urls.forEach((u) => URL.revokeObjectURL(u)) });
    $('#pkn').onsubmit = async (e) => {
      e.preventDefault(); const name = $('#pkn-n').value.trim(), b = $('#pkn-ok'); if (!name) { $('#pkn-e').textContent = 'Введите название'; return; } b.disabled = true;
      const ids = await put(files, (i, n) => { b.textContent = `${i} из ${n}…`; }); if (!ids.length) { b.disabled = false; b.textContent = 'Создать'; return; }
      const id = await made(name, ids); if (id) toast(`Пак «${name}» готов, он есть у всех на сервере`, 'ok'); manage();
    };
  }
  function prune(id) {
    const p = S.packs.find((x) => x.id === id); if (!p) return manage();
    A.openModal(`<div class="dlg wide-list"><h2 data-nt>${esc(p.name)}</h2><span class="hint">Нажмите на стикер, чтобы убрать его из пака</span><div class="st-g" id="pr-g">${p.list.map((f) => `<button type="button" data-f="${esc(f)}" title="Убрать">${img(f)}</button>`).join('')}</div><div class="dlg-btns"><button type="button" class="btn primary" id="pr-ok">Готово</button></div></div>`);
    $('#pr-g').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b && net.send({ t: 'pack_drop', id, f: b.dataset.f })) b.remove(); }; $('#pr-ok').onclick = () => { A.closeModal(); manage(); };
  }

  // ---------- пак одним файлом: название и картинки внутри ----------
  const b64 = (b) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(b); });
  async function save(p) {
    const fn = p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'pack';
    try {
      const l = []; for (const f of p.list) { const r = await fetch(A.fileUrl(f)); if (r.ok) l.push(await b64(await r.blob())); }
      A.saveBlob(new Blob([JSON.stringify({ rumpus: 'pack', v: 1, name: p.name, list: l })], { type: 'application/json' }), `${fn}.rpack`);
    } catch { toast('Не получилось сохранить пак', 'warn'); }
  }
  async function load(file, st = () => {}) {
    let j; try { if (file.size > 80 * 1048576) throw 0; j = JSON.parse(await file.text()); } catch { return toast(`«${file.name}» не похож на пак стикеров`, 'warn'); }
    if (j?.rumpus !== 'pack' || !Array.isArray(j.list)) return toast(`«${file.name}» не похож на пак стикеров`, 'warn');
    const blobs = []; for (const d of j.list.slice(0, PER)) { const m = /^data:(image\/(?:webp|png|gif));base64,([A-Za-z0-9+/=]+)$/.exec(d); if (!m) continue; const s = atob(m[2]), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); blobs.push(new Blob([u], { type: m[1] })); }
    if (!blobs.length) return toast(`В «${file.name}» нет картинок`, 'warn');
    const name = String(j.name || file.name.replace(/\.[^.]+$/, '')).slice(0, 40), ids = await put(blobs, (i, n) => st(`${name}: ${i} из ${n}…`)); return ids.length && await made(name, ids) ? name : '';
  }
  /** Из фотографии в чате. */
  async function fromPhoto(anchor, f) {
    const go = async (p) => {
      let b; try { const r = await fetch(A.fileUrl(f.id)); if (!r.ok) throw 0; b = await r.blob(); } catch { return toast('Файл не открылся', 'warn'); }
      if (!p) return naming([new File([b], f.name, { type: b.type || f.mime })]); const ids = await put([b]); if (ids.length && net.send({ t: 'pack_add', id: p.id, files: ids })) toast(`Стикер теперь в паке «${p.name}»`, 'ok');
    };
    const l = S.packs.filter(own); if (!l.length) return go(null);
    A.openMenu(anchor, [...l.map((p) => ({ label: p.name, icon: 'sticker', fn: () => go(p) })), '-', { label: 'Новый пак', icon: 'plus', fn: () => go(null) }], { head: '<div class="menu-head">В какой пак положить</div>' });
  }
  net.on('packs', (m) => { S.packs = m.packs || []; if (wait && m.nonce === wait.nonce) { wait.ok(m.made || ''); wait = null; } list(); if ($('#st-g') && $('#menu .emo-pick') && tab === 'st') { $('#pk-b').innerHTML = body(); grid(); } A.renderFeed('keep'); });
  document.addEventListener('click', (e) => { const b = e.target.closest?.('.stk1'); if (b && S.packs.some((p) => p.id === b.dataset.pack)) open($('#emo'), b.dataset.pack); });
  document.addEventListener('error', (e) => { const i = e.target; if (i.tagName === 'IMG' && i.closest?.('.stk1')) i.closest('.stk1').classList.add('gone'); }, true);
  return { open, manage, html, load, fromPhoto, canAdd };
}
