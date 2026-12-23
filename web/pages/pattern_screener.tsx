// 型態選股頁：今天收盤符合 10 種 K 棒型態的股票（規則在 src/technical/candle_patterns.py，文字由後端回傳，兩邊不會寫得不一樣）。
// 台股＝上市＋上櫃全市場盤後資料；美股＝市值前 500 大，切過去才下載；切到自選股／持股時，台股從同一份結果篩選，美股等非台股另外逐檔查。
import { postJob } from '../desktop_bridge';
import { usePortfolio } from '../portfolio_store';
import { RefreshButton } from '../refresh_button';
import { DEFAULT_WATCH, LS_WATCH, baseCode, colorOf, fmt, isTW, marketOf, normSym, readLS, signed, uniqueSymbols } from '../ui';
import { PCard, PageHead } from './card_box';
import { openInWatch } from './watch';

const { useState, useEffect, useMemo, useCallback, useRef } = React;

type Row = {
  symbol: string;
  name?: string;
  market: string;
  industry?: string | null; // 台股＝官方產業別，其他市場＝Yahoo 類股；拿不到為 null
  etf?: boolean;
  price: number;
  change_pct: number | null;
  volume: number;
  turnover: number;
  date: string;
};
type Stat = { n: number; up_pct?: number; avg_pct?: number };
type Stats = Record<string, Stat>;
type Pattern = { id: string; name: string; bias: 'bull' | 'bear'; rule: string; shape: string; count: number; rows: Row[]; stats: Stats };
type Market = {
  error?: string;
  date: string;
  universe: number;
  adjusted: number;
  failed?: string[];
  warning: string | null;
  industry_warning?: string | null;
  patterns: Pattern[];
  base: Stats;
  stats_note: string;
  source: string;
};
type Foreign = { error?: string; hits: Record<string, Row[]>; scanned: number; errors: { symbol: string; error: string }[]; skipped: number; industry_warning?: string | null };
type Scope = 'all' | 'us' | 'watch' | 'hold';
type Progress = { done: number; total: number };

const PAGE = 30;
const TOP_INDUSTRIES = 8; // 產業最多三十多種，先列檔數多的幾種，其餘點「更多產業」才展開
const NO_INDUSTRY = '未分類';
const industryOf = (r: Row) => r.industry || NO_INDUSTRY;
const MIN_SAMPLE = 100; // 歷史次數少於這個數就不給比例，避免把 4 次的結果當成規律
const HORIZONS = ['5', '10', '20'];
const SCOPES: [Scope, string][] = [
  ['all', '台股全市場'],
  ['us', '美股前 500 大'],
  ['watch', '我的自選股'],
  ['hold', '我的持股'],
];

// 示意圖：[開, 高, 低, 收]，0～10；只畫偏多版本，偏空上下顛倒
const SHAPES: Record<string, number[][]> = {
  long: [[4, 5.2, 3.6, 4.6], [4.6, 5.2, 4, 4.2], [2, 9.4, 1.7, 9]],
  engulf: [[7, 7.5, 3.6, 4], [3.2, 8.8, 2.8, 8.4]],
  star: [[9, 9.4, 5.6, 6], [3, 3.8, 1.4, 2.4], [5, 9, 4.7, 8.6]],
  three: [[8, 8.4, 6, 6.4], [6.6, 7, 4.6, 5], [5.2, 5.6, 3.2, 3.6], [3, 9.4, 2.7, 9]],
  inside: [[8, 8.5, 2.5, 3], [4, 6.6, 3.6, 6.2], [5.8, 9.8, 5.4, 9.4]],
};

function MiniCandles({ shape, bias }: { shape: string; bias: 'bull' | 'bear' }) {
  const bars = (SHAPES[shape] || []).map((b) => (bias === 'bull' ? b : b.map((v) => 10 - v)));
  const y = (v: number) => 38 - v * 3.6;
  return (
    <svg viewBox={`0 0 ${bars.length * 14} 40`} className="h-10 w-auto shrink-0" aria-hidden="true">
      {bars.map(([o, h, l, c], i) => {
        const x = i * 14 + 7;
        return (
          <g key={i} className={c > o ? 'text-rose-400' : 'text-emerald-400'} stroke="currentColor" fill="currentColor">
            <line x1={x} x2={x} y1={y(h)} y2={y(l)} strokeWidth="1.2" />
            <rect x={x - 4} width="8" y={y(Math.max(o, c))} height={Math.abs(o - c) * 3.6} rx="1" stroke="none" />
          </g>
        );
      })}
    </svg>
  );
}

const money = (r: Row) => {
  if (!r.turnover) return '--';
  const cur = isTW(r.symbol) ? '' : r.market === '美股' ? ' 美元' : ' 當地幣';
  return r.turnover >= 1e8 ? `${fmt(r.turnover / 1e8, 1)} 億${cur}` : `${fmt(r.turnover / 1e4, 0)} 萬${cur}`;
};

function StatsTable({ stats, base, note }: { stats: Stats; base: Stats; note: string }) {
  const cell = (s?: Stat) =>
    !s || s.n < MIN_SAMPLE ? (
      <span className="text-slate-500">次數太少（{s?.n || 0} 次）</span>
    ) : (
      <>
        {fmt(s.up_pct, 1)}%<span className="text-slate-400">・平均 {signed(s.avg_pct, 2, '%')}</span>
      </>
    );
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-xs text-slate-200">
          <caption className="sr-only">型態出現後的歷史上漲比例，和任何一天買進比較</caption>
          <thead className="text-slate-400">
            <tr>
              <th scope="col" className="py-1.5 pr-3 text-left font-medium">持有天數</th>
              <th scope="col" className="py-1.5 pr-3 text-left font-medium">這個型態之後上漲的比例</th>
              <th scope="col" className="py-1.5 text-left font-medium">任何一天買進（對照）</th>
            </tr>
          </thead>
          <tbody>
            {HORIZONS.map((h) => (
              <tr key={h} className="border-t border-white/5">
                <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                  {h} 天{stats?.[h]?.n >= MIN_SAMPLE && <span className="text-slate-400">（{fmt(stats[h].n, 0)} 次）</span>}
                </th>
                <td className="mono py-1.5 pr-3">{cell(stats?.[h])}</td>
                <td className="mono py-1.5">{cell(base?.[h])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-[11.5px] leading-relaxed text-slate-400">{note}</p>
    </div>
  );
}

// 目前型態的產業篩選：依檔數由多到少；選中的產業就算這個型態沒有，也留著並顯示 0，換型態時才知道自己還在篩選
function IndustryChips({ rows, value, onPick }: { rows: Row[]; value: string; onPick: (v: string) => void }) {
  const [more, setMore] = useState(false);
  const count = new Map<string, number>();
  for (const r of rows) count.set(industryOf(r), (count.get(industryOf(r)) || 0) + 1);
  const list = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-TW'));
  const shown = more ? list : list.slice(0, TOP_INDUSTRIES);
  if (value && !shown.some(([k]) => k === value)) shown.push([value, count.get(value) || 0]);
  const chip = (key: string, label: string, n: number) => (
    <button
      key={key || 'all'}
      type="button"
      aria-pressed={value === key}
      onClick={() => onPick(value === key ? '' : key)}
      className={`rounded-lg border px-2.5 py-1 text-xs cursor-pointer ${
        value === key ? 'border-sky-400/60 bg-sky-500/15 text-sky-200' : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
      }`}
    >
      {label} <span className="mono text-slate-400">{n}</span>
    </button>
  );
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0" aria-label="依產業別篩選">
      {chip('', '全部產業', rows.length)}
      {shown.map(([k, n]) => chip(k, k, n))}
      {list.length > TOP_INDUSTRIES && (
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore(!more)}
          className="rounded-lg border border-dashed border-white/15 px-2.5 py-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          {more ? '收起 ▴' : `更多產業（${list.length - TOP_INDUSTRIES}）▾`}
        </button>
      )}
    </fieldset>
  );
}

function PatternScreenerPage() {
  const { holdings } = usePortfolio();
  const [scope, setScope] = useState<Scope>('all');
  const [tw, setTw] = useState<Market | null>(null);
  const [us, setUs] = useState<Market | null>(null);
  const [foreignRes, setForeignRes] = useState<{ key: string; data: Foreign } | null>(null);
  const [progress, setProgress] = useState<Progress>({ done: 0, total: 0 });
  const [errors, setErrors] = useState({ tw: '', us: '' });
  const [picked, setPicked] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [industry, setIndustry] = useState(''); // 空字串＝全部；換型態時保留，方便看同一個產業在各型態有哪些股票

  // 台股、美股的結果與錯誤分開存，切換範圍時不會互相蓋掉
  const inUs = scope === 'us';
  const data = inUs ? us : tw;
  const error = inUs ? errors.us : errors.tw;
  const load = useCallback(async (market: 'tw' | 'us') => {
    const done = (msg: string) => setErrors((e) => ({ ...e, [market]: msg }));
    try {
      const d: Market = await postJob(market === 'us' ? '/api/patterns/us_market' : '/api/patterns/market', {});
      if (d.error) throw new Error(d.error);
      (market === 'us' ? setUs : setTw)(d);
      done('');
      return true;
    } catch (e) {
      done(String((e as Error).message || e));
      return false;
    }
  }, []);
  useEffect(() => {
    load(inUs ? 'us' : 'tw');
  }, [load, inUs]);

  const mine: string[] = useMemo(() => {
    if (scope === 'all' || scope === 'us') return [];
    const src = scope === 'watch' ? readLS(LS_WATCH, null) || DEFAULT_WATCH : holdings.map((h) => h?.symbol);
    return uniqueSymbols(src).map((s) => normSym(String(s)));
  }, [scope, holdings]);

  const wanted = useRef('');
  const foreignKey = mine.filter((s) => marketOf(s) !== 'TW').join(',');
  // 結果連同「查的是哪些代號」一起存：自選股、持股來回切換時，晚到或上一個範圍的結果不會混進目前的清單
  const foreign = foreignRes?.key === foreignKey ? foreignRes.data : null;
  const loadForeign = useCallback(async () => {
    if (!foreignKey) return true;
    const d: Foreign = await postJob('/api/patterns/symbols', { symbols: foreignKey.split(',') }).catch((e) => ({
      error: String(e?.message || e),
    }));
    if (wanted.current === foreignKey) setForeignRes({ key: foreignKey, data: d });
    return !d.error;
  }, [foreignKey]);
  useEffect(() => {
    wanted.current = foreignKey;
    loadForeign();
  }, [foreignKey, loadForeign]);

  // 第一次補資料時顯示進度；有資料或出錯就停
  const waiting = !data && !error;
  useEffect(() => {
    setProgress({ done: 0, total: 0 });
    if (!waiting) return undefined;
    let live = true;
    const t = setInterval(() => {
      fetch('/api/patterns/progress')
        .then((r) => r.json())
        .then((d) => (inUs ? d.us : d))
        .then((d?: Progress) => live && d?.total && setProgress(d))
        .catch(() => {}); // 進度只是提示，失敗由 load 回報
    }, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [waiting, inUs]);

  const patterns = useMemo(() => {
    if (!data) return [];
    if (scope === 'all' || scope === 'us') return data.patterns;
    const own = new Set(mine.map(baseCode));
    return data.patterns.map((p) => {
      const rows = [...p.rows.filter((r) => own.has(baseCode(r.symbol))), ...(foreign?.hits?.[p.id] || [])];
      return { ...p, rows, count: rows.length };
    });
  }, [data, scope, mine, foreign]);

  // 沒點過時先選檔數最多的那張，打開頁面就有清單可看
  const current =
    patterns.find((p) => p.id === picked) ||
    patterns.reduce<Pattern | undefined>((a, p) => (!a || p.count > a.count ? p : a), undefined);

  const list = current ? current.rows.filter((r) => !industry || industryOf(r) === industry) : [];

  const pick = (id: string) => {
    setPicked(id);
    setLimit(PAGE);
  };

  const card = (p: Pattern) => {
    const on = current?.id === p.id;
    return (
      <button
        key={p.id}
        type="button"
        aria-pressed={on}
        onClick={() => pick(p.id)}
        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-3 text-left cursor-pointer ${
          on ? 'border-sky-400/60 bg-sky-500/10' : 'border-white/10 bg-white/5 hover:bg-white/10'
        }`}
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-slate-100">{p.name}</span>
          <span className={`mono block text-lg font-bold ${p.count ? 'text-slate-100' : 'text-slate-500'}`}>
            {p.count}
            <span className="ml-1 text-xs font-normal text-slate-400">檔</span>
          </span>
        </span>
        <MiniCandles shape={p.shape} bias={p.bias} />
      </button>
    );
  };

  return (
    <div className="space-y-4" data-tour="patterns-root">
      <PageHead
        title="型態選股"
        desc={
          data
            ? `${data.date} 收盤，從 ${fmt(data.universe, 0)} 檔${inUs ? '美股大型股' : '上市櫃股票與 ETF '}找出 10 種 K 棒型態`
            : `從${inUs ? '美股市值前 500 大' : '上市櫃全部股票'}找出 10 種 K 棒型態（盤後資料）`
        }
        right={
          <RefreshButton
            onRefresh={async () => (await Promise.all([load(inUs ? 'us' : 'tw'), loadForeign()])).every(Boolean)}
            title={`重新讀取（盤後資料，每個交易日${inUs ? '美股收盤半小時' : '約 14:30 '}後更新一次）`}
            className="text-xs px-3 py-1.5 rounded-xl font-semibold"
          />
        }
      />

      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0" aria-label="掃描範圍">
        {SCOPES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={scope === id}
            onClick={() => {
              setScope(id);
              setLimit(PAGE);
              setIndustry(''); // 台股和美股的產業名稱不同，換範圍就重選
            }}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
              scope === id ? 'border-sky-400/60 bg-sky-500/15 text-sky-200' : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            {label}
          </button>
        ))}
      </fieldset>

      {error && (
        <div role="alert" className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          讀取失敗：{error}
          {data && '（下面仍是上次讀到的結果）'}
        </div>
      )}
      {data?.warning && <div className="text-xs text-amber-200">{data.warning}</div>}

      {!data && !error && (
        <div className="ta-card rounded-2xl px-5 py-8 text-center text-sm text-slate-300" role="status">
          <span className="ta-spin inline-block mr-2" aria-hidden="true">
            ↻
          </span>
          {inUs ? '讀取美股大型股日 K 中…' : '讀取全市場盤後資料中…'}
          <p className="mt-2 mb-0 text-xs text-slate-400">
            {inUs
              ? '每個交易日第一次查要逐檔下載 500 檔，約半分鐘；同一天再看就很快。'
              : '第一次使用要補最近 14 個交易日，約半分鐘；之後資料存在本機，幾秒內就好。'}
            {progress.total > 1 && `已完成 ${progress.done}／${progress.total} ${inUs ? '檔' : '天'}。`}
          </p>
        </div>
      )}

      {data && (
        <>
          {foreignKey && (
            <div className="text-xs text-slate-400" role="status">
              {!foreign
                ? '美股等非台股逐檔查詢中…'
                : foreign.error
                  ? `非台股查詢失敗：${foreign.error}`
                  : `非台股查了 ${foreign.scanned} 檔${foreign.errors.length ? `，查不到：${foreign.errors.map((x) => x.symbol).join('、')}` : ''}${foreign.skipped ? `，超過上限的 ${foreign.skipped} 檔沒查` : ''}`}
            </div>
          )}
          {(['bull', 'bear'] as const).map((bias) => (
            <section key={bias} className="space-y-2">
              <h3 className="m-0 text-[13px] font-bold text-slate-200">{bias === 'bull' ? '偏多型態' : '偏空型態'}</h3>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5">{patterns.filter((p) => p.bias === bias).map(card)}</div>
            </section>
          ))}

          {current && (
            <PCard title={`${current.name}出現之後，過去怎麼走？`} sub="歷史統計">
              <StatsTable stats={current.stats} base={data.base} note={data.stats_note} />
              <p className="m-0 text-xs leading-relaxed text-slate-300">
                長紅、長黑各有約一萬次，結果和「任何一天買進」幾乎一樣。其他型態只有幾百次或更少，差距可能只是巧合，
                {inUs
                  ? '例如多頭吞噬之後看起來比較好，但十年只出現一百多次。'
                  : '而且方向常和名稱相反（例如多頭吞噬之後 5 天上漲的比例反而比較低）。'}
                適合拿來找當天波動明顯的股票，不適合單獨當買賣訊號。
              </p>
            </PCard>
          )}

          {current && (
            <PCard title={`${current.name}${industry ? `・${industry}` : ''}：${list.length} 檔`} sub="依成交金額排序，點一列看那一檔">
              <p className="m-0 text-xs leading-relaxed text-slate-300">
                <b className="text-slate-100">採用的規則：</b>
                {current.rule}
              </p>
              {(current.rows.length > 0 || industry) && (
                <IndustryChips
                  rows={current.rows}
                  value={industry}
                  onPick={(v) => {
                    setIndustry(v);
                    setLimit(PAGE);
                  }}
                />
              )}
              {(data.industry_warning || foreign?.industry_warning) && (
                <p className="m-0 text-xs text-amber-200">{data.industry_warning || foreign?.industry_warning}</p>
              )}
              {current.rows.length > 0 && !list.length && (
                <p className="m-0 py-4 text-center text-xs text-slate-400">{industry}今天沒有股票符合這個型態，可以換別的型態或點「全部產業」。</p>
              )}
              {!current.rows.length && (
                <p className="m-0 py-4 text-center text-xs text-slate-400">
                  {scope === 'all' || inUs ? '這天沒有股票符合。條件較嚴的型態，有些日子一檔都沒有是正常的。' : '這個範圍裡今天沒有股票符合。'}
                </p>
              )}
              <ul className="m-0 grid list-none gap-x-8 p-0 xl:grid-cols-2">
                {list.slice(0, limit).map((r) => (
                  <li key={`${r.market}-${r.symbol}`} className="border-t border-white/5">
                    <button
                      type="button"
                      onClick={() => openInWatch(r.symbol)}
                      className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_4.5rem] sm:grid-cols-[minmax(0,1fr)_6rem_5rem_7rem] items-center gap-3 rounded-lg px-2 py-2.5 text-left text-[13px] hover:bg-white/5"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-slate-100">{r.name || r.symbol}</span>
                        <span className="block text-[11.5px] text-slate-400">
                          {r.name ? `${r.symbol}・` : ''}
                          {r.market}
                          {r.industry ? `・${r.industry}` : r.etf ? '・ETF' : ''}
                          {r.date !== data.date ? `・${r.date}` : ''}
                        </span>
                      </span>
                      <span className="mono text-right text-slate-100">{fmt(r.price)}</span>
                      <span className={`mono text-right ${colorOf(r.change_pct)}`}>
                        {r.change_pct == null ? <span className="text-slate-400">除權息</span> : signed(r.change_pct, 2, '%')}
                      </span>
                      <span className="mono hidden text-right text-xs text-slate-400 sm:block">{money(r)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {list.length > limit && (
                <button
                  type="button"
                  onClick={() => setLimit((n) => n + PAGE * 2)}
                  className="w-full rounded-xl border border-white/10 bg-white/5 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  顯示更多（還有 {list.length - limit} 檔）
                </button>
              )}
            </PCard>
          )}

          <PCard title="資料與限制" defaultCollapsed>
            <ul className="m-0 space-y-1.5 pl-5 text-xs leading-relaxed text-slate-300">
              <li>來源：{data.source}。盤中不會變動。</li>
              {!!data.failed?.length && <li>這次查不到：{data.failed.join('、')}。</li>}
              <li>
                產業別：{inUs ? 'Yahoo 的 11 大類股（科技、金融、醫療保健…），和熱力圖相同。' : '台股用證交所、櫃買中心的官方分類，ETF 另列；美股等用 Yahoo 的 11 大類股。'}
                歷史統計是整個型態一起算的，沒有依產業分開。
              </li>
              <li>同名型態沒有統一的定義，各家軟體門檻不同，所以檔數會和其他 App 不一樣。</li>
              <li>只看形狀，不看之前是漲勢或跌勢，也不看成交量；成交很少的股票也會列出，請留意成交金額。</li>
              {inUs ? (
                <li>只掃市值前 500 大的普通股與 ADR，用還權日 K，除權息與拆股不會誤判。特別股、公司債、權證與 ETF 不在範圍內；其他美股可加入自選股，再切到「我的自選股」查。</li>
              ) : (
                <>
                  <li>
                    最近 3 天內有除權息或減資恢復交易的 {fmt(data.adjusted, 0)} 檔，價格和前一天不能直接比，跨過那天的型態不判。
                  </li>
                  <li>權證、ETN、特別股不在範圍內。自選股與持股裡的美股、港股等逐檔查，用還權日 K、已收盤的那一天。</li>
                </>
              )}
            </ul>
          </PCard>
        </>
      )}
    </div>
  );
}

export { PatternScreenerPage };
