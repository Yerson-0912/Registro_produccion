const $app = document.getElementById('app');
let me = null, procs = [], tab = 'hoy', area = null;
const el = (tag, txt, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };
const btn = (txt, fn, cls) => { const b = el('button', txt, 'btn ' + (cls || '')); b.onclick = fn; return b; };
const field = (lbl, input) => { const w = el('div'); w.append(el('label', lbl), input); return w; };
const input = (type, ph, val) => { const i = el('input'); i.type = type; if (ph) i.placeholder = ph; if (val != null) i.value = val; return i; };
const pad = n => String(n).padStart(2, '0');
const dstr = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const tstr = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const hrs = m => (m / 60).toFixed(2);

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { me = null; renderLogin(); throw new Error('Sesión vencida'); }
  if (!r.ok) throw new Error(data.error || 'Error');
  return data;
}
const fail = e => alert(e.message);

// ---------- Login ----------
function renderLogin(msg) {
  $app.textContent = '';
  const c = el('div', null, 'card login');
  c.append(el('h1', 'Registro de producción'));
  const u = input('text'), p = input('password'), m = el('div', msg || '', 'msg er');
  u.autocomplete = 'username'; p.autocomplete = 'current-password';
  const go = async () => {
    try { me = await api('/login', 'POST', { username: u.value, password: p.value }); await start(); }
    catch (e) { m.textContent = e.message; }
  };
  p.onkeydown = e => { if (e.key === 'Enter') go(); };
  c.append(field('Usuario', u), field('Contraseña', p), el('p'), btn('Entrar', go, 'pri'), m);
  c.querySelector('button').style.width = '100%';
  $app.append(c);
}

async function start() { procs = await api('/processes'); tab = 'hoy'; renderShell(); }

// ---------- Estructura ----------
function renderShell() {
  $app.textContent = '';
  const top = el('div', null, 'top'), who = el('div', null, 'who');
  top.append(el('h1', 'Registro de producción'), who);
  who.append(el('span', me.name + (me.role === 'admin' ? ' (admin)' : '')),
    btn('Cambiar clave', changePw, 'sm'), btn('Salir', async () => { await api('/logout', 'POST'); me = null; renderLogin(); }, 'sm'));
  const tabs = el('div', null, 'tabs');
  const list = [['hoy', 'Hoy'], ['mine', 'Mis registros']];
  if (me.role === 'admin') list.push(['dash', 'Dashboard'], ['recs', 'Registros'], ['procs', 'Procesos'], ['users', 'Usuarios']);
  list.forEach(([k, t]) => { const b = el('button', t, 'tab' + (k === tab ? ' on' : '')); b.onclick = () => { tab = k; renderShell(); }; tabs.append(b); });
  const content = el('div'); content.id = 'content';
  $app.append(top, tabs, content);
  ({ hoy: viewHoy, mine: viewMine, dash: viewDash, recs: viewRecs, procs: viewProcs, users: viewUsers })[tab](content).catch(fail);
}
async function changePw() {
  const cur = prompt('Contraseña actual:'); if (cur === null) return;
  const nw = prompt('Nueva contraseña (mínimo 6 caracteres):'); if (nw === null) return;
  try { await api('/password', 'POST', { current: cur, new: nw }); alert('Contraseña actualizada.'); } catch (e) { fail(e); }
}

// ---------- Trabajador ----------
async function viewHoy(c) {
  const mine = await api('/records/mine');
  mine.filter(r => !r.end_ts).forEach(r => {
    const d = el('div', null, 'run'), q = input('number', 'Cantidad producida (' + r.unit + ')'); q.min = 0; q.inputMode = 'numeric'; q.style.margin = '8px 0';
    const n = input('text', 'Observaciones (opcional)'); n.style.marginBottom = '8px';
    d.append(el('b', r.area + ' · ' + r.process), el('div', 'Inició: ' + dstr(r.start_ts) + ' a las ' + tstr(r.start_ts), 'note'), q, n,
      btn('Marcar hora de fin (ahora)', async () => {
        if (q.value === '') return alert('Escribe la cantidad producida.');
        try { await api('/records/' + r.id + '/finish', 'POST', { quantity: q.value, note: n.value }); renderShell(); } catch (e) { fail(e); }
      }, 'pri'));
    c.append(d);
  });
  const card = el('div', null, 'card'), areas = [...new Set(procs.map(p => p.area))];
  if (!area || !areas.includes(area)) area = areas[0];
  const seg = el('div', null, 'seg');
  areas.forEach(a => { const b = el('button', a, a === area ? 'on' : ''); b.onclick = () => { area = a; renderShell(); }; seg.append(b); });
  const sel = el('select'); procs.filter(p => p.area === area).forEach(p => { const o = el('option', p.name); o.value = p.id; sel.append(o); });
  const msg = el('div', null, 'msg');
  card.append(el('h2', 'Iniciar un trabajo'), el('label', 'Área'), seg, field('Proceso', sel), el('p'),
    btn('Marcar hora de inicio (ahora)', async () => {
      try { await api('/records/start', 'POST', { process_id: sel.value }); renderShell(); } catch (e) { msg.textContent = e.message; msg.className = 'msg er'; }
    }, 'pri'),
    el('div', 'La hora de inicio no se puede editar. Al terminar, vuelve aquí y marca la hora de fin.', 'note'), msg);
  card.querySelector('.btn').style.width = '100%';
  c.append(card);
}
async function viewMine(c) {
  const mine = (await api('/records/mine')).filter(r => r.end_ts), card = el('div', null, 'card');
  card.append(el('h2', 'Mis registros'));
  if (!mine.length) card.append(el('div', 'Aún no tienes trabajos terminados.'));
  mine.forEach(r => { const d = el('div', null, 'item'), s = el('div');
    s.append(el('div', r.area + ' · ' + r.process + ': ' + r.quantity + ' ' + r.unit),
      el('small', dstr(r.start_ts) + ' · ' + tstr(r.start_ts) + '–' + tstr(r.end_ts) + ' (' + hrs(r.minutes) + ' h)' + (r.note ? ' · ' + r.note : '')));
    d.append(s); card.append(d); });
  c.append(card);
}

// ---------- Administrador ----------
const rangeQS = (a, b) => {
  const f = a.value ? new Date(a.value + 'T00:00:00').getTime() : '', t = b.value ? new Date(b.value + 'T23:59:59').getTime() : '';
  return `from=${f}&to=${t}`;
};
function bars(rows, fmt) {
  const box = el('div'); if (!rows.length) { box.textContent = 'Sin datos en este rango.'; return box; }
  const mx = Math.max(1, ...rows.map(r => r[1]));
  rows.forEach(r => { const d = el('div', null, 'bar'), t = el('div', null, 't'), i = el('i'); i.style.width = (r[1] / mx * 100) + '%'; t.append(i); d.append(el('span', r[0], 'l'), t, el('span', fmt(r[1]))); box.append(d); });
  return box;
}
function table(head, rows) {
  const t = el('table'), h = t.createTHead().insertRow(); head.forEach(x => h.append(el('th', x)));
  const b = t.createTBody(); rows.forEach(r => { const tr = b.insertRow(); r.forEach(x => tr.insertCell().textContent = x); });
  if (!rows.length) { const cell = b.insertRow().insertCell(); cell.colSpan = head.length; cell.textContent = 'Sin datos en este rango.'; }
  const w = el('div', null, 'scroll'); w.append(t); return w;
}
async function viewDash(c) {
  const d1 = input('date'), d2 = input('date'), now = new Date(), past = new Date(); past.setDate(past.getDate() - 30);
  d1.value = dstr(past); d2.value = dstr(now);
  const out = el('div'), ai = el('div', null, 'ai'), aiBtn = btn('Analizar con IA', null, 'pri');
  const card = el('div', null, 'card'), row = el('div', null, 'row');
  const csv = btn('Descargar CSV', () => { location.href = '/api/admin/export.csv?' + rangeQS(d1, d2); });
  row.append(field('Desde', d1), field('Hasta', d2), csv);
  card.append(el('h2', 'Dashboard'), row);
  const aiCard = el('div', null, 'card'); aiCard.append(el('h2', 'Análisis con IA'), aiBtn, ai);
  c.append(card, out, aiCard);
  async function load() {
    const all = await api('/admin/records?' + rangeQS(d1, d2)), f = all.filter(r => r.end_ts);
    const m = f.reduce((s, r) => s + r.minutes, 0); out.textContent = '';
    const k = el('div', null, 'kpis');
    [['Trabajos terminados', f.length], ['Horas registradas', hrs(m)], ['Empleados activos', new Set(f.map(r => r.user_id)).size], ['En curso ahora', all.filter(r => !r.end_ts).length]]
      .forEach(x => { const d = el('div', null, 'kpi'); d.append(el('b', x[1]), el('span', x[0])); k.append(d); });
    const h = {}, dd = {}, g = {}, e = {};
    f.forEach(r => {
      const key = r.area + ' · ' + r.process; h[key] = (h[key] || 0) + r.minutes; const day = dstr(r.start_ts); dd[day] = (dd[day] || 0) + r.minutes;
      const gg = g[key + '|' + r.unit] = g[key + '|' + r.unit] || { n: 0, q: 0, m: 0 }; gg.n++; gg.q += r.quantity || 0; gg.m += r.minutes;
      const u = e[r.user_name] = e[r.user_name] || { n: 0, m: 0 }; u.n++; u.m += r.minutes;
    });
    const c1 = el('div', null, 'card'), c2 = el('div', null, 'card'), c3 = el('div', null, 'card'), c4 = el('div', null, 'card');
    c1.append(k, el('h2', 'Horas por proceso'), bars(Object.entries(h).sort((a, b) => b[1] - a[1]).map(([a, v]) => [a, v / 60]), v => v.toFixed(1) + ' h'),
      el('h2', 'Horas por día (últimos 14 días)'), bars(Object.entries(dd).sort().slice(-14).map(([a, v]) => [a, v / 60]), v => v.toFixed(1) + ' h'));
    c3.append(el('h2', 'Productividad por proceso'), table(['Proceso', 'Registros', 'Cantidad', 'Horas', 'Cant./hora'],
      Object.entries(g).map(([key, v]) => { const [p, u] = key.split('|'); return [p, v.n, v.q + ' ' + u, hrs(v.m), v.m ? (v.q / (v.m / 60)).toFixed(1) : '-']; })));
    c4.append(el('h2', 'Por empleado'), table(['Empleado', 'Registros', 'Horas'], Object.entries(e).map(([n, v]) => [n, v.n, hrs(v.m)])));
    out.append(c1, c3, c4);
  }
  d1.onchange = d2.onchange = () => load().catch(fail);
  aiBtn.onclick = async () => {
    ai.textContent = 'Analizando…'; aiBtn.disabled = true;
    try { ai.textContent = (await api('/admin/ai?' + rangeQS(d1, d2), 'POST', {})).text; } catch (e) { ai.textContent = e.message; }
    aiBtn.disabled = false;
  };
  await load();
}
function setTime(base, hhmm, after) {
  const [h, m] = hhmm.split(':').map(Number); if (isNaN(h) || isNaN(m)) return null;
  const d = new Date(base); d.setHours(h, m, 0, 0); let t = d.getTime(); if (after && t <= after) t += 864e5; return t;
}
async function viewRecs(c) {
  const all = (await api('/admin/records')).slice(0, 200), card = el('div', null, 'card');
  card.append(el('h2', 'Registros (últimos 200)'));
  all.forEach(r => {
    const d = el('div', null, 'item'), s = el('div'), b = el('div');
    s.append(el('div', r.user_name + ' · ' + r.area + ' · ' + r.process + ': ' + (r.end_ts ? r.quantity + ' ' + r.unit : 'en curso')),
      el('small', dstr(r.start_ts) + ' · ' + tstr(r.start_ts) + '–' + (r.end_ts ? tstr(r.end_ts) : '…')));
    b.append(btn('Editar', async () => {
      const q = prompt('Cantidad (' + r.unit + '):', r.quantity ?? ''); if (q === null) return;
      const i = prompt('Hora de inicio (HH:MM):', tstr(r.start_ts)); if (i === null) return;
      const f = prompt('Hora de fin (HH:MM, vacío si sigue en curso):', r.end_ts ? tstr(r.end_ts) : ''); if (f === null) return;
      const st = setTime(r.start_ts, i); if (!st) return alert('Hora de inicio no válida.');
      const en = f.trim() ? setTime(st, f, st) : null; if (f.trim() && !en) return alert('Hora de fin no válida.');
      try { await api('/admin/records/' + r.id, 'PATCH', { quantity: q === '' ? null : Number(q), start_ts: st, end_ts: en }); renderShell(); } catch (e) { fail(e); }
    }, 'sm'), document.createTextNode(' '), btn('Borrar', async () => {
      if (confirm('¿Borrar este registro?')) { try { await api('/admin/records/' + r.id, 'DELETE'); renderShell(); } catch (e) { fail(e); } }
    }, 'sm'));
    d.append(s, b); card.append(d);
  });
  if (!all.length) card.append(el('div', 'No hay registros todavía.'));
  c.append(card);
}
async function viewProcs(c) {
  const list = await api('/admin/processes'), card = el('div', null, 'card'), add = el('div', null, 'card');
  card.append(el('h2', 'Procesos por área'));
  list.forEach(p => { const d = el('div', null, 'item'); d.append(el('span', p.area + ' · ' + p.name + ' (' + p.unit + ')'),
    btn('Quitar', async () => { if (confirm('¿Quitar este proceso? Los registros anteriores se conservan.')) { try { await api('/admin/processes/' + p.id, 'DELETE'); renderShell(); } catch (e) { fail(e); } } }, 'sm')); card.append(d); });
  const a = el('select'); ['Paños', 'Líquidos'].forEach(x => { const o = el('option', x); o.value = x; a.append(o); });
  const n = input('text', 'Nombre del proceso'), u = input('text', 'cajas, frascos, litros…'), row = el('div', null, 'row');
  row.append(field('Área', a), field('Proceso', n), field('Unidad', u));
  add.append(el('h2', 'Agregar proceso'), row, el('p'), btn('Agregar', async () => {
    try { await api('/admin/processes', 'POST', { area: a.value, name: n.value, unit: u.value }); renderShell(); } catch (e) { fail(e); } }, 'pri'));
  c.append(card, add);
}
async function viewUsers(c) {
  const list = await api('/admin/users'), card = el('div', null, 'card'), add = el('div', null, 'card');
  card.append(el('h2', 'Usuarios'));
  list.forEach(u => { const d = el('div', null, 'item'), s = el('div'), b = el('div');
    s.append(el('div', u.name + ' (' + u.username + ')' + (u.role === 'admin' ? ' · admin' : '')), el('small', u.active ? 'Activo' : 'Desactivado'));
    b.append(btn('Nueva clave', async () => { const p = prompt('Nueva contraseña para ' + u.username + ' (mínimo 6 caracteres):'); if (p) { try { await api('/admin/users/' + u.id, 'PATCH', { password: p }); alert('Listo.'); } catch (e) { fail(e); } } }, 'sm'));
    if (u.id !== me.id) {
      b.append(document.createTextNode(' '), btn(u.active ? 'Eliminar usuario' : 'Reactivar usuario', async () => {
        if (u.active && !confirm('¿Eliminar el acceso de ' + u.username + '? Sus registros históricos se conservarán.')) return;
        try {
          await api('/admin/users/' + u.id, u.active ? 'DELETE' : 'PATCH', u.active ? undefined : { active: true });
          renderShell();
        } catch (e) { fail(e); }
      }, 'sm'));
    }
    d.append(s, b); card.append(d); });
  card.append(el('div', 'Eliminar un usuario desactiva su acceso, pero conserva sus registros históricos.', 'note'));
  const nm = input('text', 'Nombre completo'), us = input('text', 'usuario (sin espacios)'), pw = input('text', 'contraseña inicial'), rl = el('select');
  [['worker', 'Trabajador'], ['admin', 'Administrador']].forEach(([v, t]) => { const o = el('option', t); o.value = v; rl.append(o); });
  const row = el('div', null, 'row'); row.append(field('Nombre', nm), field('Usuario', us), field('Contraseña', pw), field('Rol', rl));
  add.append(el('h2', 'Crear usuario'), row, el('p'), btn('Crear usuario', async () => {
    try { await api('/admin/users', 'POST', { name: nm.value, username: us.value, password: pw.value, role: rl.value }); renderShell(); } catch (e) { fail(e); } }, 'pri'),
    el('div', 'Entrega al trabajador su usuario y contraseña; él puede cambiarla con "Cambiar clave".', 'note'));
  c.append(card, add);
}

(async () => { try { me = await api('/me'); await start(); } catch { renderLogin(); } })();
