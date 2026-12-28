/**
 * LottoPro v4.0 Application Controller
 */
'use strict';

const STORE_KEY = 'lottopro_draws';
const META_KEY = 'lottopro_meta';
const TICKET_KEY = 'lottopro_tickets';

const state = {
  drawsMap: {},
  drawsList: [],
  context: null,
  genFixed: new Set(),
  genExcluded: new Set(),
  lastGenGames: [],
  showGenOmr: false,
  wheelSel: new Set(),
  lastWheelTickets: [],
  showWheelOmr: false,
  valSel: new Set(),
  ticketFilter: 'all',
  reviewRound: null,
  genOptimizeBanner: ''
};

// ─────────────────────────────────────────────
// 유틸 & 저장소
// ─────────────────────────────────────────────
function getBallClass(n) {
  if (n <= 10) return 'b1-10';
  if (n <= 20) return 'b11-20';
  if (n <= 30) return 'b21-30';
  if (n <= 40) return 'b31-40';
  return 'b41-45';
}

function renderBall(n, sm = false) {
  return `<span class="ball ${sm ? 'ball-sm' : ''} ${getBallClass(n)}">${n}</span>`;
}

function renderBallXs(n, isBonus = false) {
  const bonusCls = isBonus ? ' ball-bonus-hit' : '';
  return `<span class="ball ball-xs ${getBallClass(n)}${bonusCls}"${isBonus ? ' title="보너스 번호"' : ''}>${n}</span>`;
}

function renderBalls(nums, sm = false) {
  return nums.map(n => renderBall(n, sm)).join('');
}

function renderBallsWithHits(nums, winNums, bonus, sm = true) {
  if (!Array.isArray(winNums) || winNums.length !== 6) {
    return renderBalls(nums, sm);
  }
  const winSet = new Set(winNums.map(Number));
  const bonusNum = Number(bonus);
  return nums.map(raw => {
    const n = Number(raw);
    const smCls = sm ? 'ball-sm ' : '';
    if (winSet.has(n)) {
      return `<span class="ball ${smCls}${getBallClass(n)} ball-hit" title="당첨번호 일치">${n}<i class="ball-mark">✓</i></span>`;
    }
    if (bonusNum && n === bonusNum) {
      return `<span class="ball ${smCls}${getBallClass(n)} ball-bonus-hit" title="보너스 번호 일치">${n}<i class="ball-mark ball-mark-bonus">B</i></span>`;
    }
    return `<span class="ball ${smCls}${getBallClass(n)} ball-miss" title="미일치">${n}</span>`;
  }).join('');
}

function loadLocalDraws() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; }
}

function saveLocalDraws(map) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(map)); } catch (e) { console.warn('storage full', e); }
}

function loadMeta() {
  try { return JSON.parse(localStorage.getItem(META_KEY) || '{}'); } catch { return {}; }
}

function saveMeta(meta) {
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch {}
}

function loadTickets() {
  try { return JSON.parse(localStorage.getItem(TICKET_KEY) || '[]'); } catch { return []; }
}

function saveTickets(t) {
  localStorage.setItem(TICKET_KEY, JSON.stringify(t));
}

function estimateLatestDraw() {
  const start = new Date('2002-12-07T00:00:00+09:00');
  return Math.floor((Date.now() - start.getTime()) / (7 * 24 * 60 * 60 * 1000)) + 1;
}

function setSyncStatus(mode, text) {
  const dot = document.getElementById('syncDot');
  const txt = document.getElementById('syncText');
  if (dot) dot.className = 'sync-dot ' + mode;
  if (txt) txt.textContent = text;
}

function rebuildStateFromMap(map) {
  state.drawsMap = map;
  state.drawsList = Object.values(map)
    .filter(d => d && d.nums && d.nums.length === 6)
    .map(d => ({ ...d, drwNo: Number(d.drwNo), nums: [...d.nums].map(Number).sort((a, b) => a - b), bonus: Number(d.bonus || 0) }))
    .sort((a, b) => a.drwNo - b.drwNo);
  state.context = LottoEngine.buildContext(state.drawsList);
}

// ─────────────────────────────────────────────
// 7x7 OMR 마킹 용지 렌더러
// ─────────────────────────────────────────────
function renderOmrSlipHtml(nums, title, warnSet) {
  const set = new Set(nums);
  const wSet = warnSet || new Set();
  let cells = '';
  for (let i = 1; i <= 49; i++) {
    if (i > 45) {
      cells += '<div class="omr-cell empty"></div>';
    } else {
      const cls = set.has(i) ? (wSet.has(i) ? 'marked-warn' : 'marked') : '';
      cells += `<div class="omr-cell ${cls}">${i}</div>`;
    }
  }
  return `<div class="omr-slip">
    <div class="omr-slip-head"><span>${title}</span><span>${nums.join(', ')}</span></div>
    <div class="omr-grid">${cells}</div>
  </div>`;
}

// ─────────────────────────────────────────────
// 탭 전환
// ─────────────────────────────────────────────
function switchTab(idx) {
  document.querySelectorAll('#mainTabs .tab').forEach((t, i) => t.classList.toggle('active', i === idx));
  document.querySelectorAll('.panel').forEach((p, i) => p.classList.toggle('active', i === idx));
}

// ─────────────────────────────────────────────
// 탭 0: 통계 · 공정성 (카이제곱 검정 + SVG 차트)
// ─────────────────────────────────────────────
function renderFairnessView(windowSize = 0) {
  document.querySelectorAll('#chiWindowBtns button').forEach(b => {
    b.classList.toggle('active', Number(b.dataset.win) === windowSize);
  });
  const res = LottoEngine.calcChiSquare(state.drawsList, windowSize);
  const winLabel = windowSize === 0 ? `전체 ${res.drawsCount}회차` : `최근 ${res.drawsCount}회차`;

  const summary = document.getElementById('fairnessSummary');
  if (summary) {
    summary.className = 'notice ' + (res.fair ? 'notice-ok' : 'notice-warn');
    summary.innerHTML = res.drawsCount === 0
      ? '회차 데이터를 불러오지 못했습니다.'
      : `<strong>카이제곱 균등성 검정 (${winLabel}):</strong> χ² = ${res.chi2} (자유도 44), p-value = <strong>${res.pValue}</strong> — ` +
        (res.fair
          ? '통계적 편향 없음 (p ≥ 0.05, 정상 무작위 추첨 판정).'
          : '단기 변동 편차 관측 (p < 0.05). 장기 회귀 여부를 참고하세요.');
  }

  const meta = document.getElementById('chartMeta');
  if (meta) {
    meta.textContent = `${winLabel} · 번호당 이론 기대치 ${res.expected}회 · 최다 ${res.maxNum.n}번(${res.maxNum.count}회) / 최소 ${res.minNum.n}번(${res.minNum.count}회)`;
  }

  renderFrequencySvg(res);

  const kpi = document.getElementById('kpiOverview');
  if (kpi && state.drawsList.length) {
    const latest = state.drawsList[state.drawsList.length - 1];
    const struct = LottoEngine.analyzeStructural(state.drawsList);
    kpi.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">실측 분석 회차</div>
        <div class="kpi-val">${state.drawsList.length.toLocaleString()}회</div>
        <div class="kpi-sub">1회 ~ 제${latest.drwNo}회 (${latest.date})</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">공정성 p-value (${winLabel})</div>
        <div class="kpi-val ${res.fair ? 'text-ok' : 'text-warn'}">${res.pValue}</div>
        <div class="kpi-sub">χ² = ${res.chi2} / 기준 p ≥ 0.05</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">역대 평균 AC 복잡도</div>
        <div class="kpi-val">${struct.avgAC}</div>
        <div class="kpi-sub">권장 범위 7 ~ 10 (평균 Δ ${struct.avgDelta})</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">최신 제${latest.drwNo}회 당첨번호</div>
        <div style="margin-top:4px">${renderBalls(latest.nums, true)}</div>
        <div class="kpi-sub">보너스 ${latest.bonus}번</div>
      </div>
    `;
  }
}

function renderFrequencySvg(chiRes) {
  const box = document.getElementById('freqSvgChart');
  if (!box || !chiRes.drawsCount) return;

  const W = 620, H = 220, padL = 34, padR = 12, padT = 18, padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = [];
  for (let n = 1; n <= 45; n++) vals.push(chiRes.freq[n]);
  const maxVal = Math.max(...vals, chiRes.expected * 1.25);
  const minVal = Math.max(0, Math.min(...vals, chiRes.expected * 0.75) * 0.85);
  const range = Math.max(1, maxVal - minVal);
  const sigma = Math.sqrt(chiRes.expected * (1 - 6 / 45));

  const yOf = v => padT + plotH - ((v - minVal) / range) * plotH;
  const yExp = yOf(chiRes.expected);
  const yUpper = yOf(Math.min(maxVal, chiRes.expected + 2 * sigma));
  const yLower = yOf(Math.max(minVal, chiRes.expected - 2 * sigma));

  const barStep = plotW / 45;
  const barW = Math.max(5, barStep - 3);

  let bars = '';
  for (let n = 1; n <= 45; n++) {
    const v = chiRes.freq[n];
    const x = padL + (n - 1) * barStep + 1.5;
    const y = yOf(v);
    const h = Math.max(2, padT + plotH - y);
    const dev = (v - chiRes.expected) / Math.max(sigma, 1);
    const fill = dev >= 2 ? '#b68c4c' : dev <= -2 ? '#b45c67' : '#5279a3';
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${fill}">
      <title>${n}번: ${v}회 (이론 기대치 ${chiRes.expected}회)</title>
    </rect>`;
    if (n === 1 || n % 5 === 0) {
      bars += `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#768299" font-size="9" font-family="JetBrains Mono,monospace">${n}</text>`;
    }
  }

  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">
    <rect x="${padL}" y="${yUpper.toFixed(1)}" width="${plotW}" height="${Math.max(2, yLower - yUpper).toFixed(1)}" fill="rgba(77,148,120,0.10)" />
    <line x1="${padL}" y1="${yExp.toFixed(1)}" x2="${W - padR}" y2="${yExp.toFixed(1)}" stroke="#4d9478" stroke-width="1.2" stroke-dasharray="4 3" />
    <text x="${padL - 5}" y="${yExp.toFixed(1)}" text-anchor="end" dominant-baseline="middle" fill="#4d9478" font-size="9" font-family="JetBrains Mono,monospace">${Math.round(chiRes.expected)}</text>
    <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" fill="#768299" font-size="9" font-family="JetBrains Mono,monospace">${Math.round(maxVal)}</text>
    <text x="${W - padR}" y="${padT - 5}" text-anchor="end" fill="#768299" font-size="9">녹색 점선: 이론 기대치 · 음영: ±2σ 정상 구간</text>
    ${bars}
  </svg>`;
}

function renderHotColdView(type) {
  document.getElementById('btnHotTop')?.classList.toggle('active', type === 'hot');
  document.getElementById('btnColdTop')?.classList.toggle('active', type === 'cold');
  const freq = LottoEngine.calcFrequencies(state.drawsList);
  const total = Math.max(1, state.drawsList.length);
  const entries = Object.entries(freq).map(([n, c]) => ({ n: Number(n), c }));
  entries.sort((a, b) => type === 'hot' ? b.c - a.c : a.c - b.c);
  const top10 = entries.slice(0, 10);
  const maxC = Math.max(...entries.map(e => e.c), 1);

  document.getElementById('hotColdList').innerHTML = top10.map(e => `
    <div class="bar-row">
      ${renderBall(e.n, true)}
      <div class="bar-track"><div class="bar-fill" style="width:${(e.c / maxC * 100).toFixed(1)}%;background:${type === 'hot' ? 'var(--accent)' : 'var(--text-muted)'}"></div></div>
      <span class="bar-val">${e.c}회 (${(e.c / total * 100).toFixed(1)}%)</span>
    </div>
  `).join('');
}

// ─────────────────────────────────────────────
// 탭 1: 스마트 생성 (고정/제외수 + 통합 필터 + 중복 제어 + OMR)
// ─────────────────────────────────────────────
const STRATEGY_HELP = {
  zero_overlap_ev: '<strong>완전분산 0-Overlap + 실측 EV (추천):</strong> 5게임(30수) 또는 7게임(42수) 구매 시 게임 간 숫자 중복을 0으로 강제해 매주 5등↑ 최소 1건 적중 확률을 수학적 이론 최대치(11.87% / 16.70%)로 끌어올리고, 각 게임은 1,241회차 실측 군집 회피 EV 점수로 선별합니다.',
  empirical_blue: '<strong>순수 블루오션 EV (단독 1등 특화):</strong> 대중이 몰리는 합계 100~175 편중을 과감히 벗고, 1,241회차 실측 평균 당첨금 31~34억 구간(합계 165+, 32~45번 3~4개, 블루오션 번호 우대, OMR 비정형)에 100% 집중해 1~3등 실수령액을 극대화합니다.',
  ev_balanced: '<strong>통합 균형 + EV 회피:</strong> 32~45 고번호에 1.45배 가중치를 두고 추출한 뒤, 합계·홀짝·AC·샤논 엔트로피·OMR 기하 패턴·게임 간 중복 제한을 모두 통과한 조합만 채택합니다.',
  ev_markov: '<strong>EV + 마르코프 하이브리드:</strong> 32~45 고번호 EV 가중치(1.45배)와 마르코프 상태·번호 전이 확률을 곱해 추출한 뒤, 통합 패턴·EV·AC·중복 제어·역대 1등 제외 필터를 모두 통과한 조합만 채택합니다.',
  ev_only: '<strong>고번호·분할 회피 극대화:</strong> 32~45 고번호 가중치를 1.85배로 높여 생일(1~31) 쏠림을 강하게 억제합니다. 1~3등 당첨 시 공동 당첨자(상금 분할)를 최소화하는 데 초점을 맞춥니다.',
  markov: '<strong>마르코프 전이 가중 (실험):</strong> 직전 회차 6개 번호 이후 역대 다음 회차 출현 빈도와 공백 상태별 전이 확률을 가중치로 반영합니다. (통계 탐색용 실험 전략)',
  hot: '<strong>실측 상위 빈도 가중:</strong> 1회차~최신 전체 실측 데이터에서 출현 빈도가 높았던 번호에 비례해 가중 추출한 뒤 통합 필터를 적용합니다.',
  cold: '<strong>실측 하위 빈도 가중:</strong> 전체 실측 데이터에서 상대적으로 덜 출현한 번호에 높은 가중치를 부여해 균형 회귀를 탐색합니다.',
  random: '<strong>완전 무작위:</strong> 어떤 가중치나 필터도 적용하지 않고 1~45에서 순수 무작위 추출합니다. 필터 전략과의 비교 대조용으로 활용하세요.'
};

function updateStrategyHelp() {
  const sel = document.getElementById('genStrategy');
  const box = document.getElementById('genStrategyHelp');
  if (sel && box) {
    box.innerHTML = STRATEGY_HELP[sel.value] || STRATEGY_HELP.ev_balanced;
  }
}

function initGenGrid() {
  const el = document.getElementById('genNumGrid');
  if (!el) return;
  let html = '';
  for (let n = 1; n <= 45; n++) {
    html += `<button class="num-btn" id="gn${n}" onclick="cycleGenNum(${n})">${n}</button>`;
  }
  el.innerHTML = html;
}

function cycleGenNum(n) {
  const btn = document.getElementById('gn' + n);
  if (!state.genFixed.has(n) && !state.genExcluded.has(n)) {
    if (state.genFixed.size < 4) {
      state.genFixed.add(n);
      btn.className = 'num-btn fixed';
    } else {
      state.genExcluded.add(n);
      btn.className = 'num-btn excluded';
    }
  } else if (state.genFixed.has(n)) {
    state.genFixed.delete(n);
    state.genExcluded.add(n);
    btn.className = 'num-btn excluded';
  } else {
    state.genExcluded.delete(n);
    btn.className = 'num-btn';
  }
  updateGenSelectionLabels();
}

function updateGenSelectionLabels() {
  const f = [...state.genFixed].sort((a, b) => a - b);
  const e = [...state.genExcluded].sort((a, b) => a - b);
  document.getElementById('genFixedLabel').textContent = f.length ? f.join(', ') : '없음';
  document.getElementById('genExcludedLabel').textContent = e.length ? e.join(', ') : '없음';
}

function resetGenSelection() {
  state.genFixed.clear();
  state.genExcluded.clear();
  for (let n = 1; n <= 45; n++) {
    const b = document.getElementById('gn' + n);
    if (b) b.className = 'num-btn';
  }
  updateGenSelectionLabels();
}

function sendNumbersToGeneratorFixed(nums) {
  resetGenSelection();
  nums.slice(0, 4).forEach(n => {
    state.genFixed.add(n);
    const b = document.getElementById('gn' + n);
    if (b) b.className = 'num-btn fixed';
  });
  updateGenSelectionLabels();
  switchTab(1);
}

function applyMathPreset(kind) {
  resetGenSelection();
  if (kind === 'disjoint5') {
    document.getElementById('genStrategy').value = 'zero_overlap_ev';
    document.getElementById('genCount').value = '5';
    document.getElementById('genMaxOverlap').value = '0';
    document.getElementById('genMinPattern').value = '0';
    document.getElementById('genMinEv').value = '70';
    document.getElementById('genAcMin').value = '6';
    const empCnt = (state.context && state.context.empirical && state.context.empirical.count) ? state.context.empirical.count.toLocaleString() : '1,242';
    state.genOptimizeBanner = `<strong>5게임 완전분산(30수 · 0-Overlap) + 실측 EV 적용:</strong> 게임 간 중복을 0으로 차단해 매주 5등↑ 최소 1건 적중률 이론 최대치(11.87%)를 달성하고, ${empCnt}회차 실측 몰림이 적은 번호를 우선 배치했습니다.`;
  } else if (kind === 'disjoint7') {
    document.getElementById('genStrategy').value = 'zero_overlap_ev';
    document.getElementById('genCount').value = '7';
    document.getElementById('genMaxOverlap').value = '0';
    document.getElementById('genMinPattern').value = '0';
    document.getElementById('genMinEv').value = '70';
    document.getElementById('genAcMin').value = '6';
    state.genOptimizeBanner = '<strong>7게임 완전분산(42수 · 0-Overlap) + 실측 EV 적용:</strong> 45개 중 42개 번호를 중복 없이 커버해 매주 5등↑ 최소 1건 적중률 16.70%(약 6주에 1회)를 구현했습니다.';
  } else if (kind === 'blueocean') {
    document.getElementById('genStrategy').value = 'empirical_blue';
    document.getElementById('genCount').value = '5';
    document.getElementById('genMaxOverlap').value = '1';
    document.getElementById('genMinPattern').value = '0';
    document.getElementById('genMinEv').value = '80';
    document.getElementById('genAcMin').value = '6';
    const empCnt = (state.context && state.context.empirical && state.context.empirical.count) ? state.context.empirical.count.toLocaleString() : '1,242';
    state.genOptimizeBanner = `<strong>순수 블루오션 EV(단독 1등 특화) 적용:</strong> ${empCnt}회차 실측 평균 당첨금 31~34억 구간(합계 165+, 32~45번 3~4개, 한국인 레드오션 인기수 회피)에 집중 선별했습니다.`;
  }
  updateStrategyHelp();
  handleGeneratePortfolio(true);
  document.getElementById('genResultArea')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function handleGeneratePortfolio(fromWeeklyOptimizer = false) {
  if (!fromWeeklyOptimizer) state.genOptimizeBanner = '';
  const carryRaw = Number(document.getElementById('genMaxCarryover')?.value ?? 2);
  const opts = {
    strategy: document.getElementById('genStrategy').value,
    gameCount: Number(document.getElementById('genCount').value),
    maxOverlap: Number(document.getElementById('genMaxOverlap').value),
    minPatternScore: Number(document.getElementById('genMinPattern').value),
    minEvScore: Number(document.getElementById('genMinEv').value),
    acMin: Number(document.getElementById('genAcMin').value),
    maxCarryover: carryRaw < 6 ? carryRaw : null,
    excludePastWin: document.getElementById('genExcludePast').checked,
    excludePast5Match: document.getElementById('genExcludePast5').checked,
    balancedOE: document.getElementById('genBalancedOE').checked,
    fixedNums: [...state.genFixed],
    excludedNums: [...state.genExcluded]
  };
  const res = LottoEngine.generatePortfolio(state.drawsList, opts);
  const area = document.getElementById('genResultArea');
  if (res.error) {
    area.innerHTML = `<div class="notice notice-danger">${res.error}</div>`;
    return;
  }
  state.lastGenGames = res.games;
  renderGenResult(res);
}

function renderGenResult(res) {
  const area = document.getElementById('genResultArea');
  if (!res || !res.games.length) return;

  let body = '';
  if (state.showGenOmr) {
    body = `<div class="omr-wrap">${res.games.map((g, i) => renderOmrSlipHtml(g.nums, `게임 ${i + 1} (EV ${g.evScore})`)).join('')}</div>`;
  } else {
    body = res.games.map((g, i) => {
      const mult = g.crowdingMultiplier != null ? g.crowdingMultiplier : 1.0;
      const gain = g.evGainPct != null ? g.evGainPct : 0;
      const multCls = mult <= 0.92 ? 'badge-ok' : (mult <= 1.03 ? 'badge-accent' : 'badge-warn');
      const gainLabel = gain >= 0 ? `+${gain}%` : `${gain}%`;
      return `
      <div class="combo-row">
        <span class="combo-idx">#${String(i + 1).padStart(2, '0')}</span>
        <div class="combo-balls">${renderBalls(g.nums, true)}</div>
        <div class="combo-metrics">
          <span class="badge">합 ${g.sum}</span>
          <span class="badge">AC ${g.ac}</span>
          <span class="badge ${multCls}" title="1,241회차 실측 판매액 대비 1등 당첨자 몰림배수 (낮을수록 단독·고액 유리)">몰림 ${mult.toFixed(2)}x (${gainLabel})</span>
          <span class="badge ${g.evScore >= 80 ? 'badge-ok' : g.evScore >= 60 ? 'badge-warn' : 'badge-danger'}">EV ${g.evScore}</span>
          <button class="btn btn-secondary btn-sm" onclick="quickSaveOne('${g.nums.join(' ')}', this)">저장</button>
        </div>
      </div>
    `;
    }).join('');
  }

  const optNotice = state.genOptimizeBanner
    ? `<div class="notice notice-ok" style="margin-bottom:12px">${state.genOptimizeBanner}</div>`
    : '';

  area.innerHTML = `<div class="card">
    ${optNotice}
    <div class="card-header">
      <div>
        <div class="card-title">생성 포트폴리오 (${res.games.length}게임)</div>
        <div class="card-meta">고유 번호 커버 ${res.uniqueCoverage}/45개 · 게임 간 평균 중복 ${res.avgOverlap}개 (최대 ${res.maxObservedOverlap}개) · 평균 실측 몰림 ${res.avgCrowdingMult != null ? res.avgCrowdingMult.toFixed(2) : '1.00'}x (실수령 ${res.avgEvGainPct >= 0 ? '+' : ''}${res.avgEvGainPct || 0}%) · 평균 EV ${res.avgEv}점</div>
      </div>
      ${res.relaxed ? '<span class="badge badge-warn">엄격 조건 일부 완화 적용</span>' : '<span class="badge badge-ok">전체 조건 100% 충족</span>'}
    </div>
    ${body}
  </div>`;
}

function toggleGenOmrView() {
  state.showGenOmr = !state.showGenOmr;
  const btn = document.getElementById('btnToggleGenOmr');
  if (btn) btn.classList.toggle('active', state.showGenOmr);
  if (state.lastGenGames.length) {
    handleReRenderGen();
  }
}

function handleReRenderGen() {
  const games = state.lastGenGames;
  const uniqueNums = new Set();
  games.forEach(g => g.nums.forEach(n => uniqueNums.add(n)));
  let ovSum = 0, cnt = 0, maxOv = 0;
  for (let i = 0; i < games.length; i++) {
    for (let j = i + 1; j < games.length; j++) {
      let ov = 0;
      for (let k = 0; k < 6; k++) if (games[j].nums.includes(games[i].nums[k])) ov++;
      ovSum += ov; cnt++; if (ov > maxOv) maxOv = ov;
    }
  }
  const avgCrowdingMult = Number((games.reduce((s, g) => s + (g.crowdingMultiplier || 1), 0) / games.length).toFixed(2));
  renderGenResult({
    games,
    relaxed: false,
    uniqueCoverage: uniqueNums.size,
    avgOverlap: cnt ? Number((ovSum / cnt).toFixed(2)) : 0,
    maxObservedOverlap: maxOv,
    avgPattern: Math.round(games.reduce((s, g) => s + g.patternScore, 0) / games.length),
    avgEv: Math.round(games.reduce((s, g) => s + g.evScore, 0) / games.length),
    avgCrowdingMult,
    avgEvGainPct: Math.round((1 / Math.max(0.5, avgCrowdingMult) - 1) * 100)
  });
}

// ─────────────────────────────────────────────
// 탭 2: 축약 커버링 휠링
// ─────────────────────────────────────────────
function initWheelGrid() {
  const el = document.getElementById('wheelNumGrid');
  if (!el) return;
  let html = '';
  for (let n = 1; n <= 45; n++) {
    html += `<button class="num-btn" id="wn${n}" onclick="toggleWheelNum(${n})">${n}</button>`;
  }
  el.innerHTML = html;
}

function getWheelMaxForMode() {
  const m = document.getElementById('wheelMode')?.value || 'abbr4';
  if (m === 'full') return 10;
  if (m === 'abbr4') return 12;
  return 15;
}

function toggleWheelNum(n) {
  const maxN = getWheelMaxForMode();
  if (state.wheelSel.has(n)) {
    state.wheelSel.delete(n);
    document.getElementById('wn' + n)?.classList.remove('selected');
  } else {
    if (state.wheelSel.size >= maxN) {
      alert(`현재 휠 모드에서는 최대 ${maxN}개까지 선택할 수 있습니다.`);
      return;
    }
    state.wheelSel.add(n);
    document.getElementById('wn' + n)?.classList.add('selected');
  }
  updateWheelInfo();
}

function updateWheelInfo() {
  const arr = [...state.wheelSel].sort((a, b) => a - b);
  document.getElementById('wheelSelCount').textContent = `${arr.length}개 선택`;
  document.getElementById('wheelFullCount').textContent = LottoWheels.comb(arr.length, 6).toLocaleString();
  document.getElementById('wheelSelList').textContent = arr.length ? arr.join(', ') : '없음';
}

function clearWheelSelection() {
  state.wheelSel.clear();
  for (let n = 1; n <= 45; n++) document.getElementById('wn' + n)?.classList.remove('selected');
  updateWheelInfo();
}

function sendNumbersToWheel(nums) {
  clearWheelSelection();
  const maxN = getWheelMaxForMode();
  nums.slice(0, maxN).forEach(n => {
    state.wheelSel.add(n);
    document.getElementById('wn' + n)?.classList.add('selected');
  });
  updateWheelInfo();
  switchTab(2);
}

function autoPickWheelPool() {
  // 32~45 고번호 4개 + 1~31 균등 분산 6개로 10개 자동 구성
  const high = [32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45];
  const low = Array.from({ length: 31 }, (_, i) => i + 1);
  const pick = (arr, k) => {
    const c = [...arr], out = [];
    while (out.length < k && c.length) out.push(c.splice(Math.floor(Math.random() * c.length), 1)[0]);
    return out;
  };
  sendNumbersToWheel([...pick(low, 6), ...pick(high, 4)].sort((a, b) => a - b));
}

function handleBuildWheel() {
  const mode = document.getElementById('wheelMode').value;
  const nums = [...state.wheelSel].sort((a, b) => a - b);
  const area = document.getElementById('wheelResultArea');
  const t0 = performance.now();

  let res;
  if (mode === 'full') {
    res = LottoWheels.generateFullWheel(nums);
  } else {
    const g = mode === 'abbr4' ? 4 : 3;
    const scoreFn = combo => LottoEngine.evaluateCombo(combo, state.context).totalScore;
    res = LottoWheels.generateAbbreviatedWheel(nums, g, scoreFn);
  }
  const elapsed = Math.round(performance.now() - t0);

  if (res.error) {
    area.innerHTML = `<div class="notice notice-danger">${res.error}</div>`;
    return;
  }

  state.lastWheelTickets = res.tickets;
  state.lastWheelMeta = { ...res, elapsed };
  renderWheelResult();
}

function renderWheelResult() {
  const res = state.lastWheelMeta;
  const area = document.getElementById('wheelResultArea');
  if (!res || !area) return;

  const gLabel = res.guarantee === 6 ? '1등(6개) 보장' : res.guarantee === 4 ? '4등(4개) 보장' : '5등(3개) 보장';
  const cost = res.ticketCount * 1000;
  const fullCost = res.fullCount * 1000;

  let listHtml = '';
  if (state.showWheelOmr) {
    listHtml = `<div class="omr-wrap">${res.tickets.slice(0, 40).map((t, i) => renderOmrSlipHtml(t, `휠 #${i + 1}`)).join('')}</div>`;
  } else {
    listHtml = res.tickets.slice(0, 60).map((t, i) => {
      const ev = LottoEngine.evaluateCombo(t, state.context);
      return `<div class="combo-row">
        <span class="combo-idx">#${String(i + 1).padStart(2, '0')}</span>
        <div class="combo-balls">${renderBalls(t, true)}</div>
        <div class="combo-metrics">
          <span class="badge">합 ${ev.sum}</span>
          <span class="badge">AC ${ev.ac}</span>
          <span class="badge">EV ${ev.evScore}</span>
          <button class="btn btn-secondary btn-sm" onclick="quickSaveOne('${t.join(' ')}', this)">저장</button>
        </div>
      </div>`;
    }).join('');
  }
  if (res.tickets.length > (state.showWheelOmr ? 40 : 60)) {
    listHtml += `<div class="notice">총 ${res.tickets.length}게임 중 일부만 표시했습니다. 전체 저장 버튼을 사용하면 모든 조합이 저장됩니다.</div>`;
  }

  area.innerHTML = `<div class="card">
    <div class="card-header">
      <div>
        <div class="card-title">커버링 휠 생성 결과 (${gLabel})</div>
        <div class="card-meta">연산 시간 ${res.elapsed}ms · 전체 ${res.verified.totalCases.toLocaleString()}개 경우의 수 중 ${res.verified.coveredCases.toLocaleString()}개 검증 완료</div>
      </div>
      <span class="badge badge-ok">수학적 보장률 ${res.verified.coveragePct}%</span>
    </div>
    <div class="grid-4" style="margin-bottom:16px">
      <div class="card-sub"><div class="kpi-label">필요 게임 수</div><div class="kpi-val text-accent">${res.ticketCount}게임</div><div class="kpi-sub">풀 휠 ${res.fullCount}게임 대비</div></div>
      <div class="card-sub"><div class="kpi-label">총 투자 비용</div><div class="kpi-val">${cost.toLocaleString()}원</div><div class="kpi-sub">풀 휠 ${fullCost.toLocaleString()}원</div></div>
      <div class="card-sub"><div class="kpi-label">비용 절감률</div><div class="kpi-val text-ok">${res.savingsPct}%</div><div class="kpi-sub">절감액 ${(fullCost - cost).toLocaleString()}원</div></div>
      <div class="card-sub"><div class="kpi-label">최소 보장 조건</div><div class="kpi-val">${gLabel}</div><div class="kpi-sub">${res.selectedCount}개 중 6개 적중 시</div></div>
    </div>
    ${listHtml}
  </div>`;
}

function toggleWheelOmrView() {
  state.showWheelOmr = !state.showWheelOmr;
  if (state.lastWheelMeta) renderWheelResult();
}

// ─────────────────────────────────────────────
// 탭 3: 조합 검증
// ─────────────────────────────────────────────
function initValidatorGrid() {
  const el = document.getElementById('valNumGrid');
  if (!el) return;
  let html = '';
  for (let n = 1; n <= 45; n++) {
    html += `<button class="num-btn" id="vn${n}" onclick="toggleValNum(${n})">${n}</button>`;
  }
  el.innerHTML = html;
}

function toggleValNum(n) {
  if (state.valSel.has(n)) {
    state.valSel.delete(n);
    document.getElementById('vn' + n)?.classList.remove('selected');
  } else {
    if (state.valSel.size >= 6) return;
    state.valSel.add(n);
    document.getElementById('vn' + n)?.classList.add('selected');
  }
  const arr = [...state.valSel].sort((a, b) => a - b);
  document.getElementById('valCount').textContent = `${arr.length}/6`;
  document.getElementById('valSelList').textContent = arr.length ? arr.join(', ') : '없음';
}

function clearValidator() {
  state.valSel.clear();
  for (let n = 1; n <= 45; n++) document.getElementById('vn' + n)?.classList.remove('selected');
  document.getElementById('valCount').textContent = '0/6';
  document.getElementById('valSelList').textContent = '없음';
  document.getElementById('valResultArea').innerHTML = '';
}

function handleValidateCombo() {
  const arr = [...state.valSel].sort((a, b) => a - b);
  const area = document.getElementById('valResultArea');
  if (arr.length !== 6) {
    area.innerHTML = '<div class="notice notice-warn">정확히 6개 번호를 선택하세요.</div>';
    return;
  }
  const ev = LottoEngine.evaluateCombo(arr, state.context);
  const hist = LottoEngine.searchHistoricalMatches(arr, state.drawsList);

  const penHtml = ev.ev.penalties.length
    ? ev.ev.penalties.map(p => `<div class="kv-row"><span>${p.reason}</span><span class="kv-val ${p.delta < 0 ? 'text-danger' : 'text-ok'}">${p.delta < 0 ? p.delta + '점' : '가점/유리'}</span></div>`).join('')
    : '<div class="notice notice-ok" style="margin:0">군집 편향 및 OMR 기하 패턴 감점 항목이 없습니다.</div>';

  area.innerHTML = `<div class="grid-2">
    <div class="card">
      <div class="card-header">
        <div class="card-title">통합 패턴 · EV 진단 결과</div>
        <span class="badge ${ev.evScore >= 80 ? 'badge-ok' : ev.evScore >= 60 ? 'badge-warn' : 'badge-danger'}">분할 리스크: ${ev.ev.riskLevel}</span>
      </div>
      <div style="margin-bottom:14px">${renderBalls(arr)}</div>
      <div class="grid-3" style="margin-bottom:14px">
        <div class="card-sub"><div class="kpi-label">패턴 점수</div><div class="kpi-val">${ev.patternScore}점</div></div>
        <div class="card-sub"><div class="kpi-label">군집회피 EV</div><div class="kpi-val ${ev.evScore >= 80 ? 'text-ok' : 'text-warn'}">${ev.evScore}점</div></div>
        <div class="card-sub"><div class="kpi-label">종합 점수</div><div class="kpi-val text-accent">${ev.totalScore}점</div></div>
      </div>
      ${ev.details.map(d => `<div class="kv-row"><span>${d.label}</span><span class="kv-val">${d.val} (${d.pts}/${d.max})</span></div>`).join('')}
      <div class="divider"></div>
      <div class="card-title" style="margin-bottom:8px;font-size:13px">군집 회피 상세 분석</div>
      ${penHtml}
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title">7×7 OMR 용지 배열 및 역대 일치 이력</div>
      </div>
      ${renderOmrSlipHtml(arr, '동행복권 실제 7×7 마킹 배치')}
      <div class="divider"></div>
      <div class="card-title" style="margin-bottom:8px;font-size:13px">역대 ${state.drawsList.length}회차 대조 결과</div>
      <div class="kv-row"><span>1등 (6개 일치)</span><span class="kv-val ${hist.rank1.length ? 'text-danger' : 'text-ok'}">${hist.rank1.length}회 ${hist.rank1.length ? '(제' + hist.rank1.map(d => d.drwNo).join(',') + '회)' : ''}</span></div>
      <div class="kv-row"><span>2등 (5개+보너스)</span><span class="kv-val">${hist.rank2.length}회</span></div>
      <div class="kv-row"><span>3등 (5개 일치)</span><span class="kv-val">${hist.rank3.length}회 ${hist.rank3.length ? '(제' + hist.rank3.slice(-3).map(d => d.drwNo).join(',') + '회)' : ''}</span></div>
      <div class="kv-row"><span>4등 (4개 일치)</span><span class="kv-val">${hist.rank4Count}회</span></div>
      <div class="kv-row"><span>5등 (3개 일치)</span><span class="kv-val">${hist.rank5Count}회</span></div>
    </div>
  </div>`;
}

function saveValidatedCombo() {
  const arr = [...state.valSel].sort((a, b) => a - b);
  if (arr.length !== 6) { alert('먼저 6개 번호를 선택하세요.'); return; }
  quickSaveOne(arr.join(' '));
  alert('내 번호 추적기에 저장되었습니다.');
}

// ─────────────────────────────────────────────
// 탭 4: 백테스트 · 마르코프 · 몬테카를로
// ─────────────────────────────────────────────
function handleRunBacktest() {
  const filterOpts = {
    sumMin: Number(document.getElementById('btSumMin').value),
    sumMax: Number(document.getElementById('btSumMax').value),
    acMin: Number(document.getElementById('btAcMin').value),
    minEvScore: Number(document.getElementById('btEvMin').value)
  };
  const simOpts = {
    weeks: Number(document.getElementById('btWeeks').value),
    gamesPerWeek: Number(document.getElementById('btGames').value),
    seed: 20261124
  };
  const res = LottoEngine.runBacktest(state.drawsList, filterOpts, simOpts);
  const el = document.getElementById('backtestResult');
  if (res.error) {
    el.innerHTML = `<div class="notice notice-warn">${res.error}</div>`;
    return;
  }

  el.innerHTML = `
    <div class="grid-4" style="margin-bottom:14px">
      <div class="card-sub"><div class="kpi-label">역대 1등 필터 통과율</div><div class="kpi-val text-accent">${res.histPassRate}%</div><div class="kpi-sub">${res.histPass} / ${res.totalDraws}회차</div></div>
      <div class="card-sub"><div class="kpi-label">전체 조합 제거율</div><div class="kpi-val">${res.filteredOutRate}%</div><div class="kpi-sub">통과 표본 비중 ${res.spacePassRate}%</div></div>
      <div class="card-sub"><div class="kpi-label">필터 전략 ROI (${res.weeks}주)</div><div class="kpi-val ${res.strategy.roi >= res.baseline.roi ? 'text-ok' : 'text-warn'}">${res.strategy.roi}%</div><div class="kpi-sub">회수 ${res.strategy.payout.toLocaleString()}원</div></div>
      <div class="card-sub"><div class="kpi-label">무작위 대조군 ROI</div><div class="kpi-val">${res.baseline.roi}%</div><div class="kpi-sub">회수 ${res.baseline.payout.toLocaleString()}원</div></div>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>구분 (총 투자 ${res.totalCost.toLocaleString()}원)</th><th class="num">1~2등</th><th class="num">3등</th><th class="num">4등</th><th class="num">5등</th><th class="num">총 회수금</th><th class="num">수익률(ROI)</th></tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>설정 필터 전략</strong></td>
            <td class="num">${res.strategy.counts[1] + res.strategy.counts[2]}회</td>
            <td class="num">${res.strategy.counts[3]}회</td>
            <td class="num">${res.strategy.counts[4]}회</td>
            <td class="num">${res.strategy.counts[5]}회</td>
            <td class="num">${res.strategy.payout.toLocaleString()}원</td>
            <td class="num"><strong>${res.strategy.roi}%</strong></td>
          </tr>
          <tr>
            <td>완전 무작위 대조군</td>
            <td class="num">${res.baseline.counts[1] + res.baseline.counts[2]}회</td>
            <td class="num">${res.baseline.counts[3]}회</td>
            <td class="num">${res.baseline.counts[4]}회</td>
            <td class="num">${res.baseline.counts[5]}회</td>
            <td class="num">${res.baseline.payout.toLocaleString()}원</td>
            <td class="num">${res.baseline.roi}%</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="card-lead" style="margin-top:10px;margin-bottom:0">
      역대 통과율(${res.histPassRate}%)과 전체 조합 통과 비중(${res.spacePassRate}%)이 유사할수록 독립 시행 특성에 부합합니다. 필터의 본질은 적중 확률 상승이 아닌 극단 조합·군집 분할 회피입니다.
    </p>
  `;
}

function handleRunMarkov() {
  const res = LottoEngine.analyzeMarkov(state.drawsList);
  const el = document.getElementById('markovResult');
  if (res.error) { el.innerHTML = `<div class="notice notice-warn">${res.error}</div>`; return; }

  const rows = res.stateTransitions.map(s => `
    <tr>
      <td>${s.label}</td>
      <td class="num">${s.total.toLocaleString()}</td>
      <td class="num">${s.prob}%</td>
      <td class="num ${Math.abs(s.diffFromTheory) > 0.8 ? 'text-warn' : 'text-muted'}">${s.diffFromTheory > 0 ? '+' : ''}${s.diffFromTheory}%p</td>
    </tr>
  `).join('');

  const topNums = res.topNext.slice(0, 10).map(x => x.n);
  el.innerHTML = `
    <div class="table-wrap" style="margin-bottom:14px">
      <table class="data-table">
        <thead><tr><th>이전 회차 상태</th><th class="num">표본 수</th><th class="num">다음 회차 출현율</th><th class="num">이론(13.33%) 대비</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="card-title" style="font-size:13px;margin-bottom:8px">제${res.latestDrawNo}회 기준 1단계 전이 확률 상위 10개</div>
    <div class="btn-row" style="margin-bottom:10px">
      ${res.topNext.slice(0, 10).map(x => `<div style="text-align:center">${renderBall(x.n, true)}<div style="font-size:10px;font-family:var(--mono);color:var(--text-muted)">${x.combinedProb}%</div></div>`).join('')}
    </div>
    <div class="btn-row">
      <button class="btn btn-secondary btn-sm" onclick="sendNumbersToGeneratorFixed([${topNums.slice(0, 4).join(',')}])">상위 4개 고정수로 보내기</button>
      <button class="btn btn-ghost btn-sm" onclick="sendNumbersToWheel([${topNums.join(',')}])">상위 10개 휠링으로 보내기</button>
    </div>
  `;
}

function handleRunMonteCarlo() {
  const g = Math.max(1, Math.min(50, Number(document.getElementById('mcGames').value) || 5));
  const w = Math.max(10, Math.min(1040, Number(document.getElementById('mcWeeks').value) || 260));
  const t = Number(document.getElementById('mcTrials').value) || 2000;
  const res = LottoEngine.runMonteCarlo(g, w, t, 20261124);
  const maxPct = Math.max(...res.bins.map(b => b.pct), 1);

  document.getElementById('mcResult').innerHTML = `
    <div class="grid-3" style="margin-bottom:12px">
      <div class="card-sub"><div class="kpi-label">원금 회수 확률</div><div class="kpi-val ${res.profitProb >= 10 ? 'text-ok' : 'text-warn'}">${res.profitProb}%</div><div class="kpi-sub">총 투자 ${res.totalCost.toLocaleString()}원</div></div>
      <div class="card-sub"><div class="kpi-label">중앙값 손익</div><div class="kpi-val text-danger">${res.p50Net.toLocaleString()}원</div><div class="kpi-sub">평균 ROI ${res.avgRoi}%</div></div>
      <div class="card-sub"><div class="kpi-label">기대 당첨 (평균)</div><div class="kpi-val" style="font-size:14px">4등 ${res.avgHits.rank4} / 5등 ${res.avgHits.rank5}</div><div class="kpi-sub">3등 ${res.avgHits.rank3}회 · 1~2등 ${res.avgHits.top12}회</div></div>
    </div>
    <div class="hist-wrap">
      ${res.bins.map(b => `<div class="hist-col">
        <span class="hist-pct">${b.pct}%</span>
        <div class="hist-bar ${b.profit ? 'profit' : ''}" style="height:${Math.max(4, (b.pct / maxPct) * 100)}%"></div>
        <span class="hist-lbl">${b.label}</span>
      </div>`).join('')}
    </div>
  `;
}

// ─────────────────────────────────────────────
// 탭 5: 심층 분석 (Gap · 트렌드 · 리프트 · 구조)
// ─────────────────────────────────────────────
function renderDeepAnalytics() {
  if (state.drawsList.length < 30) return;
  renderEmpiricalCrowdingView();
  renderGapView('overdue');
  renderTrendView(30);
  renderLiftView();
  renderStructuralView();
}

function renderEmpiricalCrowdingView() {
  const el = document.getElementById('empiricalCrowdingView');
  const badge = document.getElementById('empCrowdingBadge');
  if (!el) return;
  const emp = (state.context && state.context.empirical) || LottoEngine.analyzeEmpiricalCrowding(state.drawsList);
  if (!emp || !emp.count) {
    if (badge) badge.textContent = '판매액 데이터 없음';
    el.innerHTML = '<div class="notice">draws.json에 판매액·1등 당첨자 수 데이터가 없습니다. [내 번호 · 데이터] 탭에서 draws.json을 다시 불러오세요.</div>';
    return;
  }
  if (badge) badge.textContent = `실측 ${emp.count.toLocaleString()}회차 반영 · 평균 ${emp.globalAvg}x`;

  const renderBucketTable = (title, rows) => `
    <div>
      <div class="card-title" style="font-size:13px;margin-bottom:8px">${title}</div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>구간</th><th class="num">표본</th><th class="num">실측 몰림배수</th><th class="num">평균 1등금</th></tr></thead>
        <tbody>${rows.map(r => {
          const cls = r.avgRatio <= 0.93 ? 'badge-ok' : (r.avgRatio >= 1.03 ? 'badge-danger' : 'badge-accent');
          return `<tr>
            <td><strong>${r.key}</strong></td>
            <td class="num">${r.count}회</td>
            <td class="num"><span class="badge ${cls}">${r.avgRatio.toFixed(3)}x</span></td>
            <td class="num"><strong>${r.avgPrizeEok.toFixed(2)}억</strong></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>
  `;

  const blueNums = emp.topBlue.map(x => x.n);
  const renderBallStrip = (arr, cls) => `<div class="btn-row" style="margin-bottom:10px">${arr.map(x => `<div style="text-align:center">${renderBall(x.n, true)}<div style="font-size:10px;font-family:var(--mono)" class="${cls}">${x.rawRatio.toFixed(3)}x</div></div>`).join('')}</div>`;

  el.innerHTML = `
    <div class="grid-2" style="margin-bottom:16px">
      ${renderBucketTable('번호 합계 구간별 실제 1등 당첨금', emp.bySum)}
      ${renderBucketTable('32~45번(생일 밖) 개수별 실제 1등 당첨금', emp.byOver31)}
    </div>
    <div class="grid-2">
      <div class="card-sub">
        <div style="font-size:12px;font-weight:700;color:var(--ok);margin-bottom:8px">블루오션 TOP 8 (실제 1등 동시 당첨자가 가장 적은 번호)</div>
        ${renderBallStrip(emp.topBlue, 'text-ok')}
        <button class="btn btn-secondary btn-sm" onclick="sendNumbersToWheel([${blueNums.join(',')}, 38, 44])">블루오션 10수로 축약 휠 보내기</button>
      </div>
      <div class="card-sub">
        <div style="font-size:12px;font-weight:700;color:var(--danger);margin-bottom:8px">레드오션 TOP 8 (한국인 수동 구매가 가장 몰리는 번호 — 회피 권장)</div>
        ${renderBallStrip(emp.topRed, 'text-danger')}
        <div style="font-size:11px;color:var(--text-muted)">1~12월 생일·행운수(7·8)·쌍둥이수(33) 편중으로 당첨 시 상금 분할이 커집니다.</div>
      </div>
    </div>
  `;
}

function renderGapView(mode, btn) {
  if (btn) {
    btn.parentElement.querySelectorAll('button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  }
  const list = LottoEngine.analyzeGap(state.drawsList);
  let filtered;
  if (mode === 'overdue') filtered = list.filter(x => x.ratio >= 1.3).sort((a, b) => b.ratio - a.ratio).slice(0, 12);
  else if (mode === 'due') filtered = list.filter(x => x.ratio >= 0.8 && x.ratio < 1.3).sort((a, b) => Math.abs(1 - a.ratio) - Math.abs(1 - b.ratio)).slice(0, 12);
  else filtered = list.filter(x => x.curGap <= 2).sort((a, b) => a.curGap - b.curGap).slice(0, 12);

  const nums = filtered.map(x => x.n);
  document.getElementById('gapView').innerHTML = `
    <div class="btn-row" style="margin-bottom:12px">
      ${filtered.map(x => `<div class="card-sub" style="padding:8px 10px;text-align:center;min-width:74px">
        ${renderBall(x.n, true)}
        <div style="font-size:11px;font-family:var(--mono);margin-top:4px">${x.curGap}회 공백</div>
        <div style="font-size:10px;color:var(--text-muted)">${x.ratio}배</div>
      </div>`).join('')}
    </div>
    ${nums.length ? `<div class="btn-row">
      <button class="btn btn-secondary btn-sm" onclick="sendNumbersToGeneratorFixed([${nums.slice(0, 4).join(',')}])">상위 4개 고정수 적용</button>
      <button class="btn btn-ghost btn-sm" onclick="sendNumbersToWheel([${nums.slice(0, 10).join(',')}])">휠링 풀로 보내기</button>
    </div>` : ''}
  `;
}

function renderTrendView(win, btn) {
  if (btn) {
    btn.parentElement.querySelectorAll('button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  }
  const t = LottoEngine.analyzeTrend(state.drawsList, win);
  const renderRow = (arr, cls) => `<div class="btn-row" style="margin-bottom:12px">${arr.map(x => `<div style="text-align:center">${renderBall(x.n, true)}<div style="font-size:10px;font-family:var(--mono)" class="${cls}">${x.ratio}x</div></div>`).join('')}</div>`;
  document.getElementById('trendView').innerHTML = `
    <div style="font-size:12px;color:var(--text-sub);margin-bottom:6px">최근 ${t.window}회 강세 상위 10</div>
    ${renderRow(t.hot, 'text-ok')}
    <div style="font-size:12px;color:var(--text-sub);margin-bottom:6px">최근 ${t.window}회 약세 하위 10</div>
    ${renderRow(t.cold, 'text-danger')}
  `;
}

function renderLiftView() {
  const res = LottoEngine.analyzeAssociationLift(state.drawsList);
  const makeTable = (title, items, badgeCls) => `
    <div>
      <div class="card-title" style="font-size:13px;margin-bottom:10px">${title}</div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>번호 쌍</th><th class="num">동반 횟수</th><th class="num">출현율</th><th class="num">리프트(Lift)</th></tr></thead>
        <tbody>${items.map(x => `<tr>
          <td>${renderBall(x.a, true)}${renderBall(x.b, true)}</td>
          <td class="num">${x.count}회</td>
          <td class="num">${x.pct}%</td>
          <td class="num"><span class="badge ${badgeCls}">${x.lift}x</span></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
  `;
  document.getElementById('liftView').innerHTML =
    makeTable('양의 연관 상위 12쌍 (함께 출현 경향)', res.positive, 'badge-ok') +
    makeTable('음의 연관 하위 10쌍 (동반 출현 희소)', res.negative, 'badge-warn');
}

function renderStructuralView() {
  const s = LottoEngine.analyzeStructural(state.drawsList);
  const maxD = Math.max(...s.topDeltas.map(x => x.count), 1);
  const maxAC = Math.max(...s.acDist.map(x => x.count), 1);

  document.getElementById('deltaAcView').innerHTML = `
    <div style="font-size:12px;color:var(--text-sub);margin-bottom:8px">인접 간격(Δ) 상위 분포 (평균 Δ ${s.avgDelta})</div>
    ${s.topDeltas.slice(0, 8).map(d => `<div class="bar-row"><span class="bar-label">Δ = ${d.delta}</span><div class="bar-track"><div class="bar-fill" style="width:${(d.count / maxD * 100).toFixed(1)}%"></div></div><span class="bar-val">${d.count}회</span></div>`).join('')}
    <div class="divider"></div>
    <div style="font-size:12px;color:var(--text-sub);margin-bottom:8px">AC 복잡도 분포 (평균 ${s.avgAC}, 권장 7~10)</div>
    ${s.acDist.map(a => `<div class="bar-row"><span class="bar-label">AC ${a.ac}</span><div class="bar-track"><div class="bar-fill" style="width:${(a.count / maxAC * 100).toFixed(1)}%;background:${a.ac >= 7 && a.ac <= 10 ? 'var(--ok)' : 'var(--text-muted)'}"></div></div><span class="bar-val">${a.pct}%</span></div>`).join('')}
  `;

  document.getElementById('posDigitView').innerHTML = `
    <div style="font-size:12px;color:var(--text-sub);margin-bottom:8px">정렬 위치별 최다 출현 상위 5</div>
    ${s.positional.map((arr, idx) => `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
      <span class="badge">${idx + 1}번 자리</span>
      ${arr.map(x => renderBall(x.n, true)).join('')}
    </div>`).join('')}
    <div class="divider"></div>
    <div style="font-size:12px;color:var(--text-sub);margin-bottom:8px">끝자리(0~9) 분포</div>
    <div class="btn-row">${s.lastDigits.map(d => `<div class="card-sub" style="padding:6px 10px;text-align:center;min-width:56px"><div style="font-family:var(--mono);font-weight:700">끝${d.digit}</div><div style="font-size:11px;color:var(--text-sub)">${d.pct}%</div></div>`).join('')}</div>
  `;
}

// ─────────────────────────────────────────────
// 탭 6: 내 번호 추적기 & 데이터 동기화
// ─────────────────────────────────────────────
function quickSaveOne(numsStr, btn) {
  const nums = numsStr.split(' ').map(Number).sort((a, b) => a - b);
  const round = (state.context && state.context.latestDrawNo ? state.context.latestDrawNo : estimateLatestDraw()) + 1;
  const tickets = loadTickets();
  tickets.push({ round, nums, savedAt: new Date().toISOString(), result: null });
  saveTickets(tickets);
  renderTicketsView();
  if (btn) { btn.textContent = '저장됨'; btn.disabled = true; }
}

function bulkSaveGenerated(source) {
  const list = source === 'wheel'
    ? state.lastWheelTickets
    : state.lastGenGames.map(g => g.nums);
  if (!list || !list.length) { alert('먼저 번호를 생성하세요.'); return; }
  const round = (state.context && state.context.latestDrawNo ? state.context.latestDrawNo : estimateLatestDraw()) + 1;
  const tickets = loadTickets();
  const now = new Date().toISOString();
  list.forEach(nums => tickets.push({ round, nums: [...nums].sort((a, b) => a - b), savedAt: now, result: null }));
  saveTickets(tickets);
  renderTicketsView();
  alert(`제${round}회차에 ${list.length}게임이 저장되었습니다.`);
}

function saveManualTicket() {
  const r = Number(document.getElementById('saveRound').value);
  const nums = document.getElementById('saveNums').value.trim().split(/[\s,]+/).map(Number).filter(n => !isNaN(n));
  const msg = document.getElementById('ticketMsg');
  if (!r || r < 1 || nums.length !== 6 || new Set(nums).size !== 6 || nums.some(n => n < 1 || n > 45)) {
    msg.innerHTML = '<div class="notice notice-warn">회차와 서로 다른 1~45 번호 6개를 정확히 입력하세요.</div>';
    return;
  }
  const tickets = loadTickets();
  tickets.push({ round: r, nums: nums.sort((a, b) => a - b), savedAt: new Date().toISOString(), result: null });
  saveTickets(tickets);
  document.getElementById('saveNums').value = '';
  msg.innerHTML = '<div class="notice notice-ok">번호가 저장되었습니다.</div>';
  renderTicketsView();
}

function deleteTicket(idx) {
  const t = loadTickets();
  t.splice(idx, 1);
  saveTickets(t);
  renderTicketsView();
}

function clearAllTickets() {
  if (!confirm('저장된 모든 번호 기록을 삭제합니까?')) return;
  saveTickets([]);
  renderTicketsView();
}

async function fetchSingleFromApi(drwNo) {
  try {
    const r = await fetch(`https://smok95.github.io/lotto/results/${drwNo}.json`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const d = await r.json();
      if (d && d.draw_no && d.numbers) {
        return { drwNo: Number(d.draw_no), date: String(d.date).slice(0, 10), nums: d.numbers.map(Number).sort((a, b) => a - b), bonus: Number(d.bonus_no) };
      }
    }
  } catch {}
  return null;
}

async function checkAllTickets() {
  const tickets = loadTickets();
  if (!tickets.length) return;
  let mapDirty = false;

  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    let draw = state.drawsMap[t.round];
    if (!draw) {
      draw = await fetchSingleFromApi(t.round);
      if (draw) { state.drawsMap[draw.drwNo] = draw; mapDirty = true; }
    }
    if (draw) {
      const gr = LottoEngine.gradeTicket(t.nums, draw.nums, draw.bonus);
      const labels = { 1: '1등', 2: '2등', 3: '3등', 4: '4등', 5: '5등', 0: '낙첨' };
      const matches = t.nums.filter(n => draw.nums.includes(n)).length;
      tickets[i].result = { grade: labels[gr], rank: gr, matches, winNums: draw.nums, bonus: draw.bonus, winDate: draw.date };
    } else {
      tickets[i].result = { grade: '미추첨/조회불가', rank: -1, matches: 0, winNums: [] };
    }
  }
  if (mapDirty) {
    saveLocalDraws(state.drawsMap);
    rebuildStateFromMap(state.drawsMap);
    refreshAllViews();
  }
  saveTickets(tickets);
  renderTicketsView();
}

function setTicketFilter(mode) {
  state.ticketFilter = mode === 'win' ? 'win' : 'all';
  renderTicketsView();
}

function setReviewRound(roundVal) {
  state.reviewRound = Number(roundVal) || null;
  renderWeeklyReviewView(loadTickets());
}

function resolveTicketDrawInfo(t) {
  if (t.result && Array.isArray(t.result.winNums) && t.result.winNums.length === 6) {
    return {
      nums: t.result.winNums.map(Number),
      bonus: Number(t.result.bonus),
      date: t.result.winDate || (state.drawsMap[t.round] ? state.drawsMap[t.round].date : '')
    };
  }
  const d = state.drawsMap[t.round];
  if (d && Array.isArray(d.nums) && d.nums.length === 6) {
    return { nums: d.nums.map(Number), bonus: Number(d.bonus), date: d.date || '' };
  }
  return null;
}

function evaluateTicketDisplay(t) {
  const drawInfo = resolveTicketDrawInfo(t);
  if (!drawInfo) {
    return {
      checked: false,
      isWin: false,
      rank: -1,
      matches: 0,
      bonusHit: false,
      grade: t.result ? t.result.grade : '미확인',
      drawInfo: null
    };
  }
  const winSet = new Set(drawInfo.nums);
  const matches = t.nums.filter(n => winSet.has(Number(n))).length;
  const bonusHit = t.nums.some(n => Number(n) === drawInfo.bonus);
  const rank = LottoEngine.gradeTicket(t.nums, drawInfo.nums, drawInfo.bonus);
  const labels = { 1: '1등', 2: '2등', 3: '3등', 4: '4등', 5: '5등', 0: '낙첨' };
  return {
    checked: true,
    isWin: rank >= 1 && rank <= 5,
    rank,
    matches,
    bonusHit,
    grade: labels[rank] || '낙첨',
    drawInfo
  };
}

function renderTicketsView() {
  const tickets = loadTickets();
  const listEl = document.getElementById('ticketList');
  const sumEl = document.getElementById('ticketSummary');
  if (!listEl) return;

  if (!tickets.length) {
    sumEl.innerHTML = '';
    listEl.innerHTML = '<div class="notice">저장된 번호가 없습니다. 스마트 생성이나 축약 휠링에서 저장해 보세요.</div>';
    renderWeeklyReviewView([]);
    return;
  }

  const enriched = tickets.map((t, idx) => ({ t, idx, info: evaluateTicketDisplay(t) }));
  const checked = enriched.filter(x => x.info.checked);
  const wins = checked.filter(x => x.info.isWin);

  if (state.ticketFilter === 'win' && wins.length === 0) {
    state.ticketFilter = 'all';
  }

  sumEl.innerHTML = `<div class="ticket-summary-bar">
    <div class="btn-row">
      <span class="badge">총 ${tickets.length}게임 저장</span>
      <span class="badge badge-accent">확인 완료 ${checked.length}게임</span>
      <span class="badge badge-ok">당첨 ${wins.length}게임</span>
    </div>
    <div class="filter-pill-group">
      <button type="button" class="filter-pill ${state.ticketFilter === 'all' ? 'active' : ''}" onclick="setTicketFilter('all')">전체 보기 (${tickets.length})</button>
      <button type="button" class="filter-pill ${state.ticketFilter === 'win' ? 'active-ok' : ''}" onclick="setTicketFilter('win')">당첨만 보기 (${wins.length})</button>
    </div>
  </div>`;

  const visible = state.ticketFilter === 'win' ? enriched.filter(x => x.info.isWin) : enriched;
  if (!visible.length) {
    listEl.innerHTML = '<div class="notice">당첨된 게임이 없습니다. [전체 보기]로 전환해 모든 저장 번호를 확인하세요.</div>';
    renderWeeklyReviewView(tickets);
    return;
  }

  // 회차별 그룹화 (최신 회차 우선, 회차 내 당첨 게임 우선 정렬)
  const roundGroups = new Map();
  visible.forEach(item => {
    const r = Number(item.t.round) || 0;
    if (!roundGroups.has(r)) roundGroups.set(r, []);
    roundGroups.get(r).push(item);
  });

  const sortedRounds = [...roundGroups.keys()].sort((a, b) => b - a);
  const htmlBlocks = sortedRounds.map(round => {
    const items = roundGroups.get(round).sort((a, b) => {
      const ra = a.info.isWin ? a.info.rank : 99;
      const rb = b.info.isWin ? b.info.rank : 99;
      if (ra !== rb) return ra - rb;
      if (b.info.matches !== a.info.matches) return b.info.matches - a.info.matches;
      if (Number(b.info.bonusHit) !== Number(a.info.bonusHit)) return Number(b.info.bonusHit) - Number(a.info.bonusHit);
      return a.idx - b.idx;
    });

    const sampleDraw = items[0].info.drawInfo;
    const roundWinCount = items.filter(x => x.info.isWin).length;
    const headerHtml = sampleDraw
      ? `<div class="round-win-bar">
          <div class="round-win-label">
            <span>제${round}회 당첨번호</span>
            ${sampleDraw.date ? `<span class="card-meta">${sampleDraw.date}</span>` : ''}
            ${roundWinCount > 0 ? `<span class="badge badge-ok">당첨 ${roundWinCount}건</span>` : ''}
          </div>
          <div class="round-win-balls">
            ${sampleDraw.nums.map(n => renderBallXs(n, false)).join('')}
            <span style="font-size:11px;color:var(--text-muted);margin:0 3px">+</span>
            ${renderBallXs(sampleDraw.bonus, true)}
          </div>
        </div>`
      : `<div class="round-win-bar">
          <div class="round-win-label">
            <span>제${round}회</span>
            <span class="card-meta">미추첨 · 추첨 후 자동 대조</span>
          </div>
        </div>`;

    const rowsHtml = items.map(({ t, idx, info }) => {
      const badgeCls = info.isWin ? 'badge-ok' : (info.checked && info.matches >= 2 ? 'badge-accent' : '');
      const matchDetail = info.checked
        ? `${info.grade} (${info.matches}개${info.bonusHit ? '+B' : ''})`
        : info.grade;
      const ballsHtml = info.drawInfo
        ? renderBallsWithHits(t.nums, info.drawInfo.nums, info.drawInfo.bonus, true)
        : renderBalls(t.nums, true);
      return `<div class="combo-row ${info.isWin ? 'row-win' : ''}">
        <span class="combo-idx">제${t.round}회</span>
        <div class="combo-balls">${ballsHtml}</div>
        <div class="combo-metrics">
          <span class="badge ${badgeCls}">${matchDetail}</span>
          <button class="btn btn-ghost btn-sm" onclick="deleteTicket(${idx})">삭제</button>
        </div>
      </div>`;
    }).join('');

    return headerHtml + rowsHtml;
  });

  listEl.innerHTML = htmlBlocks.join('');
  renderWeeklyReviewView(tickets);
}

// ─────────────────────────────────────────────
// 주간 포트폴리오 복기 진단 & 다음 주 최적화 연동
// ─────────────────────────────────────────────
function analyzeWeeklyPortfolio(tickets, targetRound) {
  const games = tickets.filter(t => Number(t.round) === Number(targetRound));
  const n = games.length;
  const draw = resolveTicketDrawInfo({ round: targetRound, result: games[0] && games[0].result });
  const winSet = draw ? new Set(draw.nums) : new Set();

  const freq = new Array(46).fill(0);
  const zoneCounts = [0, 0, 0, 0, 0];
  let sumTotal = 0;
  let oddTotal = 0;
  let high32Total = 0;
  let evTotal = 0;
  let patTotal = 0;
  let winGames = 0;
  let totalMainHits = 0;
  let totalBonusHits = 0;

  games.forEach(g => {
    const nums = g.nums.map(Number);
    nums.forEach(num => {
      if (num >= 1 && num <= 45) freq[num]++;
      if (num <= 10) zoneCounts[0]++;
      else if (num <= 20) zoneCounts[1]++;
      else if (num <= 30) zoneCounts[2]++;
      else if (num <= 40) zoneCounts[3]++;
      else zoneCounts[4]++;
      if (num >= 32) high32Total++;
    });
    sumTotal += nums.reduce((a, b) => a + b, 0);
    oddTotal += nums.filter(x => x % 2 !== 0).length;

    const evRes = LottoEngine.evaluateCombo(nums, state.context);
    evTotal += evRes.evScore;
    patTotal += evRes.patternScore;

    if (draw) {
      const m = nums.filter(x => winSet.has(x)).length;
      const b = nums.includes(draw.bonus);
      const rk = LottoEngine.gradeTicket(nums, draw.nums, draw.bonus);
      totalMainHits += m;
      if (b) totalBonusHits++;
      if (rk >= 1 && rk <= 5) winGames++;
    }
  });

  let uniqueCount = 0;
  const uncovered = [];
  for (let num = 1; num <= 45; num++) {
    if (freq[num] > 0) uniqueCount++;
    else uncovered.push(num);
  }

  let pairCount = 0;
  let overlapSum = 0;
  let maxOverlap = 0;
  for (let i = 0; i < n; i++) {
    const sA = new Set(games[i].nums.map(Number));
    for (let j = i + 1; j < n; j++) {
      let ov = 0;
      games[j].nums.forEach(x => { if (sA.has(Number(x))) ov++; });
      overlapSum += ov;
      if (ov > maxOverlap) maxOverlap = ov;
      pairCount++;
    }
  }

  const repeatThreshold = Math.max(3, Math.ceil(n * 0.25));
  const overConcentrated = [];
  for (let num = 1; num <= 45; num++) {
    if (freq[num] >= repeatThreshold) {
      overConcentrated.push({
        num,
        count: freq[num],
        pct: Math.round((freq[num] / n) * 100),
        isHit: winSet.has(num)
      });
    }
  }
  overConcentrated.sort((a, b) => b.count - a.count || a.num - b.num);

  // 반복 번호가 임계치 미만이어도 2회 이상 중복된 상위 번호 집계
  const topRepeated = [];
  for (let num = 1; num <= 45; num++) {
    if (freq[num] >= 2) {
      topRepeated.push({ num, count: freq[num], pct: Math.round((freq[num] / n) * 100), isHit: winSet.has(num) });
    }
  }
  topRepeated.sort((a, b) => b.count - a.count || a.num - b.num);

  const totalBalls = Math.max(1, n * 6);
  const zonePcts = zoneCounts.map(c => Number(((c / totalBalls) * 100).toFixed(1)));
  const drawZones = [0, 0, 0, 0, 0];
  let drawSum = 0;
  let drawOdds = 0;
  let drawHigh32 = 0;
  if (draw) {
    draw.nums.forEach(num => {
      if (num <= 10) drawZones[0]++;
      else if (num <= 20) drawZones[1]++;
      else if (num <= 30) drawZones[2]++;
      else if (num <= 40) drawZones[3]++;
      else drawZones[4]++;
      drawSum += num;
      if (num % 2 !== 0) drawOdds++;
      if (num >= 32) drawHigh32++;
    });
  }

  return {
    round: Number(targetRound),
    gameCount: n,
    draw,
    uniqueCount,
    coveragePct: Number(((uniqueCount / 45) * 100).toFixed(1)),
    uncovered,
    avgOverlap: pairCount ? Number((overlapSum / pairCount).toFixed(2)) : 0,
    maxOverlap,
    avgEv: n ? Math.round(evTotal / n) : 0,
    avgPattern: n ? Math.round(patTotal / n) : 0,
    avgSum: n ? Number((sumTotal / n).toFixed(1)) : 0,
    avgOdds: n ? Number((oddTotal / n).toFixed(2)) : 0,
    high32Pct: Number(((high32Total / totalBalls) * 100).toFixed(1)),
    zoneCounts,
    zonePcts,
    drawZones,
    drawSum,
    drawOdds,
    drawHigh32Pct: draw ? Number(((drawHigh32 / 6) * 100).toFixed(1)) : 0,
    winGames,
    totalMainHits,
    totalBonusHits,
    avgHits: n ? Number((totalMainHits / n).toFixed(2)) : 0,
    overConcentrated,
    topRepeated: topRepeated.slice(0, 8),
    repeatThreshold
  };
}

function renderWeeklyReviewView(tickets) {
  const el = document.getElementById('weeklyReviewCard');
  if (!el) return;

  if (!tickets || !tickets.length) {
    el.innerHTML = `<div class="card-header">
      <div>
        <div class="card-title">주간 포트폴리오 복기 · 다음 주 최적화 진단</div>
        <div class="card-meta">저장된 번호가 쌓이면 회차별 45개 커버리지·중복도·군집회피(EV)를 자동 진단합니다.</div>
      </div>
    </div>
    <div class="notice">먼저 번호를 저장하거나 [스마트 생성]에서 포트폴리오를 생성·저장하면 주간 복기 진단이 활성화됩니다.</div>`;
    return;
  }

  const rounds = [...new Set(tickets.map(t => Number(t.round)).filter(Boolean))].sort((a, b) => b - a);
  if (!rounds.length) return;

  // 기본 대상: 가장 최근에 실제 당첨번호가 존재하는 회차, 없으면 최신 저장 회차
  if (!state.reviewRound || !rounds.includes(state.reviewRound)) {
    const latestChecked = rounds.find(r => Boolean(state.drawsMap[r]));
    state.reviewRound = latestChecked || rounds[0];
  }

  const m = analyzeWeeklyPortfolio(tickets, state.reviewRound);
  const covCls = m.coveragePct >= 75 ? 'text-ok' : (m.coveragePct >= 55 ? 'text-accent' : 'text-warn');
  const covVerdict = m.coveragePct >= 75 ? '분산 우수 (75% 이상)' : (m.coveragePct >= 55 ? '보통 (확장 여지 있음)' : '편중 주의 (커버리지 보강 필요)');
  const ovCls = m.avgOverlap <= 1.3 ? 'text-ok' : (m.avgOverlap <= 1.9 ? 'text-accent' : 'text-warn');
  const ovVerdict = m.gameCount <= 1 ? '단일 게임' : (m.avgOverlap <= 1.3 ? '중복 최소 (효율 우수)' : (m.avgOverlap <= 1.9 ? '적정 수준' : '중복 과다 (최대 중복 제한 권장)'));
  const evCls = m.avgEv >= 80 ? 'text-ok' : (m.avgEv >= 65 ? 'text-accent' : 'text-warn');
  const evVerdict = m.avgEv >= 80 ? '당첨 시 분할 회피 우수' : (m.avgEv >= 65 ? '보통 (생일·패턴 편중 일부 존재)' : '인기 패턴 비중 높음 (EV 개선 권장)');

  const zoneLabels = ['1~10', '11~20', '21~30', '31~40', '41~45'];
  const theoryZonePcts = [22.2, 22.2, 22.2, 22.2, 11.1];
  const weakZones = zoneLabels.filter((_, i) => m.zonePcts[i] < theoryZonePcts[i] * 0.55);

  const insights = [];
  if (m.overConcentrated.length > 0) {
    const topStr = m.overConcentrated.slice(0, 4).map(x => `${x.num}번(${x.count}회·${x.pct}%)`).join(', ');
    insights.push(`<li><strong>과집중 번호 감지:</strong> ${topStr}이 전체 ${m.gameCount}게임 중 높은 비중으로 반복되었습니다. 특정 번호 쏠림은 전체 45개 커버리지를 낮춰 체감 적중률(5·4등)을 떨어뜨립니다.</li>`);
  } else {
    insights.push(`<li><strong>번호 분산 양호:</strong> ${m.repeatThreshold}회 이상 과도하게 쏠린 번호가 없어 기본 분산 균형이 안정적입니다.</li>`);
  }

  if (m.coveragePct < 75 && m.gameCount >= 5) {
    insights.push(`<li><strong>커버리지 보강 여지:</strong> 현재 ${m.uniqueCount}/45개(${m.coveragePct}%)만 커버 중이며 ${m.uncovered.length}개 번호가 공백입니다. 다음 주 생성 시 <strong>게임 간 최대 중복 1~2개 제한</strong>을 적용하면 동일 예산으로 커버리지를 75~90%대까지 끌어올릴 수 있습니다.</li>`);
  }
  if (weakZones.length > 0) {
    insights.push(`<li><strong>구간 공백 감지:</strong> ${weakZones.join(', ')} 구간 비중이 이론 기대치 대비 절반 이하로 낮았습니다.</li>`);
  }
  if (m.avgEv < 80) {
    insights.push(`<li><strong>군집회피(EV) 개선 포인트:</strong> 평균 EV ${m.avgEv}점(32~45 고번호 비중 ${m.high32Pct}%)입니다. 32~45 구간을 31% 이상으로 유지하고 EV 80점+ 필터를 켜면 당첨 시 다수 분할 리스크를 낮출 수 있습니다.</li>`);
  } else {
    insights.push(`<li><strong>군집회피(EV) 우수:</strong> 평균 EV ${m.avgEv}점·평균 패턴 ${m.avgPattern}점으로 인기 조합 회피가 잘 유지되고 있습니다.</li>`);
  }

  const nextRecCount = [5, 10, 15, 20].reduce((prev, curr) => Math.abs(curr - m.gameCount) < Math.abs(prev - m.gameCount) ? curr : prev, 10);
  const roundOptions = rounds.map(r => {
    const cnt = tickets.filter(t => Number(t.round) === r).length;
    const hasDraw = Boolean(state.drawsMap[r]);
    return `<option value="${r}" ${r === m.round ? 'selected' : ''}>제${r}회 (${cnt}게임 · ${hasDraw ? '확정' : '미추첨'})</option>`;
  }).join('');

  const overChipsHtml = m.overConcentrated.length
    ? m.overConcentrated.map(x => `<span class="num-chip ${x.isHit ? 'hit' : 'warn'}">${x.num}번 · ${x.count}회 (${x.pct}%)${x.isHit ? ' ✓' : ''}</span>`).join('')
    : (m.topRepeated.length
      ? m.topRepeated.map(x => `<span class="num-chip ${x.isHit ? 'hit' : ''}">${x.num}번 · ${x.count}회${x.isHit ? ' ✓' : ''}</span>`).join('')
      : '<span class="card-meta">중복 출현 번호 없음 (완전 분산)</span>');

  const zoneRowsHtml = zoneLabels.map((lbl, i) => {
    const drawCell = m.draw ? `${m.drawZones[i]}개 (${Math.round((m.drawZones[i] / 6) * 100)}%)` : '-';
    const diff = Number((m.zonePcts[i] - theoryZonePcts[i]).toFixed(1));
    const diffStr = diff > 0 ? `+${diff}%p` : `${diff}%p`;
    return `<tr>
      <td>${lbl}</td>
      <td class="num">${m.zoneCounts[i]}개 (${m.zonePcts[i]}%)</td>
      <td class="num">${drawCell}</td>
      <td class="num">${theoryZonePcts[i]}% <span class="card-meta">(${diffStr})</span></td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <div class="card-header">
      <div>
        <div class="card-title">주간 포트폴리오 복기 · 다음 주 최적화 진단</div>
        <div class="card-meta">제${m.round}회 저장 ${m.gameCount}게임 vs 실제 당첨번호 구조 비교 · 45개 커버리지 &amp; 군집회피(EV) 정량 점검</div>
      </div>
      <div class="btn-row">
        <select id="reviewRoundSelect" class="select" style="width:auto;min-width:190px;padding:6px 28px 6px 10px;font-size:12px" onchange="setReviewRound(this.value)">
          ${roundOptions}
        </select>
        <button class="btn btn-primary btn-sm" onclick="applyWeeklyOptimizationToGenerator(${m.round}, false)">다음 주 커버리지·EV 최적화 생성</button>
      </div>
    </div>

    <div class="review-kpi-grid">
      <div class="review-kpi">
        <div class="review-kpi-label">45개 번호 풀 커버리지</div>
        <div class="review-kpi-val ${covCls}">${m.uniqueCount} / 45개 (${m.coveragePct}%)</div>
        <div class="review-kpi-sub">${covVerdict} · 미커버 ${m.uncovered.length}개</div>
      </div>
      <div class="review-kpi">
        <div class="review-kpi-label">게임 간 평균 중복도</div>
        <div class="review-kpi-val ${ovCls}">${m.avgOverlap}개 <span style="font-size:12px;color:var(--text-muted)">(최대 ${m.maxOverlap}개)</span></div>
        <div class="review-kpi-sub">${ovVerdict}</div>
      </div>
      <div class="review-kpi">
        <div class="review-kpi-label">포트폴리오 평균 EV · 패턴</div>
        <div class="review-kpi-val ${evCls}">EV ${m.avgEv}점 <span style="font-size:12px;color:var(--text-muted)">/ 패턴 ${m.avgPattern}점</span></div>
        <div class="review-kpi-sub">${evVerdict}</div>
      </div>
      <div class="review-kpi">
        <div class="review-kpi-label">제${m.round}회 적중 실적</div>
        <div class="review-kpi-val ${m.winGames > 0 ? 'text-ok' : ''}">${m.draw ? `당첨 ${m.winGames}건 / ${m.gameCount}게임` : '미추첨 대기'}</div>
        <div class="review-kpi-sub">${m.draw ? `본번호 ${m.totalMainHits}개·보너스 ${m.totalBonusHits}개 (평균 ${m.avgHits}개 vs 이론 0.80)` : '추첨 후 자동 대조됩니다'}</div>
      </div>
    </div>

    <div class="review-detail-grid">
      <div class="review-subbox">
        <div class="review-subbox-title">${m.overConcentrated.length ? `과집중 번호 (${m.repeatThreshold}회 이상 반복)` : '상위 반복 번호 현황'}</div>
        <div class="chip-list">${overChipsHtml}</div>
        <div class="divider" style="margin:12px 0"></div>
        <div class="review-subbox-title" style="margin-bottom:6px">미포함(공백) 번호 (${m.uncovered.length}개)</div>
        <div class="card-meta" style="line-height:1.65;font-family:var(--mono)">${m.uncovered.length ? m.uncovered.join(', ') : '없음 (45개 전체 커버 완료)'}</div>
      </div>

      <div class="review-subbox">
        <div class="review-subbox-title">실제 당첨번호 vs 내 저장번호 구조 비교</div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>항목 / 구간</th>
                <th class="num">내 저장번호</th>
                <th class="num">제${m.round}회 실제</th>
                <th class="num">이론·권장 기준</th>
              </tr>
            </thead>
            <tbody>
              ${zoneRowsHtml}
              <tr>
                <td>번호 합계 평균</td>
                <td class="num">${m.avgSum}</td>
                <td class="num">${m.draw ? m.drawSum : '-'}</td>
                <td class="num">100 ~ 175</td>
              </tr>
              <tr>
                <td>홀수 개수 평균</td>
                <td class="num">${m.avgOdds}개</td>
                <td class="num">${m.draw ? `${m.drawOdds}개` : '-'}</td>
                <td class="num">3.00개 (2~4)</td>
              </tr>
              <tr>
                <td>32~45 고번호 비중</td>
                <td class="num">${m.high32Pct}%</td>
                <td class="num">${m.draw ? `${m.drawHigh32Pct}%` : '-'}</td>
                <td class="num">31.1% 이상 (EV)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <ul class="review-insights">${insights.join('')}</ul>

    <div class="notice" style="margin-bottom:14px">
      <strong>수학적 기준 안내:</strong> 로또는 매 회차 독립 시행이므로 과거 당첨번호 분석만으로 1등 추첨 확률(1/8,145,060)을 높일 수는 없습니다. 대신 본 진단은 동일 예산에서 <strong>45개 번호 분산 커버리지(5·4등 체감 적중 안정화)</strong>와 <strong>군집회피 기대값(EV, 당첨 시 분할 최소화)</strong>을 극대화하는 포트폴리오 최적화에 집중합니다.
    </div>

    <div class="review-action-bar">
      <div class="card-meta">추천 생성 설정: 전략 <strong>EV 균형</strong> · ${nextRecCount}게임 · 최대 중복 <strong>${nextRecCount <= 10 ? 1 : 2}개</strong> · 최소 EV <strong>80점</strong> · 패턴 <strong>75점</strong></div>
      <div class="btn-row">
        ${m.overConcentrated.length ? `<button class="btn btn-secondary btn-sm" onclick="applyWeeklyOptimizationToGenerator(${m.round}, true)">과집중 ${Math.min(5, m.overConcentrated.length)}개 제외 후 최적화 생성</button>` : ''}
        <button class="btn btn-primary btn-sm" onclick="applyWeeklyOptimizationToGenerator(${m.round}, false)">다음 주 커버리지·EV 최적화 생성 (${nextRecCount}게임)</button>
      </div>
    </div>
  `;
}

function applyWeeklyOptimizationToGenerator(round, excludeOverConcentrated = false) {
  const tickets = loadTickets();
  const m = analyzeWeeklyPortfolio(tickets, round);
  const targetCount = [5, 10, 15, 20].reduce(
    (prev, curr) => Math.abs(curr - m.gameCount) < Math.abs(prev - m.gameCount) ? curr : prev,
    10
  );
  const maxOverlap = targetCount <= 10 ? 1 : 2;

  resetGenSelection();
  let excludedList = [];
  if (excludeOverConcentrated && m.overConcentrated.length) {
    excludedList = m.overConcentrated.slice(0, 5).map(x => x.num);
    excludedList.forEach(n => {
      state.genExcluded.add(n);
      const b = document.getElementById('gn' + n);
      if (b) b.className = 'num-btn excluded';
    });
    updateGenSelectionLabels();
  }

  document.getElementById('genStrategy').value = 'ev_balanced';
  document.getElementById('genCount').value = String(targetCount);
  document.getElementById('genMaxOverlap').value = String(maxOverlap);
  document.getElementById('genMinPattern').value = '75';
  document.getElementById('genMinEv').value = '80';
  document.getElementById('genAcMin').value = '7';
  document.getElementById('genExcludePast').checked = true;
  document.getElementById('genBalancedOE').checked = true;
  updateStrategyHelp();

  const exText = excludedList.length ? ` · 직전 과집중 번호(${excludedList.join(', ')}) 제외 적용` : '';
  state.genOptimizeBanner = `제${round}회 복기 진단 반영 완료 (직전 커버리지 ${m.coveragePct}% → 분산 최적화: EV 균형 · ${targetCount}게임 · 최대 중복 ${maxOverlap}개 · 최소 EV 80점${exText})`;

  switchTab(1);
  handleGeneratePortfolio(true);

  const area = document.getElementById('genResultArea');
  if (area) area.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function copySyncLink() {
  const tickets = loadTickets();
  if (!tickets.length) {
    alert('동기화할 저장 번호가 없습니다. 먼저 번호를 저장해 주세요.');
    return;
  }
  // 최근 50개 티켓을 압축 포맷(r:n1,n2,n3,n4,n5,n6)으로 URL 해시에 직렬화
  const compact = tickets.slice(-50).map(t => `${t.round}:${t.nums.join(',')}`).join(';');
  const baseUrl = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    ? 'https://roo2001.github.io/lotto/'
    : (location.origin + location.pathname);
  const url = `${baseUrl}#sync=${encodeURIComponent(compact)}`;

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(() => {
      alert(`휴대폰 동기화 링크가 복사되었습니다 (${Math.min(50, tickets.length)}게임 포함).\n카톡 '나에게 보내기'로 전송해 휴대폰에서 열면 번호가 자동 병합됩니다.`);
    }).catch(() => {
      prompt('아래 링크를 복사해 휴대폰에서 열어주세요:', url);
    });
  } else {
    prompt('아래 링크를 복사해 휴대폰에서 열어주세요:', url);
  }
}

function importFromSyncHash() {
  if (!location.hash || !location.hash.startsWith('#sync=')) return;
  try {
    const raw = decodeURIComponent(location.hash.slice(6));
    const items = raw.split(';').filter(Boolean);
    const tickets = loadTickets();
    const existingKeys = new Set(tickets.map(t => `${t.round}:${t.nums.join(',')}`));
    let added = 0;
    const now = new Date().toISOString();

    items.forEach(item => {
      const [rStr, nStr] = item.split(':');
      const round = Number(rStr);
      const nums = (nStr || '').split(',').map(Number).filter(n => n >= 1 && n <= 45).sort((a, b) => a - b);
      if (round >= 1 && nums.length === 6 && new Set(nums).size === 6) {
        const key = `${round}:${nums.join(',')}`;
        if (!existingKeys.has(key)) {
          tickets.push({ round, nums, savedAt: now, result: null });
          existingKeys.add(key);
          added++;
        }
      }
    });

    if (added > 0) {
      saveTickets(tickets);
      showAutoWinBanner(`휴대폰 동기화 완료: ${added}개 저장 번호가 이 기기에 자동 병합되었습니다.`, 'notice-ok');
    }
    history.replaceState(null, '', location.pathname + location.search);
  } catch (e) {
    console.warn('sync hash parse failed', e);
  }
}

function showAutoWinBanner(html, cls = 'notice-ok') {
  const el = document.getElementById('autoWinBanner');
  if (!el) return;
  el.style.display = 'block';
  el.innerHTML = `<div class="notice ${cls}" style="display:flex;justify-content:space-between;align-items:center;gap:12px">
    <span>${html}</span>
    <button class="btn btn-ghost btn-sm" onclick="document.getElementById('autoWinBanner').style.display='none'">닫기</button>
  </div>`;
}

// 앱 시작 시 이미 추첨이 끝난 미확인 티켓을 자동 채점
function autoCheckPendingTickets() {
  const tickets = loadTickets();
  if (!tickets.length) return;
  const labels = { 1: '1등', 2: '2등', 3: '3등', 4: '4등', 5: '5등', 0: '낙첨' };
  let newlyChecked = 0;
  let winList = [];

  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    const draw = state.drawsMap[t.round];
    if (!draw) continue;
    if (!t.result || !t.result.winNums || t.result.winNums.length !== 6) {
      const gr = LottoEngine.gradeTicket(t.nums, draw.nums, draw.bonus);
      const matches = t.nums.filter(n => draw.nums.includes(n)).length;
      tickets[i].result = { grade: labels[gr], rank: gr, matches, winNums: draw.nums, bonus: draw.bonus, winDate: draw.date };
      newlyChecked++;
      if (gr > 0) winList.push(`제${t.round}회 ${labels[gr]}`);
    }
  }

  if (newlyChecked > 0) {
    saveTickets(tickets);
    renderTicketsView();
    if (winList.length > 0) {
      showAutoWinBanner(`<strong>자동 당첨 확인 완료:</strong> 신규 채점 ${newlyChecked}게임 중 <strong>${winList.join(', ')}</strong> 당첨이 확인되었습니다.`, 'notice-ok');
    } else {
      showAutoWinBanner(`<strong>자동 당첨 확인 완료:</strong> 추첨 종료된 ${newlyChecked}게임을 자동 채점했습니다 (결과는 [내 번호 · 데이터] 탭에서 확인).`, 'notice');
    }
  }
}

function exportTicketsJson() {
  const data = { exportedAt: new Date().toISOString(), tickets: loadTickets() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lottopro_tickets_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}

function importTicketsJson(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const arr = Array.isArray(parsed) ? parsed : parsed.tickets;
      if (!Array.isArray(arr)) throw new Error('형식 오류');
      saveTickets(arr);
      renderTicketsView();
      alert(`${arr.length}개 기록을 복원했습니다.`);
    } catch {
      alert('유효한 JSON 백업 파일이 아닙니다.');
    }
  };
  reader.readAsText(file);
}

async function syncLatestFromApi() {
  const btn = document.getElementById('btnSyncLatest');
  const log = document.getElementById('syncLogMsg');
  if (btn) { btn.disabled = true; btn.textContent = '동기화 중...'; }
  setSyncStatus('loading', '최신 회차 확인 중...');

  let added = 0;
  // 1차: 서버(GitHub Pages / 로컬)의 최신 draws.json을 캐시 무시하고 재조회
  try {
    const res = await fetch('./draws.json?t=' + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      Object.entries(json.draws || {}).forEach(([k, v]) => {
        const numK = Number(k);
        if (v && v.nums && v.nums.length === 6) {
          if (!state.drawsMap[numK]) added++;
          state.drawsMap[numK] = v;
        }
      });
    }
  } catch (e) {
    console.warn('draws.json refresh failed', e);
  }

  // 2차: 여전히 미반영 회차가 있으면 외부 API 폴백 시도
  const est = estimateLatestDraw();
  const curMax = Math.max(0, ...Object.keys(state.drawsMap).map(Number));
  for (let drwNo = curMax + 1; drwNo <= est; drwNo++) {
    const rec = await fetchSingleFromApi(drwNo);
    if (!rec) break;
    state.drawsMap[rec.drwNo] = rec;
    added++;
  }

  if (added > 0) {
    saveLocalDraws(state.drawsMap);
    saveMeta({ lastUpdated: new Date().toISOString(), latestDraw: Math.max(...Object.keys(state.drawsMap).map(Number)) });
    rebuildStateFromMap(state.drawsMap);
    refreshAllViews();
    autoCheckPendingTickets();
    setSyncStatus('live', `${added}회차 추가 완료 (총 ${state.drawsList.length}회)`);
    if (log) log.innerHTML = `<div class="notice notice-ok">${added}개 최신 회차를 추가했습니다 (최신 제${state.context.latestDrawNo}회).</div>`;
  } else {
    setSyncStatus('live', `최신 상태 (제${state.context ? state.context.latestDrawNo : 0}회)`);
    if (log) log.innerHTML = '<div class="notice">이미 최신 회차까지 반영되어 있습니다.</div>';
  }
  if (btn) { btn.disabled = false; btn.textContent = '최신 회차 동기화'; }
}

function addManualDraw() {
  const raw = document.getElementById('manualDrawInput').value.trim();
  const msg = document.getElementById('manualDrawMsg');
  const parts = raw.split(/[\s,]+/).map(Number);
  if (parts.length < 7 || parts.some(isNaN)) {
    msg.innerHTML = '<div class="notice notice-warn">회차와 번호 6개(+보너스)를 공백으로 구분해 입력하세요.</div>';
    return;
  }
  const [drwNo, ...rest] = parts;
  const nums = rest.slice(0, 6).sort((a, b) => a - b);
  const bonus = rest[6] || 0;
  if (new Set(nums).size !== 6 || nums.some(n => n < 1 || n > 45)) {
    msg.innerHTML = '<div class="notice notice-warn">1~45 사이의 서로 다른 6개 번호를 입력하세요.</div>';
    return;
  }
  state.drawsMap[drwNo] = { drwNo, date: '수동입력', nums, bonus };
  saveLocalDraws(state.drawsMap);
  rebuildStateFromMap(state.drawsMap);
  refreshAllViews();
  document.getElementById('manualDrawInput').value = '';
  msg.innerHTML = `<div class="notice notice-ok">제${drwNo}회차 데이터를 저장했습니다.</div>`;
}

function resetLocalCache() {
  if (!confirm('로컬 추가 캐시를 초기화하고 draws.json 원본을 다시 로드합니까?')) return;
  localStorage.removeItem(STORE_KEY);
  localStorage.removeItem(META_KEY);
  reloadDrawsJson();
}

function renderDataPanel() {
  const box = document.getElementById('dataStatusBox');
  const recent = document.getElementById('recentDrawsBox');
  const latest = state.drawsList[state.drawsList.length - 1];
  const first = state.drawsList[0];
  const meta = loadMeta();

  if (box) {
    box.innerHTML = `
      <div class="kv-row"><span>실측 분석 범위</span><span class="kv-val">${first ? `제${first.drwNo}회 ~ 제${latest.drwNo}회` : '없음'}</span></div>
      <div class="kv-row"><span>누적 실측 회차 수</span><span class="kv-val text-accent">${state.drawsList.length.toLocaleString()}회차 (중복 제거 SSOT)</span></div>
      <div class="kv-row"><span>최근 동기화 시각</span><span class="kv-val">${meta.lastUpdated ? new Date(meta.lastUpdated).toLocaleString('ko-KR') : 'draws.json 기본 로드'}</span></div>
    `;
  }
  if (recent) {
    const last10 = state.drawsList.slice(-10).reverse();
    recent.innerHTML = last10.map(d => `
      <div class="combo-row">
        <span class="combo-idx">제${d.drwNo}회</span>
        <div class="combo-balls">${renderBalls(d.nums, true)} <span style="font-size:11px;color:var(--text-muted);margin:0 4px">+</span> ${renderBall(d.bonus, true)}</div>
        <span class="card-meta" style="margin-left:auto">${d.date}</span>
      </div>
    `).join('');
  }
}

function renderLatestDrawBriefing() {
  const el = document.getElementById('latestDrawBriefCard');
  if (!el || !state.drawsList.length || !LottoEngine.analyzeLatestDrawForNext) return;
  const b = LottoEngine.analyzeLatestDrawForNext(state.drawsList, state.context);
  if (!b) return;

  const badgeCls = b.crowdingLevel === 'ok' ? 'badge-ok' : (b.crowdingLevel === 'warn' ? 'badge-warn' : 'badge-accent');
  const w1Text = b.w1 != null
    ? `${b.w1}명${b.m1 != null ? ` (수동 ${b.m1}명)` : ''}`
    : '미집계';
  const p1Text = b.p1 != null ? `${(b.p1 / 1e8).toFixed(1)}억` : '-';
  const crowdText = b.crowdingRatio != null
    ? `${b.crowdingRatio}배 (기대 ${b.expectedW1}명 대비)`
    : '-';
  const blueHtml = b.topBlue.map(x => renderBall(x.n, true)).join('');
  const maxCarryEl = document.getElementById('genMaxCarryover');
  const maxCarryVal = maxCarryEl ? Number(maxCarryEl.value) : 2;
  const carryLabel = maxCarryVal >= 6 ? '제한 없음' : `최대 ${maxCarryVal}개 이하 차단`;

  el.innerHTML = `
    <div class="card-header">
      <div>
        <div class="card-title">직전 제${b.latestDrawNo}회 실측 진단 → 제${b.nextDrawNo}회 생성 자동 반영</div>
        <div class="card-meta">${b.date} 추첨 결과 및 실측 ${b.empiricalCount.toLocaleString()}회차 몰림 모델이 다음 주 생성 엔진에 즉시 적용됩니다.</div>
      </div>
      <span class="badge ${badgeCls}">${b.crowdingLabel}</span>
    </div>

    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;padding:10px 12px;background:rgba(255,255,255,0.025);border:1px solid var(--border);border-radius:8px">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span style="font-size:12px;color:var(--text-muted);font-weight:600">제${b.latestDrawNo}회</span>
        ${renderBalls(b.nums, true)}
        <span style="font-size:11px;color:var(--text-muted)">+</span>
        ${renderBall(b.bonus, true)}
      </div>
      <div style="font-size:12px;color:var(--text-sub)">${b.summaryNote}</div>
    </div>

    <div class="grid-4" style="margin-bottom:12px">
      <div class="stat-box">
        <div class="stat-label">합계 · 31초과</div>
        <div class="stat-value" style="font-size:16px">${b.sum} · ${b.over31}개</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">1등 당첨자 · 당첨금</div>
        <div class="stat-value" style="font-size:15px">${w1Text} / ${p1Text}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">1등 몰림배수</div>
        <div class="stat-value" style="font-size:15px">${crowdText}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">이월수 제어 (전 전략)</div>
        <div class="stat-value text-ok" style="font-size:15px">${carryLabel}</div>
      </div>
    </div>

    <div class="notice" style="margin-bottom:12px">
      <div style="font-weight:600;margin-bottom:6px">제${b.nextDrawNo}회 생성 시 자동 반영 중인 3가지 기준</div>
      <ul style="margin:0 0 8px 18px;padding:0;line-height:1.7;font-size:12.5px">
        <li><strong>직전 주 모방 몰림 차단:</strong> 제${b.latestDrawNo}회 번호(${b.nums.join(', ')})가 한 게임에 과다 이월되지 않도록 0-Overlap·블루오션 EV 포함 전 전략에 <strong>${carryLabel}</strong> 적용</li>
        <li><strong>최신 실측 몰림 회귀 반영:</strong> 제1~${b.latestDrawNo}회 누적 데이터 기반 저몰림(블루오션) TOP 8 번호 우선 가중</li>
        <li><strong>과거 1등 중복 차단:</strong> 제${b.latestDrawNo}회 포함 역대 ${state.drawsList.length.toLocaleString()}개 1등 조합과 동일·5개 일치 자동 제외</li>
      </ul>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px">
        <span style="font-size:11.5px;color:var(--text-muted);font-weight:600">최신 블루오션 TOP 8:</span>
        ${blueHtml}
      </div>
    </div>

    <div class="btn-row">
      <button class="btn btn-primary btn-sm" onclick="applyMathPreset('disjoint5')">제${b.nextDrawNo}회 0-Overlap 5게임 바로 생성</button>
      <button class="btn btn-secondary btn-sm" onclick="applyMathPreset('blueocean')">제${b.nextDrawNo}회 순수 블루오션 EV 생성</button>
    </div>
  `;
}

function refreshAllViews() {
  renderFairnessView(0);
  renderHotColdView('hot');
  renderLatestDrawBriefing();
  renderDeepAnalytics();
  renderTicketsView();
  renderDataPanel();
}

async function reloadDrawsJson() {
  setSyncStatus('loading', '전체 실측 draws.json 로드 중...');
  const merged = {};
  try {
    const res = await fetch('./draws.json?t=' + Date.now());
    if (res.ok) {
      const json = await res.json();
      Object.entries(json.draws || {}).forEach(([k, v]) => { merged[Number(k)] = v; });
    }
  } catch (e) {
    console.warn('draws.json load error', e);
  }
  // 로컬에 더 최신 회차나 수동 입력이 있으면 보존
  const local = loadLocalDraws();
  Object.entries(local).forEach(([k, v]) => {
    const numK = Number(k);
    if (!merged[numK] && v && v.nums && v.nums.length === 6) merged[numK] = v;
  });

  if (Object.keys(merged).length > 0) {
    saveLocalDraws(merged);
    rebuildStateFromMap(merged);
    const latest = state.drawsList[state.drawsList.length - 1];
    setSyncStatus('live', `실측 ${state.drawsList.length}회차 (최신 제${latest.drwNo}회)`);
  } else {
    setSyncStatus('err', '데이터 로드 실패');
  }
  refreshAllViews();
  autoCheckPendingTickets();
}

// ─────────────────────────────────────────────
// 초기화
// ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('#mainTabs .tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(Number(btn.dataset.tab)));
  });
  initGenGrid();
  updateStrategyHelp();
  initWheelGrid();
  initValidatorGrid();
  updateWheelInfo();
  importFromSyncHash();
  reloadDrawsJson();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

