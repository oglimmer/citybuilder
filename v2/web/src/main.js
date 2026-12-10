import '@fontsource-variable/fredoka';
import './style.css';
import { createScene, PLAYER_COLOR, MODES } from './scene.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const colorOf = p => '#' + PLAYER_COLOR[p.no % PLAYER_COLOR.length].toString(16).padStart(6, '0');
const money = n => `$${Math.round(n).toLocaleString()}`;
const HOUSE = ['', 'Villa', 'Large house', 'Two-family house', 'Row house', 'Apartment building', 'Bungalow',
  'Small apartment tower', 'Large apartment tower', 'Charity building', 'Ghetto tower'];
const TYPE = { '-1': 'Unknown (built this turn)', 0: 'House', 1: 'Restaurant', 2: 'Groceries', 3: 'Clothing',
  4: 'Jewelry', 5: 'Electronics', 6: 'Public service', 7: 'Criminal' };

let session = JSON.parse(sessionStorage.getItem('cb') || 'null'); // { player, gameId }
let view = null;
let events = null;
let selected = null; // hand card id
let targeting = false;
let mode = 0; // board view mode, see MODES

const scene = createScene($('scene'), { onClick: clickField, onHover: hoverField });

// ---- server ----

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.status === 204 ? null : r.json();
}

const act = (type, extra = {}) => post('/api/action', { player: session.player, type, ...extra }).catch(e => toast(e.message));

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3000);
}

function connect() {
  events?.close();
  const url = `/api/events?player=${encodeURIComponent(session.player)}`;
  events = new EventSource(url);
  events.onmessage = e => { view = JSON.parse(e.data); render(); };
  events.onerror = () => {
    if (events.readyState !== EventSource.CLOSED) return; // the browser retries by itself
    // Closed: ask the server once. Leave only if it forgot us (404), else try again.
    fetch(url).then(r => {
      r.body?.cancel();
      if (r.status === 404) leave(); else connect();
    }, () => setTimeout(connect, 3000));
  };
}

function leave() {
  events?.close();
  sessionStorage.removeItem('cb');
  session = view = null;
  selected = null;
  targeting = false;
  render();
  loadGames();
}

async function enter(promise) {
  const name = $('name').value.trim();
  if (!name) return toast('Enter your name first');
  localStorage.setItem('cbName', name);
  try {
    session = await promise(name);
    sessionStorage.setItem('cb', JSON.stringify(session));
    connect();
  } catch (e) { toast(e.message); }
}

async function loadGames() {
  const list = await fetch('/api/games').then(r => r.json()).catch(() => []);
  $('games').innerHTML = list.length ? '' : '<li class="muted">No open games. Create one.</li>';
  for (const g of list) {
    const li = document.createElement('li');
    li.innerHTML = `<span>${g.players.map(esc).join(', ')}</span> <button class="small">Join</button>`;
    li.querySelector('button').onclick = () => enter(name => post(`/api/games/${g.id}/join`, { name }));
    $('games').append(li);
  }
}

// ---- render ----

function show(id) {
  for (const s of ['lobby', 'waiting', 'hud']) $(s).hidden = s !== id;
}

function render() {
  if (!view) { show('lobby'); scene.setFields([]); scene.setTargets([]); return; }
  if (view.state === 'waiting') {
    show('waiting');
    $('waitPlayers').innerHTML = view.players.map((p, i) => `<li><i style="background:${colorOf(p)}"></i>${esc(p.name)}
      <small>${[i === view.you && 'you', p.no === 0 && 'host', !p.online && 'offline'].filter(Boolean).join(', ')}</small></li>`).join('');
    $('hostControls').hidden = view.you !== 0;
    $('waitHint').hidden = view.you === 0;
    return;
  }
  show('hud');
  scene.setFields(view.fields);
  if (!view.hand.some(c => c.id === selected)) { selected = null; targeting = false; }
  const card = view.hand.find(c => c.id === selected);
  scene.setTargets(targeting && card ? card.targets : [], card?.range ?? 0);
  renderModes();
  renderTop();
  renderPlayers();
  renderLog();
  renderPanel();
  renderHand();
}

const me = () => view.players[view.you];
const waitingFor = () => view.players.filter(p => p.waiting && p.online).map(p => esc(p.name)).join(', ');

function renderTop() {
  const label = { city: 'Build your city', bidding: 'Auction: place your bid', pick: 'Auction: pick a card',
    pickInitial: 'Pick your first card', over: 'Game over' }[view.state];
  $('topbar').innerHTML = `<b>${esc(view.date)}</b> <span>${view.turnsLeft} turns left</span>
    <span>${label}</span> <b>${money(me().money)}</b>`;
}

function renderPlayers() {
  $('players').innerHTML = '<h3>Players</h3>' + view.players.map(p => {
    return `<div class="${p.online ? '' : 'muted'}"><i style="background:${colorOf(p)}"></i>${esc(p.name)}
      <span>${money(p.money)}</span>${p.waiting && p.online ? ' ⏳' : ''}</div>`;
  }).join('');
}

function renderLog() {
  let h = '';
  if (view.lastBids?.length) {
    h += '<h3>Last auction</h3>' + view.lastBids.map(b => `<div>${esc(b.name)}: bid ${money(b.bid)}, paid ${money(b.cost)}</div>`).join('');
  }
  const income = [...(view.income || [])].sort((a, b) => b.amount - a.amount);
  if (income.length) {
    h += '<h3>Income last round</h3>' + income.map(i =>
      `<div>${esc(i.name)}: ${money(i.amount)} from ${esc(i.title)} (${i.x},${i.y})</div>`).join('');
  }
  $('log').innerHTML = h;
  $('log').hidden = !h;
}

function cardHtml(c) {
  const profits = (c.profits || []).map(p => `<li>${p.lo === p.hi ? p.lo : `${p.lo}-${p.hi}`}: ${money(p.pro)}/person</li>`).join('');
  const sub = c.kind === 'shop' ? `${TYPE[c.fieldType]} · range ${c.range}` : c.kind;
  return `<div class="card" data-id="${c.id}"><b>${esc(c.title)}</b><small>${esc(sub)}</small>
    <p>${esc(c.text)}</p>${profits ? `<ul>${profits}</ul>` : ''}
    ${c.localLevelMod ? `<small>Local level ${c.localLevelMod > 0 ? '+' : ''}${c.localLevelMod}</small>` : ''}</div>`;
}

function renderPanel() {
  const p = $('panel');
  const s = view.state;
  p.hidden = false;
  if (s === 'over') {
    const ranked = [...view.players].sort((a, b) => b.money - a.money);
    p.innerHTML = `<h2>${esc(ranked[0].name)} wins!</h2>` +
      ranked.map(x => `<div>${esc(x.name)}: ${money(x.money)}</div>`).join('') + '<button id="leave">Back to lobby</button>';
    $('leave').onclick = leave;
    return;
  }
  if (!view.yourTurn) {
    p.innerHTML = `<p>Waiting for ${waitingFor() || 'others'}…</p>`;
    if (s === 'city') p.hidden = true;
    return;
  }
  if (s === 'city') {
    p.innerHTML = `<p>${view.canBuild ? 'You may build one shop this turn.' : 'You built this turn.'}</p><button id="end">End round</button>`;
    $('end').onclick = () => act('endRound');
    return;
  }
  const cards = `<div class="cards">${view.choices.map(cardHtml).join('')}</div>`;
  if (s === 'bidding') {
    p.innerHTML = `<h2>Auction</h2>${cards}<label>Your bid <input id="bid" type="number" min="0" value="0"></label><button id="sendBid">Bid</button>
      <p class="muted">Highest bid picks first and pays the full bid. Lower bids pay less. The lowest bid pays nothing.</p>`;
    $('sendBid').onclick = () => act('bid', { amount: Math.max(0, parseInt($('bid').value, 10) || 0) });
    return;
  }
  p.innerHTML = `<h2>${s === 'pick' ? 'Pick a card' : 'Pick your first card'}</h2>${cards}` +
    (s === 'pick' ? '<button id="pass">Pass</button>' : '');
  p.querySelectorAll('.card').forEach(el => {
    el.onclick = () => act(s === 'pick' ? 'pick' : 'pickInitial', { cardId: +el.dataset.id });
  });
  if (s === 'pick') $('pass').onclick = () => act('pick', { cardId: null });
}

function renderHand() {
  const h = $('hand');
  h.innerHTML = view.hand.map(cardHtml).join('') || '<p class="muted">No cards in your hand.</p>';
  h.querySelectorAll('.card').forEach(el => {
    const c = view.hand.find(x => x.id === +el.dataset.id);
    el.classList.toggle('selected', c.id === selected);
    const canPlay = view.state === 'city' && view.yourTurn && (c.kind === 'grow' || (view.canBuild && c.targets.length));
    el.insertAdjacentHTML('beforeend', `<div class="actions">
      ${canPlay ? '<button class="small" data-a="play">Play</button>' : ''}
      <button class="small" data-a="discard">Discard</button></div>`);
    // one click: the button selects its card and acts
    el.querySelector('[data-a=discard]').onclick = e => { e.stopPropagation(); selected = c.id; discardSelected(); };
    el.querySelector('[data-a=play]')?.addEventListener('click', e => { e.stopPropagation(); selected = c.id; playSelected(); });
    el.onclick = () => toggleCard(c.id);
  });
  // phone: the view menu sits in the bottom corner, unless the cards would run under it; then it moves above them
  $('hud').classList.remove('fullhand');
  const last = h.lastElementChild?.getBoundingClientRect();
  $('hud').classList.toggle('fullhand', !!last && last.right > $('modes').getBoundingClientRect().left - 8);
}

// ---- background music: starts on the first tap or key (browsers block sound before that), mute is remembered ----

const music = Object.assign(new Audio('/music.m4a'), { loop: true, volume: 0.4 });
let musicOn = localStorage.getItem('cbMusic') !== 'off';
const playMusic = () => { if (musicOn) music.play().catch(() => {}); };
addEventListener('pointerdown', playMusic, { once: true });
addEventListener('keydown', playMusic, { once: true });

function toggleMusic() {
  musicOn = !musicOn;
  localStorage.setItem('cbMusic', musicOn ? 'on' : 'off');
  if (musicOn) playMusic(); else music.pause();
  renderModes();
}

let modesOpen = false; // phone: the view buttons fold into one menu button
let bare = false; // all HUD hidden except the button that brings it back

function toggleBare() {
  bare = !bare;
  $('hud').classList.toggle('bare', bare);
  renderModes();
}

function renderModes() {
  const el = $('modes');
  el.classList.toggle('open', modesOpen);
  el.innerHTML = `<button class="small music" aria-pressed="${!musicOn}" aria-label="Mute music">${musicOn ? '♪' : '♪ off'}</button>` +
    `<button class="small menu" aria-expanded="${modesOpen}">☰ ${MODES[mode]}</button>` +
    MODES.map((m, i) => `<button class="small${i === mode ? ' on' : ''}" data-m="${i}">${m}</button>`).join('') +
    `<button class="small hide" aria-pressed="${bare}">${bare ? 'Show UI' : 'Hide UI'}</button>`;
  el.querySelector('.hide').onclick = toggleBare;
  el.querySelector('.menu').onclick = () => { modesOpen = !modesOpen; renderModes(); };
  el.querySelector('.music').onclick = toggleMusic;
  el.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => setMode(+b.dataset.m); });
}

function setMode(m) {
  mode = m;
  modesOpen = false;
  scene.setMode(m);
  renderModes();
}

// ---- card actions (buttons and keys) ----

const selectedCard = () => view?.hand.find(c => c.id === selected);

function toggleCard(id) {
  selected = selected === id ? null : id;
  targeting = false;
  render();
}

function playSelected() {
  const c = selectedCard();
  if (!c || view.state !== 'city' || !view.yourTurn) return;
  if (c.kind === 'grow') return act('play', { cardId: c.id });
  if (!view.canBuild) return toast('You already built this turn');
  if (!c.targets.length) return toast('No lot fits this card');
  targeting = true;
  toast('Tap a highlighted lot. Tap the card again to cancel.');
  render();
}

function discardSelected() {
  if (selectedCard()) act('discard', { cardId: selected });
}

function placeFirst() {
  const c = selectedCard();
  if (!targeting || !c?.targets.length) return;
  targeting = false;
  act('play', { cardId: c.id, x: c.targets[0][0], y: c.targets[0][1] });
}

function cancel() {
  if (targeting) targeting = false;
  else selected = null;
  render();
}

// Enter / E: the main button of the current step.
function confirmStep() {
  if (!view?.yourTurn) return;
  if (view.state === 'city') act('endRound');
  else if (view.state === 'bidding') $('sendBid').click();
}

// ---- board input ----

function clickField(f) {
  const c = view?.hand.find(x => x.id === selected);
  if (!targeting || !c) return;
  if (!c.targets.some(([x, y]) => x === f.x && y === f.y)) return toast('You cannot play this card there');
  targeting = false;
  act('play', { cardId: c.id, x: f.x, y: f.y });
}

function hoverField(f, e) {
  const el = $('fieldInfo');
  if (!f || !view) { el.hidden = true; return; }
  const lines = [`<b>${TYPE[f.type]}</b> (${f.x},${f.y})`];
  if (f.type === 0) lines.push(`${HOUSE[f.houseType]}, ${f.pop} people`, `Local level ${f.localLevel}`);
  if (f.card) lines.push(esc(f.card.title), `Owner: ${esc(f.ownerName)}`);
  el.innerHTML = lines.join('<br>');
  el.hidden = false;
  // keep it on screen: phones are narrow
  el.style.left = `${Math.max(8, Math.min(e.clientX + 14, innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(8, Math.min(e.clientY + 14, innerHeight - el.offsetHeight - 8))}px`;
}

document.addEventListener('keydown', e => {
  if (!view || view.state === 'waiting' || e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = e.target.tagName === 'INPUT';
  if (typing && e.key !== 'Enter' && e.key !== 'Escape') return;
  const k = e.key.toLowerCase();
  if (k >= '1' && k <= '9') {
    const i = +k - 1;
    if (view.yourTurn && (view.state === 'pick' || view.state === 'pickInitial')) {
      const c = view.choices[i];
      if (c) act(view.state === 'pick' ? 'pick' : 'pickInitial', { cardId: c.id });
    } else if (view.hand[i]) toggleCard(view.hand[i].id);
  } else if (k === 'enter' || k === 'e') confirmStep();
  else if (k === 'p') playSelected();
  else if (k === 'x') discardSelected();
  else if (k === 'f') placeFirst();
  else if (k === 'c' || k === 'escape') cancel();
  else if (k === 'm') setMode((mode + 1) % MODES.length);
  else if (k === 'h') toggleBare();
  else return;
  e.preventDefault();
});

// ---- lobby wiring ----

$('name').value = localStorage.getItem('cbName') || '';
$('create').onclick = () => enter(name => post('/api/games', { name }));
$('refresh').onclick = loadGames;
$('start').onclick = () => act('start', { turns: parseInt($('turns').value, 10) || 12 });

if (session) connect(); else { render(); loadGames(); }
