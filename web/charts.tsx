const { useState } = React;

// 互動式 K 線：滾輪縮放（以游標所在 K 棒為中心）、拖曳平移、兩指縮放、範圍按鈕、全螢幕放大
const RANGE_PRESETS = [
  ['1M', 22],
  ['3M', 66],
  ['6M', 130],
  ['1Y', 250],
  ['全部', Infinity],
] as [string, number][];
const MIN_VISIBLE = 10;

const SIGNAL_LS_KEY = 'ta_show_signals_v1';
const readShowSignals = () => {
  try {
    return localStorage.getItem(SIGNAL_LS_KEY) !== '0'; // 預設顯示
  } catch {
    return true;
  }
};

// 訊號規則：kline＝K 線收盤規則（頭底趨勢＋前一天高低點）；breakout＝20 日突破＋MACD
const SIGNAL_SET_LS_KEY = 'ta_signal_set_v1';
const readSignalSet = () => {
  try {
    return localStorage.getItem(SIGNAL_SET_LS_KEY) === 'breakout' ? 'breakout' : 'kline';
  } catch {
    return 'kline';
  }
};
const SIGNAL_SET_TIP = {
  kline:
    'K 線收盤規則：頭頭高、底底高是多頭。底不破前低、收盤突破前一個頭＝多頭確認（多）；之後收盤跌破前一天低點＝出場（出）。空頭相反：收盤跌破前一個底＝空頭確認（空），收盤突破前一天高點＝回補（補）。高檔爆量的長上影線、長紅、長黑會標「!」提醒轉弱。虛線標出反轉型態（雙頂底、頭肩、楔形），收盤突破頸線或邊線才算確認。只看收盤價，盤中跌破不算。歷史統計沒有明顯優勢（見說明頁），僅供參考，不是投資建議。',
  breakout:
    '20 日突破：收盤突破近 20 日高點＋MACD 金叉或紅柱放大＝買；跌破近 20 日低點＋死叉或綠柱放大＝賣。歷史統計相對隨機進場優勢很小（見說明頁 K 線怎麼看），僅供參考，不是投資建議。',
};
const SIGNAL_CHAR = { 多頭確認: '多', 出場: '出', 空頭確認: '空', 回補: '補' };
const signalTitle = (sg) => sg.label || (sg.type === 'buy' ? '買進訊號' : '賣出訊號');
const signalColor = (sg) => (sg.type === 'warn' ? 'var(--ch-amber2)' : sg.type === 'buy' ? 'var(--up)' : 'var(--down)');

// 一個訊號標記：買在 K 棒下方（▲）、賣與轉弱在上方（▼／!）；有 label 的規則會多標一個字
function SignalMark({ sg, cx, yLow, yHigh, r, top, bottom }: { sg: any; cx: number; yLow: number; yHigh: number; r: number; top: number; bottom: number }) {
  const buy = sg.type === 'buy';
  const col = signalColor(sg);
  const baseY = buy ? Math.min(yLow + r + 3, bottom - 2) : Math.max(yHigh - r - 3, top + 2);
  const pts = buy
    ? `${cx},${baseY - r} ${cx - r},${baseY + r * 0.8} ${cx + r},${baseY + r * 0.8}`
    : `${cx},${baseY + r} ${cx - r},${baseY - r * 0.8} ${cx + r},${baseY - r * 0.8}`;
  const ch = sg.type === 'warn' ? '!' : SIGNAL_CHAR[sg.label];
  return (
    <g pointerEvents="none">
      <polygon
        points={pts}
        fill={sg.confirmed && sg.type !== 'warn' ? col : 'none'}
        stroke={col}
        strokeWidth="1.4"
        strokeDasharray={sg.confirmed ? undefined : '2 2'}
      >
        <title>
          {signalTitle(sg)}：{sg.reason}
        </title>
      </polygon>
      {ch && (
        <text x={cx} y={buy ? baseY + r + 10 : baseY - r - 3} textAnchor="middle" fontSize="9.5" fontWeight="700" fill={col}>
          {ch}
        </text>
      )}
    </g>
  );
}

// 反轉型態（後端 chart_patterns）：頸線／楔形邊線畫虛線，型態名稱標在線的結尾；看空用跌色、看多用漲色。
// xOf(date) 回傳該日 K 棒中心的 x（不在資料裡回傳 null）；確認前（形成中）的線比較淡。滑到名稱上看判斷依據
function PatternOverlay({ patterns, xOf, toY, top, bottom }: { patterns: any[]; xOf: (d: string) => number | null; toY: (p: number) => number; top: number; bottom: number }) {
  return (
    <g>
      {(patterns || []).map((p) => {
        const col = p.bias === 'bear' ? 'var(--down)' : 'var(--up)';
        const forming = p.status !== 'confirmed';
        const segs = (p.lines || [])
          .map((ln) => ({ ln, x1: xOf(ln.from.date), x2: xOf(ln.to.date) }))
          .filter((s) => s.x1 != null && s.x2 != null);
        if (!segs.length) return null;
        const main = segs[0];
        const bear = p.bias === 'bear';
        const ly = Math.min(Math.max(toY(main.ln.to.price) + (bear ? 12 : -5), top + 9), bottom - 3);
        const short = String(p.name || '').replace(/（.*）/, '');
        return (
          // 起點可能被裁到畫面第一根而相同，所以 key 另外帶上結束日（確認那根或形成中）與頸線起點價
          <g key={`${p.type}-${p.break?.date || 'forming'}-${main.ln.from.date}-${main.ln.from.price}`} opacity={forming ? 0.6 : 0.95}>
            {segs.map((s) => (
              <line
                key={s.ln.role}
                x1={s.x1}
                y1={toY(s.ln.from.price)}
                x2={s.x2}
                y2={toY(s.ln.to.price)}
                stroke={col}
                strokeWidth="1.3"
                strokeDasharray={s.ln.role === 'neckline' ? '5 3' : '2 3'}
                pointerEvents="none"
              />
            ))}
            <text x={main.x2} y={ly} textAnchor="end" fontSize="9.5" fontWeight="600" fill={col}>
              {short}
              {forming ? '（形成中）' : ''}
              {p.confirmed === false ? '?' : ''}
              <title>{`${p.reason}${p.confirmed === false ? '（盤中，收盤後可能改變）' : ''}。型態只是線索，歷史統計沒有明顯優勢，僅供參考。`}</title>
            </text>
          </g>
        );
      })}
    </g>
  );
}

const BB_LS_KEY = 'ta_show_bollinger_v1';
const readShowBB = () => {
  try {
    return localStorage.getItem(BB_LS_KEY) === '1'; // 預設關閉，需要時再開
  } catch {
    return false;
  }
};

// signals：[{date, type: 'buy'|'sell', reason, confirmed}]，由後端依固定規則算出，只在 K 線上標記
// klineRules：{signals, pivots, big_volume, trend_label}，K 線收盤規則的結果（後端沒給時只能用 20 日突破）
function CandlestickChart({
  bars: allBars,
  supports,
  resistances,
  signals = [],
  signalsError = null,
  klineRules = null,
  klineError = null,
  hideSignals = false,
  barCount = 60,
  unit = '日',
}: {
  bars: any;
  hideSignals?: boolean;
  supports?: any;
  resistances?: any;
  signals?: any[];
  signalsError?: string | null;
  klineRules?: any;
  klineError?: string | null;
  barCount?: number;
  unit?: string;
}) {
  const { useRef, useEffect } = React;
  const total = allBars?.length || 0;
  // view：顯示幾根（count）與最右邊離最新差幾根（offset，0＝貼齊最新）
  const [view, setView] = useState({ count: barCount, offset: 0 });
  const [hoverIdx, setHoverIdx] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [showSignalsPref, setShowSignals] = useState(readShowSignals);
  const showSignals = showSignalsPref && !hideSignals; // 分 K 不標訊號（歷史統計只驗證過日 K）
  const [signalSetPref, setSignalSet] = useState(readSignalSet);
  const signalSet = klineRules ? signalSetPref : 'breakout'; // 舊版後端沒有 K 線收盤規則
  const useKline = showSignals && signalSet === 'kline';
  const [showBB, setShowBB] = useState(readShowBB);
  const svgRef = useRef(null);
  const clipId = `kc-${React.useId().replace(/:/g, '')}`;
  const drag = useRef(null);
  const pointers = useRef(new Map());

  const clamp = (v) => {
    const count = Math.max(Math.min(MIN_VISIBLE, total), Math.min(total, Math.round(v.count)));
    const offset = Math.max(0, Math.min(total - count, Math.round(v.offset)));
    return { count, offset };
  };
  const cur = clamp(view);
  const end = total - cur.offset;
  const start = end - cur.count;
  const bars = total ? allBars.slice(start, end) : [];

  const width = 780;
  const height = expanded ? 560 : 340;
  const padLeft = 56;
  const padRight = 60;
  const padTop = 18;
  const volH = expanded ? 90 : 58;
  const priceH = height - padTop - volH - 22 - 22;
  const volTop = padTop + priceH + 22;
  const plotW = width - padLeft - padRight;
  const stepX = plotW / Math.max(bars.length, 1);

  // 視窗座標 → 第幾根（相對可見範圍）
  const idxAt = (clientX) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return null;
    const x = ((clientX - r.left) / r.width) * width;
    if (x < padLeft || x > width - padRight) return null;
    return Math.max(0, Math.min(bars.length - 1, Math.floor((x - padLeft) / stepX)));
  };
  const zoomAt = (factor: number, clientX?: number) => {
    setView((v) => {
      const c = clamp(v);
      const anchor = clientX != null ? idxAt(clientX) : null;
      const frac = anchor != null ? (anchor + 0.5) / c.count : 1; // 游標在可見範圍的比例
      const count = Math.max(MIN_VISIBLE, Math.min(total, c.count * factor));
      // 讓游標下那根 K 棒維持在同一個位置
      const rightIdx = total - c.offset; // 不含
      const anchorAbs = rightIdx - c.count + frac * c.count;
      const newRight = anchorAbs + (1 - frac) * count;
      return clamp({ count, offset: total - newRight });
    });
  };

  // 滾輪需要 passive:false 才能阻止頁面捲動
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (e) => e.key === 'Escape' && setExpanded(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const onPointerDown = (e) => {
    pointers.current.set(e.pointerId, e.clientX);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 1) drag.current = { x: e.clientX, offset: cur.offset };
    else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { pinch: Math.abs(a - b) || 1, count: cur.count, center: (a + b) / 2 };
    }
  };
  const onPointerMove = (e) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, e.clientX);
    const d = drag.current;
    if (d && pointers.current.size === 2 && d.pinch) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.abs(a - b) || 1;
      setView((v) => ({ ...clamp(v), count: d.count * (d.pinch / dist) }));
      return;
    }
    if (d && pointers.current.size === 1 && d.offset != null) {
      const r = svgRef.current.getBoundingClientRect();
      const barsMoved = (((e.clientX - d.x) / r.width) * width) / stepX;
      setView((v) => clamp({ count: v.count, offset: d.offset + barsMoved }));
      return;
    }
    setHoverIdx(idxAt(e.clientX));
  };
  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) drag.current = null;
  };

  if (!total) return null;

  const activeIdx = hoverIdx !== null && hoverIdx < bars.length ? hoverIdx : bars.length - 1;
  const activeBar = bars[activeIdx];
  const sigByDate = new Map<string, any>();
  if (showSignals) for (const sg of (useKline ? klineRules.signals : signals) || []) sigByDate.set(sg.date, sg);
  const pivotByDate = new Map<string, any>();
  if (useKline) for (const pv of klineRules.pivots || []) pivotByDate.set(pv.date, pv);
  const bigVol = new Set<string>(useKline ? klineRules.big_volume || [] : []);
  // 型態的線用全部 K 棒的位置換算 x（線的端點可能在目前畫面外，靠 clipPath 裁掉）
  const dateIdx = new Map<string, number>(useKline ? allBars.map((b, i) => [b.date, i]) : []);
  // 盤中最後一根的大量用的是還沒收齊的累計量，收盤後才確定
  const bigVolPending = new Set<string>(useKline ? klineRules.big_volume_pending || [] : []);
  const shownError = useKline ? klineError : signalsError;
  const activeSignal = sigByDate.get(activeBar.date);
  const isActiveUp = activeBar.close >= activeBar.open;

  const allPrices = [];
  let maxVol = 1;
  for (const b of bars) {
    allPrices.push(b.high, b.low);
    if (b.ma5) allPrices.push(b.ma5);
    if (b.ma20) allPrices.push(b.ma20);
    if (b.ma60) allPrices.push(b.ma60);
    if (showBB && b.bb_upper != null && b.bb_lower != null) allPrices.push(b.bb_upper, b.bb_lower);
    if (b.volume > maxVol) maxVol = b.volume;
  }
  const minRaw = Math.min(...allPrices);
  const maxRaw = Math.max(...allPrices);
  // 支撐壓力只在可見價格附近時才納入縮放範圍（太遠的會把 K 棒壓扁）
  const near = (p) => p >= minRaw * 0.9 && p <= maxRaw * 1.1;
  const levelsS = (supports || []).filter(near);
  const levelsR = (resistances || []).filter(near);
  for (const v of [...levelsS, ...levelsR]) allPrices.push(v);

  const minP = Math.min(...allPrices) * 0.992;
  const maxP = Math.max(...allPrices) * 1.008;
  const range = Math.max(maxP - minP, 0.01);
  const toY = (price) => padTop + priceH - ((price - minP) / range) * priceH;
  const toVolY = (vol) => volTop + volH - (vol / maxVol) * volH;
  const line = (key) =>
    bars
      .map((b, idx) => (b[key] ? `${padLeft + idx * stepX + stepX / 2},${toY(b[key])}` : null))
      .filter(Boolean)
      .join(' ');
  const ma5Points = line('ma5');
  const ma20Points = line('ma20');
  const ma60Points = line('ma60');
  // 布林通道：上下軌＝MA20 ± 2 個標準差；畫成淡色帶狀範圍＋兩條虛線
  const bbBars = showBB
    ? bars.map((b, idx) => ({ b, idx })).filter(({ b }) => b.bb_upper != null && b.bb_lower != null)
    : [];
  const bbX = (idx) => padLeft + idx * stepX + stepX / 2;
  const bbUpper = bbBars.map(({ b, idx }) => `${bbX(idx)},${toY(b.bb_upper)}`);
  const bbLower = bbBars.map(({ b, idx }) => `${bbX(idx)},${toY(b.bb_lower)}`);
  const bbBand = [...bbUpper, ...[...bbLower].reverse()].join(' ');
  const hasMa60 = ma60Points.length > 0 || bars.some((b) => b.ma60 != null);
  const decimals = maxP < 50 ? 2 : 1;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    val: (minP + range * t).toFixed(decimals),
    y: padTop + priceH * (1 - t),
  }));
  const hoverCx = padLeft + activeIdx * stepX + stepX / 2;
  const hoverCy = toY(activeBar.close);
  const candleW = Math.max(stepX * 0.6, 0.8);
  const labelEvery = Math.max(Math.floor(bars.length / 6), 1);
  const atLatest = cur.offset === 0;

  const btn = 'px-2 py-0.5 text-[11px] font-mono rounded-md transition cursor-pointer';
  const chart = (
    <div
      className={`bg-slate-950/95 border border-slate-800 rounded-xl p-4 space-y-3 ${
        expanded ? 'fixed inset-2 md:inset-6 z-50 overflow-auto shadow-2xl' : ''
      }`}
    >
      {/* 頂部工具列：範圍、縮放、放大 + 圖例 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-300">互動式還權 K 線與成交量副圖</span>
          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            {RANGE_PRESETS.map(([label, n]) => {
              const count = Math.min(
                total,
                n === Infinity ? total : unit === '週' ? Math.ceil(n / 5) : n,
              );
              return (
                <button
                  type="button"
                  key={label}
                  onClick={() => setView({ count, offset: 0 })}
                  className={`${btn} ${
                    cur.count === count && atLatest
                      ? 'bg-sky-600 text-white font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            <button
              type="button"
              aria-label="放大（顯示較少 K 棒）"
              onClick={() => zoomAt(1 / 1.4)}
              className={`${btn} text-slate-300 hover:text-white`}
            >
              ＋
            </button>
            <button
              type="button"
              aria-label="縮小（顯示較多 K 棒）"
              onClick={() => zoomAt(1.4)}
              className={`${btn} text-slate-300 hover:text-white`}
            >
              －
            </button>
            <button
              type="button"
              aria-label="回到最新"
              onClick={() => setView((v) => ({ ...v, offset: 0 }))}
              disabled={atLatest}
              className={`${btn} text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-default`}
            >
              ⇥ 最新
            </button>
            <button
              type="button"
              aria-label={expanded ? '關閉全螢幕' : '全螢幕放大'}
              onClick={() => setExpanded(!expanded)}
              className={`${btn} text-slate-300 hover:text-white`}
            >
              {expanded ? '✕ 關閉' : '⛶ 放大'}
            </button>
          </div>
          {!hideSignals && (
            <button
              type="button"
              aria-pressed={showSignals}
              title={`在 K 線上標出買賣訊號。${SIGNAL_SET_TIP[signalSet]}`}
              onClick={() => {
                const next = !showSignalsPref;
                setShowSignals(next);
                try {
                  localStorage.setItem(SIGNAL_LS_KEY, next ? '1' : '0');
                } catch {
                  /* 瀏覽器不給存也不影響顯示 */
                }
              }}
              className={`${btn} border ${
                showSignals
                  ? 'bg-amber-500/20 border-amber-400 text-amber-100'
                  : 'border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              買賣訊號
            </button>
          )}
          {showSignals && klineRules && (
            <select
              aria-label="買賣訊號規則"
              title={SIGNAL_SET_TIP[signalSet]}
              value={signalSet}
              onChange={(e) => {
                setSignalSet(e.target.value);
                try {
                  localStorage.setItem(SIGNAL_SET_LS_KEY, e.target.value);
                } catch {
                  /* 瀏覽器不給存也不影響顯示 */
                }
              }}
              className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200 cursor-pointer"
            >
              <option value="kline">K 線收盤規則</option>
              <option value="breakout">20 日突破</option>
            </select>
          )}
          <button
            type="button"
            aria-pressed={showBB}
            title="布林通道：中軌是 20 日均線，上下軌是均線加減 2 個標準差（約 95% 的價格會落在通道內）。通道收窄代表波動變小，之後常出現較大波動，但方向無法預測；價格貼著上軌不一定是賣點，強勢股可沿上軌走很久。"
            onClick={() => {
              const next = !showBB;
              setShowBB(next);
              try {
                localStorage.setItem(BB_LS_KEY, next ? '1' : '0');
              } catch {
                /* 瀏覽器不給存也不影響顯示 */
              }
            }}
            className={`${btn} border ${
              showBB
                ? 'bg-violet-500/20 border-violet-400 text-violet-100'
                : 'border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            布林通道
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono whitespace-nowrap">
          <span className="flex items-center gap-1 text-yellow-400">
            <span className="w-3 h-0.5 bg-yellow-400 inline-block" /> MA5
          </span>
          <span className="flex items-center gap-1" style={{ color: 'var(--ch-sky)' }}>
            <span className="w-3 h-0.5 inline-block" style={{ backgroundColor: 'var(--ch-sky)' }} /> MA20
          </span>
          {hasMa60 && (
            <span className="flex items-center gap-1 text-emerald-400">
              <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> MA60
            </span>
          )}
          <span className="flex items-center gap-1" style={{ color: 'var(--ch-cyan)' }}>
            <span
              className="w-3 h-0.5 border-b border-dashed inline-block"
              style={{ borderColor: 'var(--ch-cyan)' }}
            />{' '}
            支撐
          </span>
          <span className="flex items-center gap-1 text-rose-400">
            <span className="w-3 h-0.5 border-b border-dashed border-rose-400 inline-block" /> 壓力
          </span>
          {showSignals && !useKline && (
            <>
              <span style={{ color: 'var(--up)' }}>▲買</span>
              <span style={{ color: 'var(--down)' }}>▼賣</span>
            </>
          )}
          {useKline && (
            <>
              <span style={{ color: 'var(--up)' }}>▲多頭確認／回補</span>
              <span style={{ color: 'var(--down)' }}>▼出場／空頭確認</span>
              <span className="text-amber-400">▽! 轉弱觀察</span>
              <span className="text-slate-300">頭・底（頭?／底?＝盤中暫定）</span>
              <span className="text-amber-300">● 大量（○＝盤中未收齊）</span>
              <span className="text-slate-300" title="反轉型態：雙頂／雙底、頭肩頂／頭肩底、上升／下降楔形。虛線是頸線或楔形邊線，收盤突破才算確認；淡色＝形成中。滑到型態名稱上看判斷依據。">
                ┄ 反轉型態
              </span>
              {klineRules.trend_label && <span className="text-slate-200 font-sans">目前：{klineRules.trend_label}</span>}
            </>
          )}
        </div>
      </div>

      {/* 十字準星 OHLCV 資訊條 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-slate-900/90 border border-slate-800/90 rounded-lg px-3 py-2 text-xs font-mono">
        <span className="text-sky-300 font-bold">{activeBar.date}</span>
        {[
          ['開', activeBar.open],
          ['高', activeBar.high],
          ['低', activeBar.low],
          ['收', activeBar.close],
        ].map(([k, v]) => (
          <span key={k}>
            {k}:{' '}
            <strong style={{ color: isActiveUp ? 'var(--up)' : 'var(--down)' }}>
              {v}
            </strong>
          </span>
        ))}
        <span
          className="px-1.5 py-0.5 rounded font-bold"
          style={{
            color: (activeBar.change_pct || 0) >= 0 ? 'var(--up)' : 'var(--down)',
            background: (activeBar.change_pct || 0) >= 0 ? 'var(--up-bg)' : 'var(--down-bg)',
          }}
        >
          {(activeBar.change_pct || 0) >= 0
            ? `▲ +${activeBar.change_pct || 0}%`
            : `▼ ${activeBar.change_pct || 0}%`}
        </span>
        <span className="text-slate-300">
          量: <strong>{(activeBar.volume || 0).toLocaleString()}</strong>
        </span>
        <span className="text-yellow-400">MA5: {activeBar.ma5 ?? '-'}</span>
        <span style={{ color: 'var(--ch-sky)' }}>MA20: {activeBar.ma20 ?? '-'}</span>
        {activeBar.ma60 != null && <span className="text-emerald-400">MA60: {activeBar.ma60}</span>}
        {showBB && activeBar.bb_upper != null && (
          <span className="text-violet-300">
            布林 上{activeBar.bb_upper} / 下{activeBar.bb_lower}
          </span>
        )}
        {activeSignal && (
          <span
            className="w-full font-sans"
            style={{ color: signalColor(activeSignal) }}
          >
            {activeSignal.type === 'buy' ? '▲ ' : '▼ '}
            {signalTitle(activeSignal)}
            {activeSignal.confirmed ? '' : '（盤中，尚未確認）'}：{activeSignal.reason}（僅供參考）
          </span>
        )}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className={`w-full ${expanded ? 'h-[calc(100vh-14rem)] min-h-[420px]' : 'aspect-[780/340] md:aspect-auto md:h-72'} select-none touch-none ${
          drag.current ? 'cursor-grabbing' : 'cursor-crosshair'
        }`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHoverIdx(null)}
        onDoubleClick={() => setView({ count: barCount, offset: 0 })}
      >
        <title>互動式 K 線與成交量副圖（滾輪縮放、拖曳平移、雙擊還原）</title>
        {yTicks.map((tk) => (
          <g key={tk.y}>
            <line
              x1={padLeft}
              y1={tk.y}
              x2={width - padRight}
              y2={tk.y}
              stroke="rgb(var(--slate-800))"
              strokeWidth="1"
            />
            <text
              x={padLeft - 6}
              y={tk.y + 4}
              textAnchor="end"
              fill="rgb(var(--slate-500))"
              fontSize="10"
              fontFamily="monospace"
            >
              {tk.val}
            </text>
          </g>
        ))}
        <line
          x1={padLeft}
          y1={volTop - 6}
          x2={width - padRight}
          y2={volTop - 6}
          stroke="rgb(var(--slate-700))"
          strokeWidth="1"
        />
        <text
          x={padLeft - 6}
          y={volTop + 10}
          textAnchor="end"
          fill="rgb(var(--slate-500))"
          fontSize="9.5"
          fontFamily="monospace"
        >
          VOL
        </text>

        {levelsS.map((v) => (
          <g key={`sup-${v}`}>
            <line
              x1={padLeft}
              y1={toY(v)}
              x2={width - padRight}
              y2={toY(v)}
              stroke="var(--ch-cyan2)"
              strokeWidth="1"
              strokeDasharray="4 4"
              opacity="0.8"
            />
            <text
              x={width - padRight + 4}
              y={toY(v) + 3}
              fill="var(--ch-cyan)"
              fontSize="9.5"
              fontFamily="monospace"
            >
              支撐:{v}
            </text>
          </g>
        ))}
        {levelsR.map((v) => (
          <g key={`res-${v}`}>
            <line
              x1={padLeft}
              y1={toY(v)}
              x2={width - padRight}
              y2={toY(v)}
              stroke="var(--ch-red)"
              strokeWidth="1"
              strokeDasharray="4 4"
              opacity="0.8"
            />
            <text
              x={width - padRight + 4}
              y={toY(v) + 3}
              fill="var(--ch-pink)"
              fontSize="9.5"
              fontFamily="monospace"
            >
              壓力:{v}
            </text>
          </g>
        ))}

        {bars.map((b, idx) => {
          const cx = padLeft + idx * stepX + stepX / 2;
          const color = b.close >= b.open ? 'var(--up)' : 'var(--down)';
          const topY = toY(Math.max(b.open, b.close));
          const bodyH = Math.max(toY(Math.min(b.open, b.close)) - topY, 1);
          const vY = toVolY(b.volume || 0);
          const isHovered = idx === activeIdx;
          return (
            <g key={b.date}>
              {isHovered && (
                <rect
                  x={padLeft + idx * stepX}
                  y={padTop}
                  width={stepX}
                  height={volTop + volH - padTop}
                  fill="var(--ch-sky)"
                  opacity="0.08"
                />
              )}
              <line
                x1={cx}
                y1={toY(b.high)}
                x2={cx}
                y2={toY(b.low)}
                stroke={color}
                strokeWidth={isHovered ? 1.8 : stepX < 3 ? 0.8 : 1.2}
              />
              <rect
                x={cx - candleW / 2}
                y={topY}
                width={candleW}
                height={bodyH}
                fill={color}
                rx={stepX > 6 ? 1 : 0}
              />
              <rect
                x={cx - candleW / 2}
                y={vY}
                width={candleW}
                height={Math.max(volTop + volH - vY, 1)}
                fill={color}
                opacity={isHovered || bigVol.has(b.date) ? 0.95 : 0.5}
              />
              {bigVol.has(b.date) && (
                <circle
                  cx={cx}
                  cy={Math.max(vY - 4, volTop - 3)}
                  r="2.2"
                  fill={bigVolPending.has(b.date) ? 'none' : 'var(--ch-amber)'}
                  stroke="var(--ch-amber)"
                  strokeWidth={bigVolPending.has(b.date) ? 1 : 0}
                  pointerEvents="none"
                >
                  <title>
                    {bigVolPending.has(b.date)
                      ? '大量（盤中，成交量還沒收齊，收盤後才確定）：成交量是前 5 根均量的 1.5 倍以上'
                      : '大量：成交量是前 5 根均量的 1.5 倍以上'}
                  </title>
                </circle>
              )}
              {pivotByDate.has(b.date) &&
                !sigByDate.has(b.date) &&
                (() => {
                  const pv = pivotByDate.get(b.date);
                  const hi = pv.kind === 'high';
                  return (
                    <text
                      x={cx}
                      y={hi ? Math.max(toY(b.high) - 4, padTop + 8) : Math.min(toY(b.low) + 11, padTop + priceH - 1)}
                      textAnchor="middle"
                      fontSize="9"
                      fill="rgb(var(--slate-300))"
                      opacity={pv.confirmed === false ? 0.55 : 1}
                      pointerEvents="none"
                    >
                      {hi ? '頭' : '底'}
                      {pv.confirmed === false ? '?' : ''}
                      <title>
                        {pv.confirmed === false
                          ? `${hi ? '頭' : '底'}（盤中暫定：要靠今天這根確認，今天再創${hi ? '高' : '低'}就會消失或換位置）`
                          : `${hi ? '頭' : '底'}：前後各 3 根裡${hi ? '最高' : '最低'}`}
                      </title>
                    </text>
                  );
                })()}
              {sigByDate.has(b.date) && (
                <SignalMark
                  sg={sigByDate.get(b.date)}
                  cx={cx}
                  yLow={toY(b.low)}
                  yHigh={toY(b.high)}
                  r={Math.max(Math.min(stepX * 0.55, 6), 3.5)}
                  top={padTop}
                  bottom={padTop + priceH}
                />
              )}
              {idx % labelEvery === 0 && (
                <text
                  x={cx}
                  y={height - 6}
                  textAnchor="middle"
                  fill="rgb(var(--slate-500))"
                  fontSize="9.5"
                  fontFamily="monospace"
                >
                  {cur.count > 250 ? b.date.slice(0, 7) : b.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}

        <line
          x1={hoverCx}
          y1={padTop}
          x2={hoverCx}
          y2={volTop + volH}
          stroke="rgb(var(--slate-400))"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.75"
          pointerEvents="none"
        />
        <line
          x1={padLeft}
          y1={hoverCy}
          x2={width - padRight}
          y2={hoverCy}
          stroke="rgb(var(--slate-400))"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.75"
          pointerEvents="none"
        />
        {showBB && bbBars.length > 1 && (
          <g pointerEvents="none">
            <polygon points={bbBand} fill="var(--ch-violet)" opacity="0.10" />
            <polyline
              fill="none"
              stroke="var(--ch-violet)"
              strokeWidth="1.2"
              strokeDasharray="4 3"
              points={bbUpper.join(' ')}
              opacity="0.9"
            />
            <polyline
              fill="none"
              stroke="var(--ch-violet)"
              strokeWidth="1.2"
              strokeDasharray="4 3"
              points={bbLower.join(' ')}
              opacity="0.9"
            />
          </g>
        )}
        {ma60Points && (
          <polyline
            fill="none"
            stroke="var(--ch-green)"
            strokeWidth="1.5"
            points={ma60Points}
            opacity="0.9"
            pointerEvents="none"
          />
        )}
        {ma20Points && (
          <polyline
            fill="none"
            stroke="var(--ch-sky)"
            strokeWidth="1.8"
            points={ma20Points}
            opacity="0.9"
            pointerEvents="none"
          />
        )}
        {ma5Points && (
          <polyline
            fill="none"
            stroke="var(--ch-yellow)"
            strokeWidth="1.8"
            points={ma5Points}
            opacity="0.95"
            pointerEvents="none"
          />
        )}
        {useKline && klineRules.patterns?.length > 0 && (
          <>
            <clipPath id={clipId}>
              <rect x={padLeft} y={padTop} width={width - padLeft - padRight} height={priceH} />
            </clipPath>
            <g clipPath={`url(#${clipId})`}>
              <PatternOverlay
                patterns={klineRules.patterns}
                xOf={(d) => {
                  const gi = dateIdx.get(d);
                  return gi == null ? null : padLeft + (gi - start) * stepX + stepX / 2;
                }}
                toY={toY}
                top={padTop}
                bottom={padTop + priceH}
              />
            </g>
          </>
        )}
      </svg>

      {/* 目前顯示範圍＋全部資料的位置條 */}
      <div className="space-y-1">
        <div className="relative h-1.5 bg-slate-800 rounded-full">
          <div
            className="absolute h-1.5 bg-sky-500/70 rounded-full"
            style={{ left: `${(start / total) * 100}%`, width: `${(cur.count / total) * 100}%` }}
          />
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-[10px] text-slate-500">
          <span>
            顯示 {bars[0]?.date} ～ {bars[bars.length - 1]?.date}（{cur.count} 根{unit} K，共{' '}
            {total} 根）
          </span>
          <span>
            滾輪縮放・拖曳左右平移・手機兩指縮放・雙擊還原{expanded ? '・Esc 關閉' : ''}
            {showSignals ? '・買賣訊號為固定規則標記，歷史統計優勢很小，僅供參考' : ''}
            {useKline ? '・頭和底要等後面 3 根走完才會標出來' : ''}
            {showSignals && shownError ? `・⚠️ ${shownError}` : ''}
          </span>
        </div>
      </div>
    </div>
  );
  return expanded ? (
    <>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: 背景點擊關閉，Esc 也可關閉 */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 全螢幕背景 */}
      <div className="fixed inset-0 z-40 bg-black/70" onClick={() => setExpanded(false)} />
      {chart}
    </>
  ) : (
    chart
  );
}

/**
 * 策略回測 累積淨值曲線 SVG 圖表
 */
function EquityCurveChart({ curve, initialCapital }) {
  if (!curve || curve.length < 2) return null;

  const width = 720;
  const height = 210;
  const padL = 65;
  const padR = 25;
  const padT = 20;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const eqs = curve.map((c) => c.equity);
  const minE = Math.min(...eqs, initialCapital) * 0.995;
  const maxE = Math.max(...eqs, initialCapital) * 1.005;
  const range = Math.max(maxE - minE, 1);

  const toX = (idx) => padL + (idx / (curve.length - 1)) * plotW;
  const toY = (val) => padT + plotH - ((val - minE) / range) * plotH;

  const polyPoints = curve.map((c, idx) => `${toX(idx)},${toY(c.equity)}`).join(' ');
  const baseLineY = toY(initialCapital);

  return (
    <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-slate-300">
          逐筆平倉淨值 (Equity Curve — 每個點是一筆交易平倉後的淨值，已扣手續費與證交稅)
        </span>
        <span className="text-[11px] font-mono text-slate-400">
          初始本金: {initialCapital.toLocaleString()}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48 overflow-visible">
        <title>策略累積淨值曲線</title>
        <line
          x1={padL}
          y1={baseLineY}
          x2={width - padR}
          y2={baseLineY}
          stroke="rgb(var(--slate-600))"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <text
          x={padL - 6}
          y={baseLineY + 3}
          textAnchor="end"
          fill="rgb(var(--slate-400))"
          fontSize="9.5"
          fontFamily="monospace"
        >
          本金基準
        </text>
        <polyline fill="none" stroke="var(--ch-sky)" strokeWidth="2.5" points={polyPoints} />
        {curve.map((c, idx) => (
          <g key={c.step}>
            <circle
              cx={toX(idx)}
              cy={toY(c.equity)}
              r="4"
              fill={c.equity >= initialCapital ? 'var(--ch-green)' : 'var(--ch-red)'}
              stroke="rgb(var(--slate-900))"
              strokeWidth="1.5"
            />
            {curve.length <= 16 && (
              <text
                x={toX(idx)}
                y={toY(c.equity) - 8}
                textAnchor="middle"
                fill="rgb(var(--slate-200))"
                fontSize="9"
                fontFamily="monospace"
              >
                {Math.round(c.equity).toLocaleString()}
              </text>
            )}
            <text
              x={toX(idx)}
              y={height - 8}
              textAnchor="middle"
              fill="rgb(var(--slate-500))"
              fontSize="9"
              fontFamily="monospace"
            >
              {c.step === 0 ? '起點' : curve.length <= 16 || c.step % 5 === 0 ? `#${c.step}` : ''}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export { CandlestickChart, EquityCurveChart, PatternOverlay, SignalMark, signalColor, signalTitle };
