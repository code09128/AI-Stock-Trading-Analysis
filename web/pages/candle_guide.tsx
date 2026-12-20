// 說明頁：K 線怎麼看（圖解）＋ 大盤實例 ＋「互動式還權 K 線與成交量副圖」的讀圖說明
import { colorOf, fmt } from '../ui';

const { useState, useEffect } = React;


const UP = 'var(--up)'; // 預設台灣習慣：紅＝上漲（可在頂欄切換）
const DOWN = 'var(--down)'; // 綠＝下跌

// 單根蠟燭（示意圖用，座標以 0~100 的價格尺度）
const Candle = ({ x, o, h, l, c, w = 14 }) => {
  const up = c >= o;
  const col = up ? UP : DOWN;
  const top = Math.max(o, c);
  const bot = Math.min(o, c);
  return (
    <g>
      <line x1={x} x2={x} y1={100 - h} y2={100 - l} stroke={col} strokeWidth="2" />
      <rect
        x={x - w / 2}
        y={100 - top}
        width={w}
        height={Math.max(top - bot, 1.5)}
        fill={up ? col : col}
        stroke={col}
        rx="1"
      />
    </g>
  );
};

// 1) 解剖圖
const Anatomy = () => (
  <svg viewBox="0 0 320 130" className="w-full max-w-md" role="img" aria-label="K 棒構造圖">
    <title>K 棒構造：開高低收、實體、上下影線</title>
    <g transform="translate(0,15) scale(1,1)">
      <g transform="translate(60,0)">
        <Candle x={0} o={30} h={95} l={10} c={70} w={22} />
      </g>
      <g transform="translate(200,0)">
        <Candle x={0} o={70} h={95} l={10} c={30} w={22} />
      </g>
    </g>
    {[
      ['收', 60, 30, 100],
      ['開', 60, 85, 100],
      ['最高', 60, 20, 12],
      ['最低', 60, 112, 12],
    ].map(([t, x, y]) => (
      <text key={`${t}${x}${y}`} x={Number(x) + 18} y={y} fontSize="10" fill="rgb(var(--slate-300))">
        ← {t}
      </text>
    ))}
    <text x="30" y="127" fontSize="11" fill={UP} textAnchor="middle">
      紅K（收＞開，上漲）
    </text>
    <text x="200" y="127" fontSize="11" fill={DOWN} textAnchor="middle">
      綠K（收＜開，下跌）
    </text>
    <text x="236" y="40" fontSize="10" fill="rgb(var(--slate-300))">
      ← 上影線
    </text>
    <text x="236" y="68" fontSize="10" fill="rgb(var(--slate-300))">
      ← 實體
    </text>
    <text x="236" y="100" fontSize="10" fill="rgb(var(--slate-300))">
      ← 下影線
    </text>
  </svg>
);

// 2) 常見型態
const PATTERNS = [
  { name: '大紅K', c: { o: 20, h: 82, l: 16, c: 78 }, note: '實體長、收在最高附近：買盤強勢。' },
  { name: '大綠K', c: { o: 78, h: 82, l: 16, c: 20 }, note: '實體長、收在最低附近：賣壓沉重。' },
  {
    name: '十字星',
    c: { o: 50, h: 80, l: 20, c: 51 },
    note: '開收幾乎相同：多空僵持，常是轉折前的猶豫。',
  },
  {
    name: '長下影（錘子）',
    c: { o: 62, h: 70, l: 10, c: 68 },
    note: '盤中殺低又被買回：下方有支撐，低檔出現較有意義。',
  },
  {
    name: '長上影（流星）',
    c: { o: 40, h: 92, l: 34, c: 36 },
    note: '盤中衝高又被賣下來：上方有壓力，高檔出現要小心。',
  },
];
const Patterns = () => (
  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
    {PATTERNS.map((p) => (
      <div
        key={p.name}
        className="rounded-xl border border-slate-800 bg-slate-950/60 p-2 text-center"
      >
        <svg viewBox="0 0 60 110" className="w-14 h-24 mx-auto" role="img" aria-label={p.name}>
          <title>{p.name}</title>
          <g transform="translate(30,5)">
            <Candle x={0} {...p.c} w={16} />
          </g>
        </svg>
        <div className="text-xs font-bold text-sky-300">{p.name}</div>
        <div className="text-[11px] text-slate-400 leading-snug mt-1">{p.note}</div>
      </div>
    ))}
  </div>
);

// 2b) 位置與多根組合：前面幾根淡色＝之前的走勢（交代位置），亮色＝型態本身
const DOWN_TREND = [
  { o: 88, h: 90, l: 76, c: 78 },
  { o: 78, h: 80, l: 66, c: 68 },
  { o: 68, h: 70, l: 56, c: 58 },
];
const UP_TREND = [
  { o: 20, h: 32, l: 18, c: 30 },
  { o: 30, h: 42, l: 28, c: 40 },
  { o: 40, h: 52, l: 38, c: 50 },
];
const MiniChart = ({ before, bars, line, label }) => {
  const all = [...before, ...bars];
  const W = all.length * 16 + 8;
  return (
    <svg viewBox={`0 0 ${W} 104`} className="w-full h-32" role="img" aria-label={label}>
      <title>{label}</title>
      <g transform="translate(0,2)">
        {line != null && (
          <line x1="0" x2={W} y1={100 - line} y2={100 - line} stroke="var(--ch-amber2)" strokeDasharray="3 2" />
        )}
        {all.map((b, i) => (
          // 示意圖的 K 棒固定不變，用位置當 key
          <g key={i} opacity={i < before.length ? 0.3 : 1}>
            <Candle x={12 + i * 16} {...b} w={10} />
          </g>
        ))}
      </g>
    </svg>
  );
};

// 同一個形狀，出現在不同位置意義相反
const PAIRS = [
  {
    shape: '小實體＋長下影線',
    items: [
      {
        name: '錘子',
        where: '低檔',
        before: DOWN_TREND,
        bars: [{ o: 52, h: 55, l: 28, c: 54 }],
        note: '跌了一段後盤中殺低又被買回：下方開始有人承接，可能止跌。',
      },
      {
        name: '吊人線',
        where: '高檔',
        before: UP_TREND,
        bars: [{ o: 58, h: 61, l: 36, c: 60 }],
        note: '漲了一段後盤中曾被大量賣下去：雖然收回來，但賣壓已經出現，可能見頂。',
      },
    ],
  },
  {
    shape: '小實體＋長上影線',
    items: [
      {
        name: '倒錘子',
        where: '低檔',
        before: DOWN_TREND,
        bars: [{ o: 50, h: 74, l: 48, c: 52 }],
        note: '跌了一段後買方嘗試往上推，雖然沒守住，但已經有人敢進場。',
      },
      {
        name: '流星',
        where: '高檔',
        before: UP_TREND,
        bars: [{ o: 60, h: 84, l: 58, c: 58 }],
        note: '漲了一段後衝高被賣回：追價力道不足，上方賣壓重。',
      },
    ],
  },
];

const COMBOS = [
  {
    name: '晨星',
    where: '低檔・3 根',
    before: DOWN_TREND,
    bars: [
      { o: 58, h: 59, l: 40, c: 42 },
      { o: 36, h: 39, l: 32, c: 36.5 },
      { o: 40, h: 58, l: 39, c: 56 },
    ],
    note: '長綠 K → 小實體（十字）→ 長紅 K 收復第一根實體一半以上：賣方力竭、買方接手，跌勢可能翻轉。',
  },
  {
    name: '夜星',
    where: '高檔・3 根',
    before: UP_TREND,
    bars: [
      { o: 50, h: 70, l: 49, c: 68 },
      { o: 74, h: 77, l: 71, c: 73.5 },
      { o: 70, h: 71, l: 52, c: 54 },
    ],
    note: '晨星反過來：長紅 → 小實體 → 長綠跌破第一根實體一半以下，漲勢可能結束。',
  },
  {
    name: '母子線',
    where: '高低檔皆可・2 根',
    before: UP_TREND,
    bars: [
      { o: 50, h: 76, l: 48, c: 74 },
      { o: 66, h: 68, l: 58, c: 60 },
    ],
    note: '第二根（含影線）整根落在第一根實體內：原本的力道明顯縮小，常是變盤前兆，方向要等之後確認。',
  },
  {
    name: '平底',
    where: '低檔・2 根以上',
    before: DOWN_TREND,
    bars: [
      { o: 56, h: 58, l: 34, c: 40 },
      { o: 40, h: 52, l: 34, c: 50 },
    ],
    line: 34,
    note: '兩根的最低點落在同一個價位：跌到這裡兩次都撐住，形成短線支撐（黃色虛線）。跌破就失效。',
  },
];

const PatternCard = ({ p }) => (
  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2">
    <MiniChart before={p.before} bars={p.bars} line={p.line} label={`${p.name}（${p.where}）`} />
    <div className="text-xs font-bold text-sky-300 mt-1">
      {p.name}
      <span
        className={`ml-1.5 text-[10px] font-normal px-1.5 py-0.5 rounded ${
          p.where.startsWith('高') ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
        }`}
      >
        {p.where}
      </span>
    </div>
    <div className="text-[11px] text-slate-400 leading-snug mt-1">{p.note}</div>
  </div>
);

const PositionPatterns = () => (
  <div className="space-y-4">
    <div className="space-y-2">
      <div className="text-xs text-slate-300">
        <b className="text-white">型態告訴你發生了什麼，位置才告訴你代表什麼。</b>
        下面每一組的形狀完全一樣，只差在出現在漲了一段之後（高檔）還是跌了一段之後（低檔）。淡色 K 棒是之前的走勢。
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {PAIRS.map((g) => (
          <div key={g.shape} className="rounded-xl border border-slate-800 p-2 space-y-1">
            <div className="text-[11px] text-slate-400">同一個形狀：{g.shape}</div>
            <div className="grid grid-cols-2 gap-2">
              {g.items.map((p) => (
                <PatternCard key={p.name} p={p} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
    <div className="space-y-2">
      <div className="text-xs font-semibold text-slate-300">多根組合型態</div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {COMBOS.map((p) => (
          <PatternCard key={p.name} p={p} />
        ))}
      </div>
    </div>
    <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 text-[11px] text-slate-300 leading-relaxed space-y-1">
      <div className="font-semibold text-white">看到型態後的檢查順序</div>
      <ol className="list-decimal pl-5 space-y-0.5">
        <li>
          <b>位置</b>：前面是漲了一段還是跌了一段？附近有沒有支撐／壓力（技術分析頁的虛線）？在盤整中間出現的型態意義不大。
        </li>
        <li>
          <b>確認</b>：等下一根 K 棒往型態預期的方向走（例如晨星之後再收紅），不要在型態剛出現就搶進。
        </li>
        <li>
          <b>成交量</b>：轉折型態搭配放量比較可信；量縮的反轉訊號容易失敗。
        </li>
        <li>
          <b>失效點</b>：先想好錯了在哪裡出場，例如錘子、平底的最低點被跌破就代表判斷錯誤。
        </li>
      </ol>
    </div>
  </div>
);

// 3) 真實大盤最近幾根 K
// 2c) 價格型態（反轉）：示意走勢線＋頸線（琥珀虛線），最後一段是確認的突破。座標是 0～100 的畫面座標（y 越小價格越高）
type Pt = [number, number];
const flipY = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [x, 100 - y]);
const TOPS: { name: string; path: Pt[]; neck: Pt[][]; note: string }[] = [
  {
    name: '雙頂（M 頭）',
    path: [[0, 82], [24, 22], [44, 52], [64, 24], [92, 86]],
    neck: [[[44, 52], [100, 52]]],
    note: '兩個頭差不多高（相差 3% 內），中間的底是頸線。收盤跌破頸線才算確認；確認前收盤站上較高的頭就失效。',
  },
  {
    name: '頭肩頂',
    path: [[0, 84], [16, 42], [30, 60], [48, 16], [66, 58], [80, 44], [98, 88]],
    neck: [[[30, 60], [100, 57]]],
    note: '中間的頭最高（比兩肩高 2% 以上），兩肩差不多高；兩個底連成頸線，可以斜。收盤跌破頸線才算確認。',
  },
  {
    name: '上升楔形',
    path: [[0, 84], [18, 46], [32, 66], [52, 34], [66, 52], [80, 28], [98, 76]],
    neck: [
      [[18, 46], [90, 25]],
      [[32, 66], [90, 38]],
    ],
    note: '頭和底都越墊越高，但底墊高得比較快、越收越窄，代表漲勢變弱。收盤跌破下緣才算確認。',
  },
];
const BOTTOM_NAMES = ['雙底（W 底）', '頭肩底', '下降楔形'];
const BOTTOM_NOTES = [
  '雙頂的鏡像：兩個底差不多低，中間的頭是頸線。收盤突破頸線才算確認；確認前收盤跌破較低的底就失效。',
  '頭肩頂的鏡像：中間的底最低、兩肩差不多低。收盤突破頸線才算確認。',
  '頭和底都越來越低，但頭降得比較快、越收越窄，代表跌勢變弱。收盤突破上緣才算確認。',
];
const REVERSALS = [
  ...TOPS.map((t) => ({ ...t, bear: true })),
  ...TOPS.map((t, i) => ({
    name: BOTTOM_NAMES[i],
    path: flipY(t.path),
    neck: t.neck.map((seg) => flipY(seg)),
    note: BOTTOM_NOTES[i],
    bear: false,
  })),
];
const ReversalCard = ({ p }) => {
  const col = p.bear ? DOWN : UP;
  const pts = p.path.map(([x, y]) => `${x},${y}`).join(' ');
  const last = p.path.slice(-2).map(([x, y]) => `${x},${y}`).join(' ');
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2">
      <svg viewBox="-4 -4 108 108" className="w-full h-28" role="img" aria-label={p.name}>
        <title>{p.name}</title>
        {p.neck.map((seg) => (
          <line
            key={`${seg[0][0]}-${seg[0][1]}`}
            x1={seg[0][0]}
            y1={seg[0][1]}
            x2={seg[1][0]}
            y2={seg[1][1]}
            stroke="var(--ch-amber2)"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />
        ))}
        <polyline points={pts} fill="none" stroke="rgb(var(--slate-300))" strokeWidth="2" strokeLinejoin="round" />
        <polyline points={last} fill="none" stroke={col} strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <div className="text-xs font-bold text-sky-300 mt-1">
        {p.name}
        <span
          className="ml-1.5 text-[10px] font-normal px-1.5 py-0.5 rounded"
          style={{ color: col, background: p.bear ? 'var(--down-bg)' : 'var(--up-bg)' }}
        >
          {p.bear ? '看空' : '看多'}
        </span>
      </div>
      <div className="text-[11px] text-slate-400 leading-snug mt-1">{p.note}</div>
    </div>
  );
};
const ReversalPatterns = () => (
  <div className="space-y-2">
    <div className="text-xs text-slate-300">
      <b className="text-white">型態只是線索，突破確認才算數。</b>
      琥珀色虛線是頸線（楔形是上下兩條邊線），彩色那一段是確認的突破。技術分析的 K 線圖選「K 線收盤規則」時會自動畫出這些型態。
    </div>
    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
      {REVERSALS.map((p) => (
        <ReversalCard key={p.name} p={p} />
      ))}
    </div>
    <p className="text-[11px] text-slate-500">
      用 2019 年起 10 檔台美股實測，這些型態確認後往預期方向走的比例和隨便哪天差不多，看空型態在多頭期多半失準（數字見下方讀圖說明）。
      型態要搭配趨勢、成交量與位置一起看，不是買賣訊號。
    </p>
  </div>
);

const MARKETS = [
  ['^TWII', '台灣加權指數'],
  ['^GSPC', 'S&P 500'],
  ['^IXIC', '那斯達克'],
];
const LiveCandles = () => {
  const [sym, setSym] = useState('^TWII');
  const [data, setData] = useState(null);
  useEffect(() => {
    let stop = false;
    setData(null);
    fetch('/api/candles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: sym, n: 15 }),
    })
      .then((r) => r.json())
      .then((d) => !stop && setData(d))
      .catch(() => !stop && setData({ bars: [], error: '無法連到本機伺服器' }));
    return () => {
      stop = true;
    };
  }, [sym]);
  const bars = data?.bars || [];
  const W = 620;
  const H = 170;
  const padL = 6;
  const padR = 54;
  const lo = Math.min(...bars.map((b) => b.low));
  const hi = Math.max(...bars.map((b) => b.high));
  const y = (v) => 10 + (1 - (v - lo) / (hi - lo || 1)) * (H - 24);
  const step = (W - padL - padR) / Math.max(bars.length, 1);
  const last = bars[bars.length - 1];
  let reading = null;
  if (last) {
    const up = last.close >= last.open;
    const range = last.high - last.low || 1;
    const body = Math.abs(last.close - last.open);
    const upper = last.high - Math.max(last.open, last.close);
    const lower = Math.min(last.open, last.close) - last.low;
    const prev = bars[bars.length - 2];
    const chg = prev ? ((last.close / prev.close - 1) * 100).toFixed(2) : null;
    reading = `${last.date}：開 ${fmt(last.open)} → 收 ${fmt(last.close)}，收${up ? '紅' : '綠'}K${
      chg ? `（較前一日 ${Number(chg) > 0 ? '+' : ''}${chg}%）` : ''
    }。實體約占全日振幅 ${fmt((body / range) * 100, 0)}%，上影線 ${fmt((upper / range) * 100, 0)}%、下影線 ${fmt(
      (lower / range) * 100,
      0,
    )}%${
      upper / range > 0.5 && !up
        ? '，上影線偏長：盤中有衝高但被賣下來。'
        : lower / range > 0.5
          ? '，下影線偏長：盤中有殺低但被買回。'
          : body / range < 0.15
            ? '，實體很小：多空僵持。'
            : '。'
    }`;
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {MARKETS.map(([s, label]) => (
          <button
            type="button"
            key={s}
            onClick={() => setSym(s)}
            className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
              sym === s
                ? 'bg-sky-500/20 border-sky-400 text-white'
                : 'bg-slate-950 border-slate-800 text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
        <span className="text-slate-500">最近 {bars.length || 15} 根日 K（真實資料）</span>
      </div>
      {data?.error && <div className="text-xs text-rose-300">抓取失敗：{data.error}</div>}
      {bars.length > 0 && (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto"
          role="img"
          aria-label="大盤最近日K線"
        >
          <title>大盤最近 15 根日 K 線</title>
          {[0, 0.5, 1].map((r) => {
            const v = lo + (hi - lo) * r;
            return (
              <g key={r}>
                <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="rgb(var(--slate-800))" />
                <text x={W - padR + 4} y={y(v) + 3} fontSize="10" fill="rgb(var(--slate-400))">
                  {fmt(v, 0)}
                </text>
              </g>
            );
          })}
          {bars.map((b, i) => {
            const up = b.close >= b.open;
            const col = up ? UP : DOWN;
            const cx = padL + step * i + step / 2;
            const top = y(Math.max(b.open, b.close));
            const bot = y(Math.min(b.open, b.close));
            return (
              <g key={b.date}>
                <title>{`${b.date} 開${b.open} 高${b.high} 低${b.low} 收${b.close}`}</title>
                <line
                  x1={cx}
                  x2={cx}
                  y1={y(b.high)}
                  y2={y(b.low)}
                  stroke={col}
                  strokeWidth="1.5"
                />
                <rect
                  x={cx - step * 0.3}
                  y={top}
                  width={step * 0.6}
                  height={Math.max(bot - top, 1.5)}
                  fill={col}
                />
                {i === bars.length - 1 && (
                  <text x={cx} y={H - 2} fontSize="10" fill="var(--ch-amber2)" textAnchor="middle">
                    最新
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {reading && (
        <div
          className={`text-xs leading-relaxed rounded-lg bg-slate-950/70 border border-slate-800 p-3 ${colorOf(0)}`}
        >
          最新一根怎麼讀：{reading}
        </div>
      )}
      <div className="text-[10px] text-slate-500">
        來源：{data?.source || 'Yahoo Finance'}。把滑鼠停在某根 K
        棒上可看開高低收。只是教學示範，不代表買賣建議。
      </div>
    </div>
  );
};

// 4) 互動式還權 K 線與成交量副圖 說明
const ChartHelp = () => (
  <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
    <p>
      技術分析「互動式還權 K 線與成交量副圖」上半部是 K
      線主圖，下半部是成交量副圖，兩者共用同一條時間軸。
    </p>
    <ol className="list-decimal pl-5 space-y-1.5">
      <li>
        <b className="text-white">K 棒顏色</b>
        ：紅＝收盤高於開盤（上漲），綠＝收盤低於開盤（下跌），與台股看盤習慣一致。
      </li>
      <li>
        <b className="text-yellow-400">MA5（黃線）</b>＝近 5 日收盤均價，反應短線；
        <b style={{ color: 'var(--ch-sky)' }}> MA20（藍線）</b>＝近 20 日（約一個月），反應中期趨勢；
        <b className="text-emerald-400"> MA60（綠線）</b>＝近 60
        日（約一季），被稱為季線或生命線。股價站上 MA20 且短中長均線多頭排列時，通常表示偏強。
      </li>
      <li>
        <b className="text-cyan-400">青藍色虛線＝支撐位</b>（過去反彈過的低點區）、
        <b className="text-rose-400"> 紅色虛線＝壓力位</b>
        （過去遇到賣壓的高點區）。價位由程式從波段高低點算出，台股會對齊合法跳動檔位。
      </li>
      <li>
        <b className="text-white">K 線週期</b>
        ：預設日線，可切週線，也可切 5／15／60 分 K。分 K 只含已收完的棒、每 30 秒更新，台股報價可能延遲；
        分 K 只畫均線與布林通道，不標買賣訊號（我們的歷史統計只驗證過日 K），下方支撐壓力、趨勢評分與 AI 解讀仍以日線為準。
      </li>
      <li>
        <b className="text-white">布林通道（紫色虛線帶）</b>
        ：按圖上方「布林通道」可開關。中軌是 20 日均線，上下軌是均線加減 2 個標準差，約 95% 的價格會落在通道內。
        通道變窄代表近期波動變小，之後常出現較大波動，但不知道往哪個方向；價格貼著上軌不一定是賣點，強勢股可沿著上軌漲很久，
        收盤跌破下軌也可能只是短線超跌。它描述的是「波動範圍」，不是買賣訊號。
      </li>
      <li>
        <b className="text-white">買賣訊號：K 線收盤規則（預設）</b>
        ：按圖上方「買賣訊號」可開關，旁邊的選單可在兩套規則之間切換。這一套只看頭、底和收盤價：
        一根 K 棒的最高價是前後各 3 根裡最高的＝頭，最低價是最低的＝底（所以要等後面 3 根走完才會標出來）。
        頭頭高、底底高＝多頭；頭頭低、底底低＝空頭；其他是盤整。
        底不破前低、收盤突破前一個頭＝<b className="text-white">多頭確認（▲多）</b>；之後只要收盤沒有跌破前一天的最低價就續抱，
        收盤跌破前一天低點＝<b className="text-white">出場（▼出）</b>。空頭相反：頭不過前高、收盤跌破前一個底＝空頭確認（▼空），
        收盤突破前一天高點＝回補（▲補）。進出只看收盤價，盤中跌破又拉回不算。
        黃色「▽!」是<b className="text-white">轉弱觀察</b>：股價創近 20 根新高、成交量是前 5 根均量的 1.5 倍以上，而且是長上影線、長紅或長黑；
        它只是提醒，隔天收盤跌破那根的低點才算轉弱。量柱上方的黃點是大量（同樣是前 5 根均量的 1.5 倍以上）。
        「前後 3 根」「1.5 倍」「近 20 根」是本系統自訂的數字，沒有公開標準。
        盤中（今天這根還沒收盤）每次更新都會重算：要靠今天這根確認的頭底顯示成較淡的「頭?／底?」，今天再創高或創低就可能消失或換位置；
        今天的大量是空心圈（成交量還沒收齊）；「目前：…」後面出現「盤中，收盤後可能改變」時，表示判斷趨勢用到了盤中暫定的頭底。收盤後才固定。
        同樣用 2019 年起 10 檔台美股實測（隔日開盤成交、未含手續費稅）：多頭確認後 5／10／20 日上漲比例 59.0%／58.5%／60.6%，
        隨便哪天買是 55.5%／59.0%／62.7%，沒有優勢；照「多頭確認進場、跌破前一天低點出場」做 566 筆，賺錢的只有 48.4%，
        每筆平均 +0.60%（中位數 −0.04%），平均只抱 5 根就被洗出場。照「空頭確認放空、突破前一天高點回補」做 309 筆，賺錢的只有 33.0%，每筆平均 −0.61%。
        轉弱觀察之後 20 日下跌比例 40.7%，隨便哪天是 36.5%，差距很小。
        所以這套規則適合拿來看「現在是多頭、空頭還是盤整，頭和底在哪裡」，不能當成照做就會賺的進出場依據，不是投資建議。
      </li>
      <li>
        <b className="text-white">反轉型態（虛線）</b>
        ：同樣在「K 線收盤規則」下顯示。程式另外用前後各 5 根找比較大的頭底，認出雙頂／雙底（兩個頭或底相差 3% 內）、
        頭肩頂／頭肩底（頭比兩肩高 2% 以上、兩肩相差 5% 內）、上升／下降楔形（連續 5 個頭底同向墊高或降低、越收越窄）。
        虛線是頸線或楔形邊線，看空型態用跌色、看多型態用漲色；收盤突破才算確認，還沒突破的標「形成中」並畫得比較淡，
        確認前收盤先越過另一端（例如雙頂站上較高的頭）就當作失效不再顯示。滑到型態名稱上可看判斷依據與等幅測量的理論目標。
        這些數字也是本系統自訂的，型態辨識本來就很主觀。2019 年起 10 檔台美股實測（確認後隔日開盤進場）：
        確認後 5／10／20 日往型態方向走的比例，雙頂 44.6%／52.1%／43.7%（74 次）、雙底 59.8%／63.2%／54.0%（87 次）、
        頭肩頂 38.1%／38.1%／28.6%（21 次）、頭肩底 57.9%／47.4%／63.2%（19 次）、上升楔形 28.9%／22.2%／28.9%（45 次），
        下降楔形只出現 7 次；隨便哪天上漲 55.4%／58.8%／62.4%。理論目標 20 日內只達成 16～51%。
        整體沒有優勢，看空型態在這段多頭期多半失準，次數少的型態更不能下結論，不是投資建議。
      </li>
      <li>
        <b className="text-white">買賣訊號：20 日突破（▲ 紅色買／▼ 綠色賣）</b>
        ：選單切到「20 日突破」。規則固定：收盤突破近 20 日高點，且 MACD 金叉或紅柱放大＝買進標記；
        跌破近 20 日低點，且死叉或綠柱放大＝賣出標記。RSI 過熱（≥ 80）不標買進、極度超賣（≤ 20）不標賣出。
        空心虛線三角形是盤中尚未收完的 K 棒，收盤後可能消失。
        規則依據：20 日高低點突破來自 Donchian 通道／海龜交易法（海龜用 20 日高點進場、10 日低點出場，本系統賣出標記是鏡像的 20 日低點，並非海龜出場規則）；
        MACD 取常用的 12／26／9；RSI 的標準門檻是 70／30，強勢趨勢中常放寬到 80／20，這裡用 80／20 只當過濾。
        「間隔 5 根」「金叉看前兩根」是本系統自訂，沒有公開標準。這些規則來自交易慣例。我們用 2019 年起 10 檔台美股（2330、2317、2454、2603、2881、0050、AAPL、NVDA、MSFT、SPY）實測：
        買進標記後 5／10／20 日上漲比例是 58.6%／61.4%／63.4%，隨便哪天買是 55.5%／59.1%／62.7%，優勢很小；
        賣出標記後多半仍會漲（下跌比例 45.7%／39.6%／35.2%，和隨便哪天差不多），沒有預警效果。樣本以多頭期為主、未含手續費稅。
        所以它只是「幫你在圖上快速找到突破的位置」，不是進出場依據；盤整時容易出現假突破，不是投資建議。
      </li>
      <li>
        <b className="text-white">成交量副圖</b>：每根量柱對應上方同一天，顏色與 K
        棒相同。價漲量增較可靠；價漲量縮要留意追高風險； 突破壓力時爆量才有說服力。
      </li>
      <li>
        <b className="text-white">十字游標</b>
        ：滑鼠移到圖上，會顯示該根的開、高、低、收、漲跌幅、成交量與當時的 MA5／MA20／MA60。
      </li>
      <li>
        <b className="text-white">20／30／45／60 日</b>
        ：縮放顯示根數；切到「週線」時單位變成週，每根是一整週。
      </li>
      <li>
        <b className="text-white">還權（還原權值）</b>
        ：公司配息、配股或拆股後，股價會在除權息日「跳空下降」，但那不是真的下跌。
        還權就是把除權息前的歷史價格按比例調整，讓 K 線連續，均線與回測才不會被假缺口騙到。
      </li>
      <li>
        <b className="text-white">最後一根會即時更新</b>：每 5 秒用真實報價覆蓋當日最後一根 K
        棒的收盤／最高／最低。
      </li>
    </ol>
  </div>
);

const CandleGuide = () => (
  <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-5">
    <h3 className="font-bold text-white">K 線怎麼看（含大盤實例）</h3>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-center">
      <Anatomy />
      <div className="text-xs text-slate-300 leading-relaxed space-y-1.5">
        <p>
          <b className="text-white">一根 K 棒 = 一段時間（日 K＝一天）的四個價格</b>
          ：開盤、最高、最低、收盤。
        </p>
        <p>
          中間較粗的方塊是<b className="text-white">實體</b>（開盤到收盤），細線是
          <b className="text-white">影線</b>
          （盤中曾到過但沒守住的最高／最低價）。
        </p>
        <p>實體越長代表當天方向越明確；影線越長代表盤中拉鋸越激烈。</p>
      </div>
    </div>
    <div>
      <div className="text-xs font-semibold text-slate-300 mb-2">常見的單根 K 棒型態</div>
      <Patterns />
      <p className="text-[11px] text-slate-500 mt-2">
        單根型態只是線索，要搭配位置（高檔／低檔）、成交量與前後幾根一起看，不能單獨當買賣訊號。
        想看今天哪些股票出現長紅、吞噬、孤島晨星等型態，到左側「型態選股」。
      </p>
    </div>
    <div>
      <div className="text-xs font-semibold text-slate-300 mb-2">位置決定意義：轉折型態</div>
      <PositionPatterns />
    </div>
    <div>
      <div className="text-xs font-semibold text-slate-300 mb-2">價格型態：常見的反轉型態</div>
      <ReversalPatterns />
    </div>
    <div>
      <div className="text-xs font-semibold text-slate-300 mb-2">大盤實例：最近幾根日 K</div>
      <LiveCandles />
    </div>
    <div>
      <div className="text-xs font-semibold text-slate-300 mb-2">
        互動式還權 K 線與成交量副圖 讀圖說明
      </div>
      <ChartHelp />
    </div>
  </div>
);

export { CandleGuide };
