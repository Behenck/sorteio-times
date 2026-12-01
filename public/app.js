const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const HUES = [42, 200, 140, 300, 95, 255, 0, 170];
const color = i => `oklch(0.78 0.13 ${HUES[i % HUES.length]})`;
const tname = i => 'Time ' + String.fromCharCode(65 + i);
const SPORTS = [['Vôlei', 25, 0], ['Basquete', 21, 10], ['Futebol', 0, 10], ['Beach Tennis', 6, 0], ['Outro', 0, 0]];
const MAXL = 5;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pad = n => String(n).padStart(2, '0');

// localStorage só pra conveniência deste aparelho (config da partida e grupos recentes)
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const S = {
  g: null, level: 3, drawId: undefined,
  cfg: store.get('racha-cfg', { sport: 'Vôlei', teamCount: 2, target: 25, minutes: 0 }),
  matches: [], bye: [], current: 0, pts: {}, extra: {}, secs: 0, running: false, timeUp: false,
};

/* ---------- servidor ---------- */
let seq = 0;
async function api(body, code = S.g?.code) {
  const my = ++seq;
  let r;
  try {
    r = await fetch('/api/group' + (code ? '?code=' + encodeURIComponent(code) : ''),
      body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  } catch { throw new Error('Sem internet? Não consegui falar com o servidor.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Algo deu errado. Tenta de novo.'), { status: r.status });
  return my === seq ? data : null; // resposta atrasada de um clique anterior: ignora
}
async function act(body, after) {
  try { const g = await api(body); if (g) { setGroup(g); after?.(); } }
  catch (e) { toast(e.message); refresh(); }
}
const refresh = () => S.g && api(null).then(g => g && setGroup(g)).catch(() => {});

/* ---------- navegação ---------- */
function setGroup(g) {
  S.g = g;
  const rec = store.get('racha-recent', []).filter(r => r.code !== g.code);
  store.set('racha-recent', [{ code: g.code, name: g.name }, ...rec].slice(0, 6));
  if (new URLSearchParams(location.search).get('g') !== g.code) history.replaceState(null, '', '?g=' + g.code);
  const d = g.draws[0];
  if (d?.id !== S.drawId) { S.drawId = d?.id; S.pick = null; stopTimer(); Object.assign(S, makeMatches(d ? d.teams.length : 0)); }
  $('#home').hidden = true;
  $('#group').hidden = false;
  document.title = g.name + ' · Racha';
  render();
}
function goHome() {
  S.g = null; S.drawId = undefined; stopTimer();
  history.replaceState(null, '', location.pathname);
  document.title = 'Racha · sorteio de times';
  $('#group').hidden = true;
  $('#home').hidden = false;
  renderRecent();
}
async function open(code, btn, sid) {
  code = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) return toast('O código tem 5 letras/números.');
  const txt = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Abrindo…'; }
  try {
    const g = await api(null, code);
    if (!g) return;
    setGroup(g); scrollTo(0, 0);
    if (sid) { history.replaceState(null, '', '?g=' + g.code); showTeams(g.draws.find(d => d.id === sid)); }
  }
  catch (e) {
    toast(e.message);
    if (e.status === 404) store.set('racha-recent', store.get('racha-recent', []).filter(r => r.code !== code));
    renderRecent();
  } finally { if (btn) { btn.disabled = false; btn.textContent = txt; } }
}

/* ---------- render ---------- */
function renderRecent() {
  const rec = store.get('racha-recent', []);
  $('#recentBox').hidden = !rec.length;
  $('#recent').innerHTML = rec.map(r => `<button data-a="open" data-code="${esc(r.code)}"><span>${esc(r.name)}</span><span class="code">${esc(r.code)}</span></button>`).join('');
}

function render() {
  const g = S.g, c = S.cfg;
  $('#gCode').textContent = g.code;
  $('#gName').textContent = g.name;
  const days = Math.max(0, Math.ceil((g.expiresAt - Date.now()) / 864e5));
  const until = new Date(g.expiresAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  $('#gExpire').textContent = `Fica salvo até ${until} (${days} ${days === 1 ? 'dia' : 'dias'}). Cada sorteio renova por mais 30.`;

  $('#levels').innerHTML = Array.from({ length: MAXL }, (_, i) =>
    `<button type="button" data-a="lvl" data-n="${i + 1}" class="${S.level === i + 1 ? 'on' : ''}" aria-label="Nível ${i + 1}">${i + 1}</button>`).join('');

  const n = g.players.length;
  $('#pCount').textContent = n + (n === 1 ? ' jogador' : ' jogadores');
  $('#pEmpty').hidden = n > 0;
  $('#players').innerHTML = g.players.map((p, i) => `
    <div class="prow" data-row>
      <span class="num">${n - i}</span>
      <span class="nm">${esc(p.name)}</span>
      <div class="lvstep">
        <button data-a="plv" data-id="${p.id}" data-d="-1" aria-label="Baixar nível de ${esc(p.name)}" ${p.level <= 1 ? 'disabled' : ''}>−</button>
        <span class="lvn" data-lvn="${p.id}" style="background:color-mix(in oklch, var(--salmon) ${p.level * 20}%, var(--soft))" aria-label="Nível ${p.level}">${p.level}</span>
        <button data-a="plv" data-id="${p.id}" data-d="1" aria-label="Subir nível de ${esc(p.name)}" ${p.level >= MAXL ? 'disabled' : ''}>+</button>
      </div>
      <button class="x" data-a="rm" data-id="${p.id}" aria-label="Tirar ${esc(p.name)}">×</button>
    </div>`).join('');

  $('#sports').innerHTML = SPORTS.map(([s], i) => `<button class="pill ${c.sport === s ? 'on' : ''}" data-a="sport" data-i="${i}">${s}</button>`).join('');
  const sets = [
    ['teamCount', 'Quantos times', 'Mínimo 2', c.teamCount],
    ['target', 'Pontos por jogo', c.target ? 'Quem chegar primeiro leva' : 'Sem limite de pontos', c.target || '∞'],
    ['minutes', 'Tempo (min)', c.minutes ? 'Contagem regressiva' : 'Cronômetro livre', c.minutes || '∞'],
  ];
  const setRow = ([k, label, hint, v]) => `
    <div class="set">
      <div><b>${label}</b><span class="small mute">${hint}</span></div>
      <div class="step">
        <button data-a="step" data-k="${k}" data-d="-1" aria-label="Menos">−</button>
        <span>${v}</span>
        <button data-a="step" data-k="${k}" data-d="1" aria-label="Mais">+</button>
      </div>
    </div>`;
  $('#settings').innerHTML = setRow(sets[0]);
  $('#settings2').innerHTML = sets.slice(1).map(setRow).join('');
  $('#moreSum').textContent = (c.target ? `até ${c.target} pontos` : 'sem limite de pontos') + ' · ' + (c.minutes ? `${c.minutes} min` : 'sem tempo');
  $('#drawBtn').textContent = g.draws.length ? 'Sortear de novo' : 'Sortear times';

  renderResult();
  renderHistory();
}

const curTeams = () => S.g?.draws[0]?.teams || [];
const score = i => Math.max(0, (S.extra[i] || 0) + curTeams()[i].reduce((a, _, j) => a + (S.pts[i + ':' + j] || 0), 0));

function renderResult() {
  const teams = curTeams();
  if (!teams.length) { $('#result').innerHTML = ''; return; }

  $('#result').innerHTML = `
    <section id="teamsAnchor" style="display:flex;flex-direction:column;gap:14px;padding-top:8px">
      <div class="row-between">
        <h2 class="section-title">Times</h2>
        <button class="pill dark" data-a="showTeams">Tela pra compartilhar</button>
      </div>
      <span class="mute small" style="margin-top:-8px">sorteado ${fmt(S.g.draws[0].at)}</span>
      <p class="small mute" style="margin:-6px 0 0">${S.pick
        ? `Agora toca em quem vai trocar com <b style="color:var(--ink)">${esc(teams[S.pick.t][S.pick.p].name)}</b>. Toca nele de novo pra cancelar.`
        : 'Não curtiu? Toca num jogador e depois em um do outro time pra trocar os dois.'}</p>
      <div class="teams">${teams.map((ps, i) => `
        <div class="team" data-team>
          <div class="thead" style="background:${color(i)}"><span>${tname(i)}</span><span class="tag">força ${ps.reduce((a, p) => a + p.level, 0)}</span></div>
          <div class="tbody">${ps.map((p, j) => {
            const on = S.pick?.t === i && S.pick?.p === j, can = S.pick && S.pick.t !== i;
            return `<button class="chip ${on ? 'picked' : can ? 'can' : ''}" data-a="pick" data-t="${i}" data-p="${j}" data-chip="${i}:${j}" aria-pressed="${on}"><span>${esc(p.name)}</span><span class="small" style="font-weight:700;opacity:.7">nv ${p.level}</span></button>`;
          }).join('')}</div>
        </div>`).join('')}
      </div>
    </section>

    ${S.matches.length ? `<section class="panel dark">
      <div class="row-between" style="align-items:center">
        <h2>Confrontos</h2>
        ${teams.length > 2 ? '<button class="pill ghost" data-a="rematch">Sortear confrontos</button>' : ''}
      </div>
      <div class="matches">${S.matches.map(([a, b], i) => `
        <button class="match ${i === S.current ? 'on' : ''}" data-a="match" data-i="${i}" data-match>
          <span style="background:${color(a)}">${tname(a)}</span><em>×</em><span style="background:${color(b)}">${tname(b)}</span>
        </button>`).join('')}
      </div>
      <button class="big" data-a="openBoard">Abrir placar</button>
      ${S.bye.length ? `<span class="small" style="color:#D9C6BA">De fora nessa rodada: <strong>${S.bye.map(tname).join(', ')}</strong></span>` : ''}
    </section>` : ''}`;
  renderBoard();
}

function renderBoard() {
  const teams = curTeams(), m = S.matches[S.current], c = S.cfg;
  if (!m) { $('#boardBody').innerHTML = ''; if ($('#board').open) $('#board').close(); return; }
  let win = null;
  if (c.target > 0) { const a = score(m[0]), b = score(m[1]); if (Math.max(a, b) >= c.target && a !== b) win = a > b ? m[0] : m[1]; }
  $('#boardTitle').textContent = `${tname(m[0])} × ${tname(m[1])}`;
  $('#boardSub').textContent = c.sport + (c.target ? ' · até ' + c.target : '');
  $('#boardBody').innerHTML = `
      <div class="ctrl">
        <span id="timer" class="timer"></span>
        <button id="timerBtn" class="btn" data-a="timer"></button>
        <button class="outline" data-a="reset">Zerar</button>
      </div>
      ${win !== null ? `<div class="winner" data-winner style="background:${color(win)}">
        <span>${tname(win)} ganhou!</span>
        <button class="pill dark" data-a="newgame">Outra partida</button>
      </div>` : ''}
      <div class="games">${m.map(i => `
        <div class="game">
          <div class="ghead" style="background:${color(i)}">
            <span>${tname(i)}</span>
            <div class="score">
              <button data-a="tdec" data-i="${i}" aria-label="Tirar ponto">−</button>
              <b data-score="${i}">${score(i)}</b>
              <button class="plus" data-a="tinc" data-i="${i}" aria-label="Somar ponto">+</button>
            </div>
          </div>
          <div class="gbody">${teams[i].map((p, j) => `
            <div class="gp">
              <span>${esc(p.name)}</span>
              <button data-a="pdec" data-k="${i}:${j}" aria-label="Tirar ponto de ${esc(p.name)}">−</button>
              <b>${S.pts[i + ':' + j] || 0}</b>
              <button class="plus" data-a="pinc" data-k="${i}:${j}" data-i="${i}" aria-label="Ponto pra ${esc(p.name)}">+</button>
            </div>`).join('')}
          </div>
        </div>`).join('')}
      </div>`;
  renderTimer();
  if (win !== null && S.lastWin !== S.current + ':' + win) { S.lastWin = S.current + ':' + win; confetti(); anim('[data-winner]', [{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 450 }); }
  if (win === null) S.lastWin = null;
}

function renderTimer() {
  const t = $('#timer'); if (!t) return;
  const left = S.cfg.minutes > 0 ? Math.max(0, S.cfg.minutes * 60 - S.secs) : S.secs;
  t.textContent = pad(Math.floor(left / 60)) + ':' + pad(left % 60);
  t.classList.toggle('up', S.timeUp);
  $('#timerBtn').textContent = S.running ? 'Pausar' : S.timeUp ? 'De novo' : S.secs ? 'Continuar' : 'Começar';
}

const fmt = at => new Date(at).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function renderHistory() {
  const ds = S.g.draws;
  $('#histCard').hidden = !ds.length;
  const openIds = new Set([...document.querySelectorAll('details.hist[open]')].map(d => d.dataset.id));
  $('#hist').innerHTML = ds.map((d, k) => `
    <details class="hist" data-id="${d.id}" ${openIds.has(String(d.id)) ? 'open' : ''}>
      <summary><span>${fmt(d.at)}${k === 0 ? ' <span class="small mute">· atual</span>' : ''}</span><span class="small mute" style="margin-left:auto">${d.teams.length} times</span></summary>
      <div class="tl">${d.teams.map((ps, i) => `<div><span class="sw" style="background:${color(i)}"></span><span><b>${tname(i)}:</b> ${ps.map(p => esc(p.name)).join(', ')}</span></div>`).join('')}
        <div style="justify-content:space-between;flex-wrap:wrap">
          <button class="link" data-a="showTeams" data-id="${d.id}">Abrir pra compartilhar</button>
          <button class="link ${S.delId === d.id ? 'danger' : ''}" data-a="delDraw" data-id="${d.id}">${S.delId === d.id ? 'Toca de novo pra excluir' : 'Excluir'}</button>
        </div>
      </div>
    </details>`).join('');
}

/* ---------- animação ---------- */
function anim(sel, frames, opt = {}, stagger = 0) {
  if (still) return;
  requestAnimationFrame(() => document.querySelectorAll(sel).forEach((el, i) =>
    el.animate(typeof frames === 'function' ? frames(i) : frames,
      { fill: 'backwards', easing: 'cubic-bezier(.2,.9,.3,1.3)', ...opt, delay: (opt.delay || 0) + i * stagger })));
}
function confetti(n = 70) {
  if (still) return;
  for (let i = 0; i < n; i++) {
    const e = document.createElement('i');
    e.className = 'cf';
    e.style.background = color(i);
    e.style.left = 50 + (Math.random() - .5) * 40 + 'vw';
    ($('dialog[open]') || document.body).append(e);
    const x = (Math.random() - .5) * Math.min(innerWidth, 700), y = -(150 + Math.random() * 350);
    e.animate([
      { transform: 'translate(0,0) rotate(0)', opacity: 1 },
      { transform: `translate(${x}px,${y}px) rotate(${Math.random() * 540}deg)`, opacity: 1, offset: .4 },
      { transform: `translate(${x * 1.3}px,${y + 650}px) rotate(${Math.random() * 1080}deg)`, opacity: 0 },
    ], { duration: 1500 + Math.random() * 900, easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => e.remove();
  }
}
let toastT;
function toast(msg) {
  const t = $('#toast');
  ($('dialog[open]') || document.body).append(t);
  t.textContent = msg; t.hidden = false;
  if (!still) t.animate([{ opacity: 0, transform: 'translate(-50%,20px)' }, { opacity: 1, transform: 'translate(-50%,0)' }], { duration: 250, easing: 'ease-out' });
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3200);
}
const bump = i => anim(`[data-score="${i}"]`, [{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 320 });
const animMatches = (delay = 0) => anim('[data-match]', [{ opacity: 0, transform: 'rotateX(90deg) scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 550, delay }, 140);

/* ---------- partida ---------- */
function makeMatches(k) {
  const o = k > 2 ? shuffle([...Array(k).keys()]) : k === 2 ? [0, 1] : [];
  const matches = [];
  for (let i = 0; i + 1 < o.length; i += 2) matches.push([o[i], o[i + 1]]);
  return { matches, bye: o.length % 2 ? [o[o.length - 1]] : [], current: 0, pts: {}, extra: {}, secs: 0, timeUp: false };
}
let iv;
function stopTimer() { clearInterval(iv); S.running = false; }
function toggleTimer() {
  if (S.running) { stopTimer(); return renderTimer(); }
  if (S.timeUp) S.secs = 0;
  S.running = true; S.timeUp = false;
  iv = setInterval(() => {
    S.secs++;
    if (S.cfg.minutes > 0 && S.secs >= S.cfg.minutes * 60) {
      stopTimer(); S.timeUp = true; beep();
      anim('#timer', [{ transform: 'scale(1)' }, { transform: 'scale(1.15) rotate(-3deg)' }, { transform: 'scale(1.15) rotate(3deg)' }, { transform: 'scale(1)' }], { duration: 500, iterations: 3, easing: 'ease-in-out' });
    }
    renderTimer();
  }, 1000);
  renderTimer();
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, .25, .5].forEach(t => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.value = .15; o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .15); });
  } catch {}
  navigator.vibrate?.([200, 100, 200]);
}

async function draw(btn) {
  const ps = S.g.players;
  if (ps.length < 2) return toast('Precisa de pelo menos 2 jogadores.');
  const k = Math.max(2, Math.min(S.cfg.teamCount, ps.length)), cap = Math.ceil(ps.length / k);
  const teams = Array.from({ length: k }, () => ({ ids: [], sum: 0 }));
  // mais fortes primeiro, cada um vai pro time mais fraco que ainda tem vaga
  shuffle(ps).sort((a, b) => b.level - a.level).forEach(p => {
    const t = shuffle(teams.filter(t => t.ids.length < cap)).sort((a, b) => a.sum - b.sum || a.ids.length - b.ids.length)[0];
    t.ids.push(p.id); t.sum += p.level;
  });
  btn.disabled = true; btn.classList.add('rolling'); btn.innerHTML = '<span class="spin">⚽</span> Sorteando…';
  try {
    const [g] = await Promise.all([api({ action: 'draw', teams: shuffle(teams).map(t => t.ids) }), wait(still ? 0 : 750)]);
    if (!g) return;
    setGroup(g);
    anim('[data-team]', [{ opacity: 0, transform: 'translateY(50px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 600 }, 120);
    anim('[data-chip]', i => [{ opacity: 0, transform: `translate(${(i % 2 ? 1 : -1) * 60}px,-30px) rotate(${(i % 2 ? 1 : -1) * 12}deg) scale(.5)` }, { opacity: 1, transform: 'none' }], { duration: 500, delay: 250 }, 55);
    animMatches(700);
    const el = $('#teamsAnchor');
    if (el) scrollTo({ top: el.getBoundingClientRect().top + scrollY - 12, behavior: 'auto' });
    showTeams();
    setTimeout(() => confetti(50), 450); // espera a animação de abertura da tela
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.classList.remove('rolling'); btn.textContent = S.g?.draws.length ? 'Sortear de novo' : 'Sortear times'; }
}

async function send(text, fail) {
  if (navigator.share) {
    try { return await navigator.share({ text }); }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); toast('Copiado. Só colar no grupo.'); }
  catch { toast(fail); }
}
const groupUrl = () => location.origin + '/?g=' + S.g.code;
const share = () => send(`Entra no grupo "${S.g.name}" pra ver os times. Código: ${S.g.code}\n${groupUrl()}`, 'Código do grupo: ' + S.g.code);

// tela limpa dos times (só nomes), boa pra print ou pra mandar no zap
let shown;
function showTeams(d = S.g.draws[0]) {
  if (!d) return;
  shown = d;
  $('#showName').textContent = S.g.name;
  $('#showDate').textContent = fmt(d.at);
  $('#showTeams').innerHTML = d.teams.map((ps, i) => `
    <div class="st" data-st><h3 style="background:${color(i)}">${tname(i)}</h3><ol>${ps.map(p => `<li>${esc(p.name)}</li>`).join('')}</ol></div>`).join('');
  $('#waLink').href = 'https://wa.me/?text=' + encodeURIComponent(teamsText());
  const dlg = $('#show');
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  anim('[data-st]', [{ opacity: 0, transform: 'translateY(40px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 550, delay: 150 }, 110);
  anim('#showTeams li', i => [{ opacity: 0, transform: `translateX(${i % 2 ? 24 : -24}px)` }, { opacity: 1, transform: 'none' }], { duration: 400, delay: 350 }, 30);
}
const drawUrl = () => groupUrl() + '&s=' + shown.id;
const teamsText = () => `*${S.g.name}* · ${fmt(shown.at)}\n\n` +
  shown.teams.map((ps, i) => `*${tname(i)}*\n${ps.map(p => p.name).join('\n')}`).join('\n\n') +
  `\n\nVer no app: ${drawUrl()}`;
async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); }
  catch { toast('Não consegui copiar. Tenta pelo WhatsApp ou pela foto.'); }
}

function pdf() {
  const t = document.title;
  document.title = `Times ${S.g.name} ${new Date(shown.at).toLocaleDateString('pt-BR').replaceAll('/', '-')}`; // vira o nome do arquivo
  addEventListener('afterprint', () => (document.title = t), { once: true });
  print(); // o navegador oferece "Salvar como PDF"
}

// Foto: desenha os times num canvas 1080px de largura
async function teamsImage(d) {
  await Promise.all(['800 40px "Bricolage Grotesque"', '500 30px "DM Sans"', '700 30px "DM Sans"'].map(f => document.fonts.load(f).catch(() => {})));
  const INK = '#2B1B14', W = 1080, P = 64, G = 28, k = d.teams.length, cols = k <= 2 ? k : k <= 4 ? 2 : 3;
  const cw = (W - P * 2 - G * (cols - 1)) / cols, ROW = 58, HEAD = 96;
  const rows = [];
  for (let i = 0; i < k; i += cols) rows.push(d.teams.slice(i, i + cols));
  const rh = r => HEAD + 20 + Math.max(...r.map(t => t.length)) * ROW + 12;
  const TOP = 290, H = TOP + rows.reduce((a, r) => a + rh(r) + G, 0) + 70;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const fit = (s, max) => { while (s.length > 1 && x.measureText(s).width > max) s = s.slice(0, -2) + '…'; return s; };

  x.fillStyle = 'oklch(0.75 0.15 42)'; x.fillRect(0, 0, W, H);
  x.globalAlpha = .7; x.fillStyle = 'oklch(0.82 0.12 55)'; x.beginPath(); x.arc(W - 30, 30, 240, 0, 7); x.fill();
  x.globalAlpha = .5; x.fillStyle = 'oklch(0.68 0.16 32)'; x.beginPath(); x.arc(W - 260, H + 40, 200, 0, 7); x.fill();
  x.globalAlpha = 1; x.fillStyle = INK;
  x.font = '700 28px "DM Sans"'; x.fillText(fmt(d.at).toUpperCase(), P, P + 28);
  let size = 96;
  do { x.font = `800 ${size}px "Bricolage Grotesque"`; size -= 4; } while (size > 40 && x.measureText(S.g.name).width > W - P * 2);
  x.fillText(fit(S.g.name, W - P * 2), P, P + 150);

  let y = TOP;
  rows.forEach((r, ri) => {
    const h = rh(r);
    r.forEach((ps, j) => {
      const i = ri * cols + j, X = P + j * (cw + G);
      x.save(); x.beginPath(); x.roundRect(X, y, cw, h, 28); x.clip();
      x.fillStyle = '#fff'; x.fillRect(X, y, cw, h);
      x.fillStyle = color(i); x.fillRect(X, y, cw, HEAD);
      x.restore();
      x.fillStyle = INK; x.font = '800 46px "Bricolage Grotesque"'; x.fillText(tname(i), X + 28, y + 64);
      x.font = '500 36px "DM Sans"';
      ps.forEach((p, n) => x.fillText(fit(p.name, cw - 56), X + 28, y + HEAD + 20 + n * ROW + 40));
    });
    y += h + G;
  });
  x.font = '700 26px "DM Sans"'; x.globalAlpha = .75; x.fillText('Racha · sorteio de times', P, H - 40);
  return new Promise(r => c.toBlob(r, 'image/png'));
}
async function photo(btn) {
  btn.disabled = true;
  try {
    const blob = await teamsImage(shown), name = 'times.png', file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }); }
      catch (e) { if (e.name === 'AbortError') return; } // iOS às vezes recusa depois do await: cai no download
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Foto salva.');
  } catch { toast('Não consegui gerar a foto. Tira um print da tela.'); }
  finally { btn.disabled = false; }
}

/* ---------- eventos ---------- */
const lvlT = {};
const H = {
  open: d => open(d.code),
  share, leave: goHome, pdf,
  photo: (_, b) => photo(b),
  copyText: () => copy(teamsText(), 'Texto copiado. Só colar no grupo.'),
  copyLink: () => copy(drawUrl(), 'Link copiado. Quem abrir vê essa tela.'),
  showTeams: d => showTeams(d.id ? S.g.draws.find(x => x.id === +d.id) : undefined),
  closeShow: () => $('#show').close(),
  openBoard: async () => {
    $('#board').showModal(); renderBoard();
    try { wake = await navigator.wakeLock?.request('screen'); } catch {} // tela não apaga no meio do jogo
  },
  closeBoard: () => $('#board').close(),
  delDraw: async d => {
    const id = +d.id;
    clearTimeout(S.delT);
    if (S.delId !== id) { // 1º toque só arma; desarma sozinho em 3s
      S.delId = id; renderHistory();
      S.delT = setTimeout(() => { S.delId = null; S.g && renderHistory(); }, 3000);
      return;
    }
    S.delId = null;
    const el = document.querySelector(`details.hist[data-id="${id}"]`);
    if (el && !still) await el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(40px) scale(.95)' }], { duration: 250, fill: 'forwards' }).finished;
    act({ action: 'deleteDraw', id }, () => toast('Sorteio excluído.'));
  },
  lvl: d => { S.level = +d.n; render(); },
  plv: d => {
    const p = S.g.players.find(p => p.id === +d.id); if (!p) return;
    p.level = Math.max(1, Math.min(MAXL, p.level + +d.d)); render();
    anim(`[data-lvn="${p.id}"]`, [{ transform: 'scale(1)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 250 });
    // espera parar de tocar e manda só o valor final (evita requisições chegando fora de ordem)
    clearTimeout(lvlT[p.id]);
    lvlT[p.id] = setTimeout(() => act({ action: 'level', id: p.id, level: p.level }), 400);
  },
  rm: d => {
    S.g.players = S.g.players.filter(p => p.id !== +d.id); render();
    act({ action: 'remove', id: +d.id });
  },
  sport: d => { const [sport, target, minutes] = SPORTS[d.i]; Object.assign(S.cfg, { sport, target, minutes }); saveCfg(); },
  step: d => {
    const [min, max] = { teamCount: [2, 8], target: [0, 99], minutes: [0, 90] }[d.k];
    S.cfg[d.k] = Math.max(min, Math.min(max, S.cfg[d.k] + +d.d)); saveCfg();
  },
  draw: (_, b) => draw(b),
  pick: d => {
    const t = +d.t, p = +d.p, P = S.pick;
    if (!P || P.t === t) { S.pick = P?.t === t && P.p === p ? null : { t, p }; return renderResult(); }
    const teams = curTeams(), a = teams[P.t][P.p], b = teams[t][p];
    teams[P.t][P.p] = b; teams[t][p] = a; S.pick = null;
    renderResult();
    anim(`[data-chip="${P.t}:${P.p}"],[data-chip="${t}:${p}"]`, [{ transform: 'scale(.6) rotate(-6deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 450 });
    act({ action: 'swap', draw: S.drawId, a: a.id, b: b.id });
  },
  rematch: () => { stopTimer(); Object.assign(S, makeMatches(curTeams().length)); renderResult(); animMatches(); },
  match: d => { if (+d.i === S.current) return; stopTimer(); Object.assign(S, { current: +d.i, pts: {}, extra: {}, secs: 0, timeUp: false }); renderResult(); },
  tinc: d => { S.extra[d.i] = (S.extra[d.i] || 0) + 1; renderBoard(); bump(d.i); },
  tdec: d => { if (score(+d.i) > 0) { S.extra[d.i] = (S.extra[d.i] || 0) - 1; renderBoard(); } },
  pinc: d => { S.pts[d.k] = (S.pts[d.k] || 0) + 1; renderBoard(); bump(d.i); },
  pdec: d => { if (S.pts[d.k] > 0) { S.pts[d.k]--; renderBoard(); } },
  timer: toggleTimer,
  reset: () => { stopTimer(); S.secs = 0; S.timeUp = false; renderTimer(); },
  newgame: () => { stopTimer(); Object.assign(S, { pts: {}, extra: {}, secs: 0, timeUp: false }); renderBoard(); },
};
const saveCfg = () => { store.set('racha-cfg', S.cfg); render(); };

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (b && !b.disabled) H[b.dataset.a]?.(b.dataset, b);
});

$('#createForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button'), name = $('#createName').value.trim();
  if (!name) return;
  btn.disabled = true; btn.textContent = 'Criando…';
  try {
    const g = await api({ name }, '');
    if (g) { $('#createName').value = ''; setGroup(g); scrollTo(0, 0); confetti(40); toast(`Grupo criado. O código é ${g.code}`); }
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = 'Criar grupo'; }
});

$('#joinForm').addEventListener('submit', e => { e.preventDefault(); open($('#joinCode').value, e.target.querySelector('button')); });
$('#joinCode').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

$('#addForm').addEventListener('submit', e => {
  e.preventDefault();
  const names = $('#nameIn').value.split(/[,;\n]/).map(n => n.trim()).filter(Boolean);
  if (!names.length) return $('#nameIn').focus();
  $('#nameIn').value = '';
  act({ action: 'add', names, level: S.level }, () =>
    anim(`[data-row]:nth-child(-n+${names.length})`, [{ opacity: 0, transform: 'translateX(-20px)' }, { opacity: 1, transform: 'none' }], { duration: 350 }, 40));
});

let wake;
$('#board').addEventListener('close', () => { wake?.release(); wake = null; });
$('#show').addEventListener('click', e => { if (e.target.id === 'show') e.target.close(); }); // toque fora fecha

// quem tá com o grupo aberto vê o que os outros mudaram ao voltar pra aba
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

const qs = new URLSearchParams(location.search), code = qs.get('g');
renderRecent();
if (code) open(code, null, +qs.get('s'));
