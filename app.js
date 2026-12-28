let state = JSON.parse(localStorage.getItem('solaris_state')) || {
  user: null,
  lastMintTime: 0,
  coins: [],
  market: [
    { id: 1, title: "Консультация по Web3-архитектуре", desc: "Разбор токеномики, 45 мин. @founder", price: 1.00 },
    { id: 2, title: "Книга «Денежная теория»", desc: "Передам при встрече. @reader_by", price: 0.35 }
  ],
  p2p: [
    { id: 1, type: "BUY", amount: 1.00, rate: "20 BYN / 6 USDT за 1 целую генезис-монету", contact: "@early_collector" }
  ]
};

function saveState() {
  localStorage.setItem('solaris_state', JSON.stringify(state));
  renderAll();
}

async function sha256(msg) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(msg));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

let userLat = 53.6884, userLon = 23.8258, targetSunAzimuth = 128, currentHeading = 0, sensorsActive = false;

function calculateSunData(lat, lon) {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const day = Math.floor((now - start) / 86400000);
  const decl = 23.44 * Math.sin((360 / 365) * (day - 81) * Math.PI / 180);
  const latR = lat * Math.PI / 180;
  const declR = decl * Math.PI / 180;
  let cosAz = Math.max(-1, Math.min(1, Math.sin(declR) / Math.cos(latR)));
  targetSunAzimuth = Math.round(Math.acos(cosAz) * 180 / Math.PI);
  const ha = Math.acos(-Math.tan(latR) * Math.tan(declR)) * 180 / Math.PI;
  const srUTC = 12 - (ha / 15) - (lon / 15);
  const tz = -now.getTimezoneOffset() / 60;
  const locSR = (srUTC + tz + 24) % 24;
  const h = Math.floor(locSR);
  const m = Math.floor((locSR - h) * 60);
  document.getElementById('sunAzimuth').innerText = targetSunAzimuth + '°';
  document.getElementById('sunriseWindow').innerText = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ' (±4м)';
}

async function initSensors() {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const p = await DeviceOrientationEvent.requestPermission();
      if (p !== 'granted') {
        showBanner('Доступ к гироскопу отклонен. Разрешите в настройках Safari.', 'error');
        return;
      }
    } catch (e) {
      showBanner('Ошибка датчиков iOS: ' + e.message, 'error');
      return;
    }
  }
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      pos => { userLat = pos.coords.latitude; userLon = pos.coords.longitude; calculateSunData(userLat, userLon); },
      () => calculateSunData(userLat, userLon)
    );
  } else {
    calculateSunData(userLat, userLon);
  }
  window.addEventListener('deviceorientation', e => {
    currentHeading = Math.round(e.webkitCompassHeading || (360 - e.alpha) || 0);
    document.getElementById('phoneHeading').innerText = currentHeading + '°';
    drawRadar();
  });
  sensorsActive = true;
  document.getElementById('btnSensors').style.display = 'none';
  document.getElementById('btnStartMint').style.display = 'block';
  document.getElementById('btnSimMint').style.display = 'block';
  showBanner('Датчики активны! Совместите верхний указатель iPhone с золотым маркером солнца.', 'success');
  drawRadar();
}

let isMinting = false, isTestMode = false, mintProgress = 0, mintMatrix = new Array(100).fill(null), mintInterval = null;

function isAligned() {
  if (!sensorsActive) return false;
  let diff = Math.abs(currentHeading - targetSunAzimuth);
  if (diff > 180) diff = 360 - diff;
  return diff <= 20;
}

async function startAtomicMint(testMode) {
  if (!state.user) { openAuthModal(); return; }
  if (!testMode) {
    const hrs = (Date.now() - state.lastMintTime) / 3600000;
    if (hrs < 23.5) {
      showBanner('Кулдаун активен. Осталось ' + (23.5 - hrs).toFixed(1) + ' ч.', 'error');
      return;
    }
  }
  isMinting = true;
  isTestMode = testMode;
  mintProgress = 0;
  mintMatrix = new Array(100).fill(null);
  const seedHash = await sha256(state.user.id + '-' + Date.now() + '-' + userLat + '-' + userLon);
  const targetBits = [];
  for (let i = 0; i < 100; i++) targetBits.push(parseInt(seedHash[i % seedHash.length], 16) % 2);
  document.getElementById('btnStartMint').disabled = true;
  document.getElementById('btnSimMint').disabled = true;
  document.addEventListener('visibilitychange', handleVis);
  const stepMs = testMode ? 100 : 1800;

  mintInterval = setInterval(async () => {
    if (!testMode && !isAligned()) {
      abortMint('Сбой наведения! Телефон отведен от вектора рассвета.');
      return;
    }
    mintMatrix[mintProgress] = targetBits[mintProgress];
    mintProgress++;
    document.getElementById('pixelCounter').innerText = mintProgress + ' / 100 px';
    drawRadar();
    if (mintProgress >= 100) {
      clearInterval(mintInterval);
      document.removeEventListener('visibilitychange', handleVis);
      await finalizeCoin(targetBits, seedHash);
    }
  }, stepMs);
}

function handleVis() {
  if (document.hidden && isMinting) abortMint('Браузер свернут. Попытка аннулирована.');
}

function abortMint(reason) {
  clearInterval(mintInterval);
  document.removeEventListener('visibilitychange', handleVis);
  isMinting = false;
  mintProgress = 0;
  mintMatrix = new Array(100).fill(null);
  document.getElementById('pixelCounter').innerText = '0 / 100 px';
  document.getElementById('btnStartMint').disabled = false;
  document.getElementById('btnSimMint').disabled = false;
  showBanner(reason, 'error');
  drawRadar();
}

async function finalizeCoin(bits, hash) {
  isMinting = false;
  document.getElementById('btnStartMint').disabled = false;
  document.getElementById('btnSimMint').disabled = false;
  if (isTestMode) {
    showBanner('Тест пройден! Матрица 100/100 сформирована (без записи в реестр).', 'success');
    return;
  }
  const num = String(state.coins.length + 1).padStart(5, '0');
  const coin = {
    serial: '#' + num,
    creator: state.user.name,
    timestamp: new Date().toISOString(),
    coords: userLat.toFixed(4) + ', ' + userLon.toFixed(4),
    hash: hash,
    bits: bits,
    activePixels: 100
  };
  state.coins.unshift(coin);
  state.lastMintTime = Date.now();
  saveState();
  showBanner('Монета ' + coin.serial + ' отчеканена и записана в кошелёк!', 'success');
}

function drawRadar() {
  const c = document.getElementById('coinCanvas');
  if (!c) return;
  const ctx = c.getContext('2d'), cx = 280, cy = 280;
  ctx.clearRect(0, 0, 560, 560);
  ctx.strokeStyle = '#252a37';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 260, 0, Math.PI * 2);
  ctx.stroke();

  const relA = (targetSunAzimuth - currentHeading - 90) * Math.PI / 180;
  ctx.fillStyle = isAligned() ? '#2ecc71' : '#f5b041';
  ctx.beginPath();
  ctx.arc(cx + Math.cos(relA) * 260, cy + Math.sin(relA) * 260, 16, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = isAligned() ? '#2ecc71' : '#e74c3c';
  ctx.beginPath();
  ctx.moveTo(cx, 12);
  ctx.lineTo(cx - 10, 32);
  ctx.lineTo(cx + 10, 32);
  ctx.closePath();
  ctx.fill();

  drawCoinMatrix(ctx, cx, cy, 210, mintMatrix, 100);
}

function drawCoinMatrix(ctx, cx, cy, maxR, bits, activeCount) {
  const rings = [10, 20, 30, 40];
  const rw = (maxR - 35) / rings.length;
  let idx = 0;
  rings.forEach((cnt, rIdx) => {
    const inR = 35 + rIdx * rw;
    const outR = inR + rw - 3;
    const step = (Math.PI * 2) / cnt;
    for (let s = 0; s < cnt; s++) {
      const sA = s * step - Math.PI / 2;
      const eA = sA + step - 0.03;
      ctx.beginPath();
      ctx.arc(cx, cy, outR, sA, eA);
      ctx.arc(cx, cy, inR, eA, sA, true);
      ctx.closePath();
      ctx.fillStyle = idx >= activeCount ? '#181b24' : (bits[idx] === null ? '#1d222e' : (bits[idx] === 1 ? '#f5b041' : '#0d0f14'));
      ctx.fill();
      ctx.strokeStyle = '#2a3040';
      ctx.lineWidth = 1;
      ctx.stroke();
      idx++;
    }
  });
  ctx.fillStyle = '#14171f';
  ctx.beginPath();
  ctx.arc(cx, cy, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f5b041';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SLR', cx, cy);
}

let selectedCoinIdx = null;

function renderAll() {
  const b = document.getElementById('authBadge');
  if (state.user) {
    b.innerText = '✓ ' + state.user.name + ' (18+)';
    b.classList.add('verified');
  }
  if (state.lastMintTime > 0) {
    const hrs = (Date.now() - state.lastMintTime) / 3600000;
    document.getElementById('cooldownTimer').innerText = hrs < 23.5 ? (23.5 - hrs).toFixed(1) + ' ч' : 'Готов';
  }
  let totPx = 0, intact = 0;
  const list = document.getElementById('coinsList');
  list.innerHTML = '';
  state.coins.forEach((c, i) => {
    totPx += c.activePixels;
    if (c.activePixels === 100) intact++;
    const d = document.createElement('div');
    d.className = 'coin-item';
    d.innerHTML = `<canvas id="mini_${i}" width="108" height="108" class="coin-mini"></canvas>
      <div class="coin-info">
        <div class="coin-id">${c.serial} — ${(c.activePixels / 100).toFixed(2)} SLR</div>
        <div class="coin-meta">${new Date(c.timestamp).toLocaleDateString()} • ${c.coords}</div>
        <div class="coin-integrity ${c.activePixels < 100 ? 'split' : ''}">${c.activePixels === 100 ? 'Целая (100/100 px)' : 'Фрагмент (' + c.activePixels + '/100 px)'}</div>
      </div>
      <button class="btn btn-outline" style="width:auto;padding:8px 12px;margin:0;font-size:12px" onclick="openSplit(${i})">Передать</button>`;
    list.appendChild(d);
    drawCoinMatrix(document.getElementById('mini_' + i).getContext('2d'), 54, 54, 50, c.bits, c.activePixels);
  });
  if (state.coins.length === 0) list.innerHTML = '<p style="font-size:13px;color:var(--muted)">У вас пока нет монет.</p>';
  document.getElementById('totalBalance').innerText = (totPx / 100).toFixed(2) + ' SLR';
  document.getElementById('walletStats').innerText = 'Целых монет: ' + intact + ' | Активных пикселей: ' + totPx;
  document.getElementById('marketList').innerHTML = state.market.map(m =>
    `<div class="market-item"><div class="market-header"><div class="market-title">${m.title}</div><div class="market-price">${Number(m.price).toFixed(2)} SLR</div></div><div class="market-desc">${m.desc}</div></div>`
  ).join('');

  document.getElementById('p2pList').innerHTML = state.p2p.map(p =>
    `<div class="market-item"><div class="market-header"><div class="market-title" style="color:${p.type === 'BUY' ? 'var(--success)' : 'var(--gold)'}">${p.type === 'BUY' ? 'КУПЛЮ' : 'ПРОДАМ'} ${Number(p.amount).toFixed(2)} SLR</div><div class="market-price">${p.contact}</div></div><div class="market-desc">${p.rate}</div></div>`
  ).join('');
}

function switchTab(id, btn) {
  document.querySelectorAll('.tab-content').forEach(e => e.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(e => e.classList.remove('active'));
  document.getElementById('tab-' + id).classList.add('active');
  btn.classList.add('active');
  renderAll();
}

function openAuthModal() { document.getElementById('authModal').classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

function saveAuth() {
  const n = document.getElementById('userNameInput').value.trim();
  const ok = document.getElementById('ageCheck').checked;
  if (!n || !ok) { alert('Укажите имя и подтвердите возраст 18+'); return; }
  state.user = { id: 'USR-' + Date.now(), name: n };
  saveState();
  closeModal('authModal');
}

function openSplit(i) {
  selectedCoinIdx = i;
  const c = state.coins[i];
  document.getElementById('splitCoinTitle').innerText = 'Монета ' + c.serial + ' (Доступно ' + (c.activePixels / 100).toFixed(2) + ' SLR)';
  document.getElementById('splitCoinHash').innerText = 'SHA-256: ' + c.hash.substring(0, 28) + '...';
  document.getElementById('splitModal').classList.add('open');
}

function executeSplit() {
  const amt = parseFloat(document.getElementById('splitAmount').value);
  const rec = document.getElementById('splitRecipient').value.trim();
  const c = state.coins[selectedCoinIdx];
  const px = Math.round(amt * 100);
  if (!rec || isNaN(px) || px < 1 || px > c.activePixels) { alert('Проверьте сумму и получателя'); return; }
  c.activePixels -= px;
  saveState();
  closeModal('splitModal');
  alert('Отправлено ' + px + ' пикселей от монеты ' + c.serial + ' получателю ' + rec);
}

function addMarketItem() {
  const t = document.getElementById('mktTitle').value.trim();
  const d = document.getElementById('mktDesc').value.trim();
  const p = parseFloat(document.getElementById('mktPrice').value);
  if (!t || !d || isNaN(p) || p <= 0) return alert('Заполните все поля');
  state.market.unshift({ id: Date.now(), title: t, desc: d, price: p });
  document.getElementById('mktTitle').value = '';
  document.getElementById('mktDesc').value = '';
  document.getElementById('mktPrice').value = '';
  saveState();
}

function addP2POrder() {
  const tp = document.getElementById('p2pType').value;
  const a = parseFloat(document.getElementById('p2pAmount').value);
  const r = document.getElementById('p2pRate').value.trim();
  const c = document.getElementById('p2pContact').value.trim();
  if (isNaN(a) || a <= 0 || !r || !c) return alert('Заполните все поля');
  state.p2p.unshift({ id: Date.now(), type: tp, amount: a, rate: r, contact: c });
  document.getElementById('p2pAmount').value = '';
  document.getElementById('p2pRate').value = '';
  saveState();
}

function showBanner(txt, tp) {
  const b = document.getElementById('mintStatus');
  b.innerText = txt;
  b.className = 'status-banner ' + (tp || '');
}

calculateSunData(userLat, userLon);
drawRadar();
renderAll();

