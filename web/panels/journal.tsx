// 交易檢討：交易日誌教練
import { bus } from '../bus';
import { notifySaved, notifySavedLater } from '../sync_store';
import { DEFAULT_JOURNAL } from '../config';
import { Tip, colorOf, curUnit, currencyOf, fmt } from '../ui';
import { AiExplain } from '../ai_store';
import { PCard, PageHead } from '../pages/card_box';
import { TradeFlow } from '../pages/trade_flow';
import { Donut, LinesChart, Scatter, VBars } from '../pages/mini_charts';
import { loadPortfolio, nextTradeId, setJournal, setOrders, usePortfolio } from '../portfolio_store';

const { useState } = React;

// 交易紀錄來源：我的（模擬成交／匯入）或 範例；可貼 CSV 匯入真實券商對帳單
function JournalSource({ m5Source, setM5Source, setM5Entries, runMod5 }) {
  const { journal, holdings } = usePortfolio();
  const [csv, setCsv] = useState('');
  const [msg, setMsg] = useState('');
  const importCsv = () => {
    const rows = csv
      .split(/\r?\n/)
      .map((l) => l.split(/[,\t]/).map((x) => x.trim()))
      .filter((c) => c.length >= 6 && Number(c[2]) > 0 && Number(c[4]) > 0 && Number(c[5]) > 0)
      .map((c, i) => ({
        trade_id: `#${String(Number(nextTradeId(journal).slice(1)) + i).padStart(2, '0')}`,
        symbol: c[0].toUpperCase(),
        entry_time: c[1],
        entry_price: Number(c[2]),
        exit_time: c[3],
        exit_price: Number(c[4]),
        shares: Number(c[5]),
        emotion_score: 0,
        source: 'CSV 匯入',
      }));
    if (!rows.length) {
      const m = '沒有匯入：沒有讀到有效列。格式：代號,買進日期,買進價,賣出日期,賣出價,股數';
      setMsg(m);
      bus.toast?.(`⚠️ ${m}`);
      return;
    }
    const next = [...journal, ...rows];
    setJournal(next);
    setM5Source('mine');
    setM5Entries(next);
    setCsv('');
    setMsg(`已匯入 ${rows.length} 筆`);
    notifySaved(`已匯入 ${rows.length} 筆交易紀錄`);
  };
  return (
    <div
      className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 space-y-2 text-xs"
      data-tour="mod5-source"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-slate-400">交易紀錄來源：</span>
        {[
          ['mine', `我的交易紀錄（已平倉 ${journal.length} 筆、持股 ${holdings.length} 檔）`],
          ['sample', '內建範例'],
        ].map(([k, label]) => (
          <button
            type="button"
            key={k}
            onClick={() => {
              setM5Source(k);
              const nextList = k === 'mine' ? journal : DEFAULT_JOURNAL;
              setM5Source(k);
              setM5Entries(nextList);
              if (nextList.length || (k === 'mine' && holdings.length))
                setTimeout(() => runMod5(nextList, k), 50);
              bus.toast?.(
                k === 'mine'
                  ? `ℹ️ 已改用我的交易紀錄（${journal.length} 筆）`
                  : 'ℹ️ 已改用內建範例（不會動到你的交易紀錄）',
              );
            }}
            className={`px-3 py-1 rounded-lg border cursor-pointer ${
              m5Source === k
                ? 'bg-sky-500/20 border-sky-400 text-white'
                : 'border-slate-700 text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
        <span className={m5Source === 'mine' ? 'text-emerald-300' : 'text-amber-300'}>
          {m5Source === 'mine'
            ? '✅ 分析你的已平倉交易（模擬成交賣出或匯入）；持股另外列在「持有中部位」，不算進勝率'
            : '⚠️ 範例資料，不是你的交易'}
        </span>
        <button
          type="button"
          onClick={() => {
            bus._pendingWatch = { listTab: 'hold', rightTab: 'quote' };
            bus.goTab?.('watch');
          }}
          className="ml-auto px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          ← 回到看盤模擬下單
        </button>
        <span className="hidden"></span>
      </div>
      <div className="text-slate-500">
        我的交易紀錄來自：看盤頁模擬下單「賣出成交」自動寫入，或下方貼上券商對帳單 CSV。
        買進成交會加入「我的持股」，在下方「持有中部位」看帳面損益；賣出後才算一筆完整交易。每筆模擬成交（含買進）的明細在「下單紀錄」頁。
      </div>
      <details>
        <summary className="cursor-pointer text-slate-300">貼上 CSV 匯入真實交易</summary>
        <textarea
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          rows={4}
          placeholder={
            '每行一筆：代號,買進日期,買進價,賣出日期,賣出價,股數\n2330,2026-08-01,2200,2026-08-20,2250,1000'
          }
          aria-label="交易紀錄 CSV"
          className="w-full mt-2 bg-slate-950 border border-slate-700 rounded p-2 font-mono text-white"
        />
        <div className="flex items-center gap-2 mt-1">
          <button
            type="button"
            onClick={importCsv}
            className="px-3 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white cursor-pointer"
          >
            匯入
          </button>
          <button
            type="button"
            onClick={() => runMod5()}
            className="px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
          >
            匯入後診斷
          </button>
          {msg && <span className="text-slate-300">{msg}</span>}
        </div>
      </details>
    </div>
  );
}

// 這頁的功能說明（預設收合）
function JournalHelp() {
  const H = ({ children }) => <b className="text-white">{children}</b>;
  return (
    <details className="bg-slate-900/70 border border-slate-800 rounded-2xl px-5 py-3 text-xs text-slate-300">
      <summary className="cursor-pointer font-semibold text-slate-200 select-none">📘 這頁怎麼用（功能說明）</summary>
      <div className="mt-3 space-y-3 leading-relaxed">
        <p>
          <H>這頁在做什麼</H>：把你過去的交易拿來「檢討」：算出勝率、賺賠比等成績，找出常見的壞習慣（例如虧損不停損、賠了就加碼），
          再產生 3 條可以直接照做的個人交易規則，貼到看盤頁的下單面板，每次下單前提醒你。
        </p>
        <div>
          <H>資料從哪來</H>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            <li>
              <b>已平倉交易</b>（上方表格）：看盤頁模擬下單「賣出」成交時自動寫入，或展開「貼上 CSV 匯入真實交易」貼券商對帳單。
              只有買進又賣出的完整交易才算進成績。
            </li>
            <li>
              <b>持有中部位</b>：你「我的持股」裡還沒賣的股票，用最新收盤價算帳面損益與持有天數，<b>只顯示、不算進成績</b>
              （還沒賣，賺賠還沒確定）。買進成交只會加到持股，等賣出才會變成一筆交易。
            </li>
            <li>
              <b>內建範例</b>：沒有自己的紀錄時可切換來看功能長什麼樣子，不會存檔、也不會改到你的資料。
            </li>
          </ul>
        </div>
        <div>
          <H>使用步驟</H>
          <ol className="list-decimal pl-5 mt-1 space-y-0.5">
            <li>在看盤頁模擬下單（或匯入 CSV），累積幾筆已賣出的交易，筆數越多結果越可信（建議 10 筆以上）。</li>
            <li>需要時可在表格修改「情緒(1-10)」：那筆交易讓你多煎熬，8 分以上代表抱得很痛苦。</li>
            <li>「手續費＋稅」可以改成券商對帳單上的實際金額，淨損益與報酬率會自動重算，下單紀錄那筆賣出也會一起更新。</li>
            <li>按「執行交易診斷」，看成績、偏誤與 3 條規則。</li>
            <li>規則會自動帶到下單面板的「規則確認下單」，每次下單前要逐條勾選確認。</li>
          </ol>
        </div>
        <div>
          <H>成績怎麼看</H>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            <li><b>勝率</b>：賺錢的筆數 ÷ 總筆數。勝率高不一定賺錢，要和賺賠比一起看。</li>
            <li><b>賺賠比</b>：平均每筆賺的金額 ÷ 平均每筆賠的金額。大於 1 代表賺的時候比賠的時候多。</li>
            <li><b>期望值</b>：平均每筆交易的淨損益。長期為正才是會賺錢的做法。</li>
            <li><b>幣別</b>：全部是同一種幣別時用原幣計算；台股、美股都有時，會先用目前匯率換成台幣再算賺賠比與期望值（不含買賣當時的匯差）。表格裡每筆仍是該檔的原幣。</li>
            <li>
              <b>賣飛率</b>：賺錢賣出後 5 個交易日內又漲超過 5% 的比例，用真實日 K 計算（表格的「出場後5日高點」）。
              太高代表常常抱不住贏家。
            </li>
          </ul>
        </div>
        <div>
          <H>會抓哪些壞習慣</H>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            <li><b>處置效應（凹單）</b>：虧損超過 10% 還抱著（持有 5 天以上，或情緒分數 8 分以上）。</li>
            <li><b>報復性交易</b>：上一筆賠錢後，下一筆的股數直接放大到 2 倍以上（前後兩筆幣別不同時，改比換成台幣的買進金額）。</li>
          </ul>
          <p className="mt-1">每個偏誤都會標出是哪幾筆交易（例如 #03、#08），方便你回頭看當時的情況。</p>
        </div>
        <p>
          <H>3 條個人規則怎麼來</H>：有設定 AI 時由 AI 依你的成績與偏誤撰寫，每條都會檢查有沒有具體數字門檻，
          不合格的會請 AI 重寫；AI 沒開或寫不出來時，改用<b>依你的交易紀錄計算</b>的規則
          （例如停損線取你的平均獲利幅度），每條都附「算法」與「依據」。每條規則旁標示來源（AI／依資料計算）。
          還沒有已賣出的交易時不會產生規則，也不會改動下單面板原本的規則。
        </p>
        <p>
          <H>CSV 格式</H>：每行一筆「代號,買進日期,買進價,賣出日期,賣出價,股數」，例如
          <span className="font-mono text-slate-200"> 2330,2026-08-01,2200,2026-08-20,2250,1000</span>。
          損益、報酬率、持有天數會自動計算。
        </p>
        <p className="text-slate-400">
          所有紀錄只存在你這台電腦（data/userdata.json）。有設定 AI 時：產生規則只送成績與偏誤摘要（含相關交易編號與代號）；按頁面最下方「AI 解讀」會把這頁的成績、交易明細與持有中部位送給你設定的 AI 服務（本機模型則不離開電腦）。
        </p>
      </div>
    </details>
  );
}

// 整張圖用同一種 X 軸：每筆都有持有天數才用天數，其次情緒分數，都沒有就用交易序號（不能一張圖混兩種單位）
function holdAxis(entries: any[]): { label: string; xOf: (e: any, i: number) => number } {
  const days = (en: any) => {
    if (Number(en.holding_days) > 0) return Number(en.holding_days);
    const d1 = Date.parse(String(en.entry_time || ''));
    const d2 = Date.parse(String(en.exit_time || ''));
    return Number.isFinite(d1) && Number.isFinite(d2) && d2 >= d1 ? Math.max(1, Math.round((d2 - d1) / 86400000)) : null;
  };
  if (entries.every((e) => days(e) != null)) return { label: '持有天數', xOf: (e) => days(e) as number };
  if (entries.every((e) => Number(e.emotion_score) > 0)) return { label: '情緒分數(1-10)', xOf: (e) => Number(e.emotion_score) };
  return { label: '交易序號', xOf: (_e, i) => i + 1 };
}

// 跟後端 is_open_entry 同一條規則：持有中的部位不算進圖表
const isClosedEntry = (e: any) => {
  const xd = String(e.exit_time ?? '').trim();
  if (['', '持有中', 'None'].includes(xd)) return false;
  return /^\d{4}-\d{2}-\d{2}/.test(xd) || e.side !== 'BUY';
};

function JournalChartsRow({ m5Data, m5Entries: tableEntries }: { m5Data: any; m5Entries: any[] }) {
  // 圖表和上面的成績都看同一次診斷的結果（後端補好報酬率的版本），不看表格裡還沒重算的編輯
  const m5Entries = (m5Data.entries_used || tableEntries).filter(isClosedEntry);
  const winHit = m5Entries.filter((e) => {
    const r = Number(e.return_pct || 0);
    const soldEarly =
      e.high_5d_after_exit && e.exit_price && (e.high_5d_after_exit - e.exit_price) / e.exit_price >= 0.05;
    return r > 0 && !soldEarly;
  }).length;
  const winEarly = m5Entries.filter((e) => {
    const r = Number(e.return_pct || 0);
    const soldEarly =
      e.high_5d_after_exit && e.exit_price && (e.high_5d_after_exit - e.exit_price) / e.exit_price >= 0.05;
    return r > 0 && soldEarly;
  }).length;
  const lossSmall = m5Entries.filter((e) => Number(e.return_pct || 0) <= 0 && Number(e.return_pct || 0) > -10).length;
  const lossBig = m5Entries.filter((e) => Number(e.return_pct || 0) <= -10).length;

  let acc = 0;
  const cumVals = m5Entries.map((e) => {
    acc += Number(e.return_pct || 0);
    return Number(acc.toFixed(2));
  });
  const cumLabels = m5Entries.map((e) => String(e.trade_id || ''));

  const vbarItems = m5Entries.map((e) => ({
    label: String(e.trade_id || ''),
    value: Number(e.return_pct || 0),
  }));

  const axis = holdAxis(m5Entries);
  const xLabel = axis.label;
  const dots = m5Entries.map((e, i) => {
    const y = Number(e.return_pct || 0);
    return {
      id: String(e.trade_id || i),
      label: `${e.trade_id} ${e.symbol}`,
      x: axis.xOf(e, i),
      y,
      color: y >= 0 ? 'var(--up)' : 'var(--down)',
    };
  });

  return (
    <>
      <PCard
        id="mod5-kpi"
        span={4}
        title="檢討成績"
        sub={`已平倉 ${m5Entries.length} 筆`}
      >
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3">
            <div className="text-slate-400 flex items-center gap-1">
              <span>交易勝率 (Win Rate)</span>
              <Tip text="賺錢的交易筆數 ÷ 總交易筆數。" />
            </div>
            <div className="mono text-lg font-extrabold text-sky-300 mt-1">
              {m5Data.statistics?.win_rate_pct}%
            </div>
          </div>
          <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3">
            <div className="text-slate-400 flex items-center gap-1">
              <span>賺賠比 (Payoff Ratio)</span>
              <Tip text="平均每筆獲利 ÷ 平均每筆虧損。賺賠比 2＝賺的時候平均是賠的時候的 2 倍；勝率不到一半，只要賺賠比夠高也能獲利。" />
            </div>
            <div className="mono text-lg font-extrabold text-amber-300 mt-1">
              {m5Data.statistics?.payoff_ratio}
            </div>
          </div>
          <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3">
            <div className="text-slate-400 flex items-center gap-1">
              <span>單筆期望值 (Expectancy)</span>
              <Tip text="平均每筆交易的淨損益。大於 0 代表長期平均下來每筆是賺的。只有一種幣別時用原幣；台股、美股都有時，先用目前匯率換成台幣再平均。" />
            </div>
            <div className={`mono text-lg font-extrabold mt-1 ${colorOf(m5Data.statistics?.expectancy)}`}>
              {m5Data.statistics?.expectancy == null ? '--' : fmt(m5Data.statistics.expectancy)}{' '}
              <span className="text-xs font-semibold">{curUnit(m5Data.statistics?.amount_currency)}</span>
            </div>
          </div>
          <div className="rounded-xl bg-white/[0.025] border border-white/[0.06] p-3">
            <div className="text-slate-400 flex items-center gap-1">
              <span>出場後 5 日賣飛率</span>
              <Tip text="獲利出場後 5 個交易日內，最高價又比出場價高 5% 以上的比例（用真實日 K 判斷）。偏高代表常常賣太早。" />
            </div>
            <div className="mono text-lg font-extrabold text-amber-300 mt-1">
              {m5Data.statistics?.sold_too_early_ratio_pct}%
            </div>
          </div>
        </div>
        {m5Data.statistics?.amount_converted && (
          <div className="mt-2.5 text-[11px] text-slate-400 leading-relaxed">
            有多種幣別，賺賠比與期望值已換成台幣計算（
            {Object.entries(m5Data.statistics.amount_fx_rates || {})
              .map(([c, r]) => `${c} ${r == null ? '取不到匯率' : fmt(r, 3)}`)
              .join('、')}
            ）
            {m5Data.statistics.amount_excluded_trade_ids?.length > 0 &&
              `；${m5Data.statistics.amount_excluded_trade_ids.join('、')} 沒有匯率，未計入金額`}
            {m5Data.statistics.amount_fx_warning && (
              <div className="text-amber-300">⚠️ {m5Data.statistics.amount_fx_warning}</div>
            )}
          </div>
        )}
      </PCard>

      <PCard
        id="mod5-donut"
        span={4}
        title="勝負與賣飛分布"
        sub="獲利達標／賣飛／停損／凹單"
      >
        <Donut
          items={[
            { label: '獲利達標', value: winHit, color: 'var(--up)' },
            { label: '獲利賣飛', value: winEarly, color: 'var(--ch-amber2)' },
            { label: '小虧停損', value: lossSmall, color: 'var(--down)' },
            { label: '凹單大虧(≤-10%)', value: lossBig, color: 'var(--ch-purple)' },
          ]}
          size={148}
          center={`${m5Data.statistics?.win_rate_pct ?? 0}%`}
          sub="勝率"
          label="勝負與賣飛分布圓餅圖"
        />
      </PCard>

      <PCard
        id="mod5-cum"
        span={4}
        title="累積報酬曲線"
        sub="逐筆報酬率累加走勢"
      >
        {cumVals.length >= 2 ? (
          <LinesChart
            series={[{ name: '累積報酬%', values: cumVals, color: 'var(--ch-blue)', fill: true }]}
            labels={cumLabels}
            height={148}
            unit="%"
            zeroLine
            label="累積報酬曲線圖"
          />
        ) : (
          <div className="text-xs text-slate-500">至少需要 2 筆交易才能繪製累積曲線</div>
        )}
      </PCard>

      <PCard
        id="mod5-vbars"
        span={6}
        title="每筆交易報酬分布"
        sub="觀察大賺與大賠是否不對稱"
      >
        <VBars items={vbarItems} height={160} unit="%" label="每筆交易報酬直條圖" />
      </PCard>

      <PCard
        id="mod5-scatter"
        span={6}
        title={`${xLabel} × 報酬率`}
        sub="觀察虧損單是否抱太久或情緒過高"
      >
        {dots.length >= 2 ? (
          <Scatter
            dots={dots}
            label={`${xLabel}與報酬率散佈圖`}
            xLabel={xLabel}
            yLabel="報酬%"
          />
        ) : (
          <div className="text-xs text-slate-500">至少需要 2 筆交易才能繪製散佈圖</div>
        )}
      </PCard>
    </>
  );
}

// 改手續費＋稅：有進出場價就照模擬成交的算法重算淨損益與報酬率（(出場價 − 進場價) × 股數 − 費用）
const withFees = (en, fees) => {
  const entry = Number(en.entry_price);
  const exit = Number(en.exit_price);
  const shares = Number(en.shares);
  if (!(entry > 0) || !(exit > 0) || !(shares > 0)) return { ...en, fees };
  const net = Math.round(((exit - entry) * shares - fees) * 100) / 100;
  return { ...en, fees, net_pnl: net, return_pct: Math.round((net / (entry * shares)) * 10000) / 100 };
};

function Mod5Panel({ ctx }) {
  const { m5Data, m5Entries, m5Loading, m5Source, runMod5, setM5Entries, setM5Source } = ctx;
  // 「我的交易紀錄」模式：表格就是交易紀錄本身，改動立刻存回（否則回看盤頁成交後再診斷，會用舊表格蓋掉新紀錄）
  // msg：要通知的內容；逐字修改用延遲通知（停手 1 秒才提示一次），刪除等一次性動作立即通知
  const edit = (next, msg, immediate = false) => {
    setM5Entries(next);
    if (m5Source === 'mine') {
      setJournal(next);
      if (msg)
        (immediate ? notifySaved : (m) => notifySavedLater('m5-edit', m))(
          msg,
        );
    } else if (msg) {
      bus.toast?.(`ℹ️ ${msg}（目前是內建範例，只在這次畫面有效，不會存檔）`);
    }
  };
  return (
    <div className="space-y-3.5">
      <PageHead
        title="交易檢討"
        desc="依你的已平倉交易計算勝率、賺賠比與期望值，自動偵測交易偏誤並產生 3 條個人化改善規則。"
        right={
          <>
            <button
              type="button"
              onClick={() => bus.openAiDrawer?.('mod5')}
              className="text-xs px-3 py-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-violet-500 text-white font-semibold shadow-lg shadow-indigo-500/20 cursor-pointer"
            >
              ✦ AI 交易教練分析
            </button>
            <button
              type="button"
              onClick={() => runMod5()}
              disabled={m5Loading}
              className="text-xs px-3 py-1.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-slate-100 font-semibold cursor-pointer"
            >
              {m5Loading ? '診斷中...' : '↻ 執行交易診斷'}
            </button>
          </>
        }
      />
      <TradeFlow current="review" />
      <JournalHelp />
      <JournalSource
        m5Source={m5Source}
        setM5Source={setM5Source}
        setM5Entries={setM5Entries}
        runMod5={runMod5}
      />

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
        {m5Data && m5Data.closed_trades_used === 0 && (
          <div className="md:col-span-12 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-xs text-sky-100 leading-relaxed">
            ℹ️ 還沒有已賣出（平倉）的交易，所以勝率、賺賠比、行為偏誤與個人規則先不計算。
            下方「持有中部位」是你目前持股的帳面損益；在看盤頁模擬「賣出」成交，或貼上券商對帳單 CSV 後，這裡就會開始分析。
          </div>
        )}

        {m5Data && m5Data.closed_trades_used !== 0 && (
          <>
            <JournalChartsRow m5Data={m5Data} m5Entries={m5Entries} />

            <PCard
              id="mod5-biases"
              span={6}
              title="偵測到之壞習慣與具體交割編號證據"
              sub="處置效應（凹單）／報復性交易"
              tip={<Tip text="處置效應＝賠錢單抱著不停損（虧損 ≥10% 且持有 ≥5 天，或情緒分數 ≥8）；報復性交易＝虧損後下一筆部位放大 2 倍以上想翻本（同幣別比股數，不同幣別比換成台幣的金額）。後面的編號就是證據交易。" />}
            >
              {(m5Data.detected_biases || []).map((b: any) => (
                <div
                  key={b.bias_name ?? b.bias_type}
                  className="bg-rose-950/25 border border-rose-500/30 rounded-xl p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-rose-300">
                      {b.bias_name ?? b.bias_type}
                    </span>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-rose-500/20 text-rose-200">
                      證據: {(b.evidence_trade_ids || b.evidence_trades || []).join(', ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-1.5 mb-0">{b.description}</p>
                </div>
              ))}
            </PCard>

            <PCard
              id="mod5-rules"
              span={6}
              title="3 條量化改善規則"
              sub="自動同步至看盤頁下單前勾選確認"
              tip={<Tip text="每條規則都要有明確數字門檻與動作，才能真的執行。用你的交易紀錄產生後，會同步成下單前必須勾選的清單。" />}
            >
              {(m5Data.personalized_3_rules || []).map((rule: any) => (
                <div
                  key={rule.rule_number ?? rule.rule_name}
                  className="bg-emerald-950/20 border border-emerald-500/30 rounded-xl p-3 text-xs text-emerald-100 leading-relaxed space-y-1"
                >
                  <div className="font-bold text-emerald-300">
                    規則 {rule.rule_number}：{rule.rule_name}
                    {rule.source && (
                      <span
                        className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-normal ${
                          rule.source === 'AI'
                            ? 'bg-sky-500/20 text-sky-200'
                            : 'bg-slate-700/60 text-slate-300'
                        }`}
                      >
                        {rule.source}
                      </span>
                    )}
                    <span className="ml-2 text-[10px] font-normal text-emerald-400/80">
                      針對：{rule.target_bias}
                    </span>
                    {rule.evidence && (
                      <span className="block text-[10px] font-normal text-emerald-400/70">
                        依據：{rule.evidence}
                      </span>
                    )}
                    {rule.formula && (
                      <span className="block text-[10px] font-normal text-sky-300/80">
                        算法：{rule.formula}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-emerald-400">當</span> {rule.condition}
                  </div>
                  <div>
                    <span className="text-emerald-400">就</span> {rule.action}
                  </div>
                </div>
              ))}
            </PCard>
          </>
        )}

        <PCard
          id="mod5-records"
          span={12}
          title="交易紀錄"
          sub="資料狀態：見上方「交易紀錄來源」；統計與偏誤偵測由程式計算，規則來源會另外標示"
          right={
            <div className="flex gap-2">
              {m5Source !== 'mine' && (
                <button
                  type="button"
                  title="加一筆範例交易（只在內建範例模式；你的交易請用模擬成交或 CSV 匯入）"
                  onClick={() => {
                    bus.toast?.('ℹ️ 已新增一筆範例交易（範例模式只在這次畫面有效，不會存檔）');
                    setM5Entries([
                      ...m5Entries,
                      {
                        trade_id: nextTradeId(m5Entries),
                        symbol: '2330',
                        entry_time: '09:03',
                        exit_time: '10:15',
                        entry_price: 1060.0,
                        exit_price: 1030.0,
                        shares: 2000,
                        net_pnl: -60000.0,
                        return_pct: -2.8,
                        emotion_score: 9,
                        high_5d_after_exit: 1055.0,
                      },
                    ]);
                  }}
                  className="text-xs px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-sky-300 border border-white/10 cursor-pointer"
                >
                  + 新增一筆範例交易
                </button>
              )}
              <button
                type="button"
                onClick={() => runMod5()}
                disabled={m5Loading}
                className="text-xs px-3 py-1 rounded-lg bg-gradient-to-r from-sky-500 to-violet-500 text-white font-semibold cursor-pointer"
              >
                {m5Loading ? '診斷中...' : '執行交易診斷'}
              </button>
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 px-1.5">編號</th>
                  <th className="py-2 px-1.5">標的</th>
                  <th className="py-2 px-1.5">進場時間</th>
                  <th className="py-2 px-1.5">進場價</th>
                  <th className="py-2 px-1.5">出場/現價</th>
                  <th className="py-2 px-1.5">股數</th>
                  <th className="py-2 px-1.5">
                    手續費＋稅
                    <Tip text="改成券商對帳單上的實際金額（手續費＋交易稅，同一個幣別）。有進出場價的交易會自動重算淨損益與報酬率，下單紀錄裡對應的賣出那筆也會一起更新。" />
                  </th>
                  <th className="py-2 px-1.5">淨損益</th>
                  <th className="py-2 px-1.5">報酬率%</th>
                  <th className="py-2 px-1.5">情緒(1-10)</th>
                  <th className="py-2 px-1.5">出場後5日高點</th>
                  <th className="py-2 px-1.5">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {m5Entries.length === 0 && (
                  <tr>
                    <td colSpan={12} className="py-4 px-2 text-center text-slate-400 whitespace-normal font-sans">
                      這裡只列已賣出（平倉）的交易，目前還沒有。
                      {(m5Data?.open_positions || []).length > 0 &&
                        `你的 ${m5Data.open_positions.length} 檔持股列在下方「持有中部位」；`}
                      每一筆買進（含我的持股新增、匯入）的明細在
                      <button type="button" onClick={() => bus.goTab?.('orders')} className="mx-1 text-sky-300 underline cursor-pointer">
                        下單紀錄
                      </button>
                      頁。
                    </td>
                  </tr>
                )}
                {m5Entries.map((en, idx) => (
                  <tr key={en.trade_id}>
                    <td className="py-1.5 px-1.5 font-bold text-amber-300">
                      {en.trade_id}
                      {en.source && (
                        <span className="ml-1 text-[10px] font-normal text-slate-400">
                          ({en.source})
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="text"
                        value={en.symbol}
                        onChange={(e) => {
                          const next = [...m5Entries];
                          next[idx] = { ...next[idx], symbol: e.target.value };
                          edit(next, `已儲存交易紀錄 ${en.trade_id} 的修改`);
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-24 text-white"
                      />
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="text"
                        value={en.entry_time}
                        onChange={(e) => {
                          const next = [...m5Entries];
                          next[idx] = {
                            ...next[idx],
                            entry_time: e.target.value,
                          };
                          edit(next, `已儲存交易紀錄 ${en.trade_id} 的修改`);
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-24 text-white"
                      />
                    </td>
                    <td className="py-1.5 px-1.5 text-slate-300">{en.entry_price ?? '-'}</td>
                    <td className="py-1.5 px-1.5 text-slate-300">{en.exit_price ?? '-'}</td>
                    <td className="py-1.5 px-1.5">{en.shares}</td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={en.fees ?? 0}
                        aria-label={`交易紀錄 ${en.trade_id} 的手續費＋稅`}
                        onChange={(e) => {
                          const fees = Number(e.target.value);
                          if (!(fees >= 0)) return; // 負數或非數字不存
                          const next = [...m5Entries];
                          next[idx] = withFees(next[idx], fees);
                          edit(next, `已儲存交易紀錄 ${en.trade_id} 的手續費＋稅`);
                          // 下單紀錄裡同一筆賣出（trade_id 相同）跟著更新，兩邊數字才對得起來
                          if (m5Source === 'mine') {
                            const { orders } = loadPortfolio();
                            const t = next[idx];
                            if (orders.some((o) => o.side === 'SELL' && o.trade_id === t.trade_id))
                              setOrders(
                                orders.map((o) =>
                                  o.side === 'SELL' && o.trade_id === t.trade_id
                                    ? { ...o, fees: t.fees, net_pnl: t.net_pnl, return_pct: t.return_pct }
                                    : o,
                                ),
                              );
                          }
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-20 text-white"
                      />
                    </td>
                    <td className={`py-1.5 px-1.5 font-bold ${colorOf(en.net_pnl)}`}>
                      {en.net_pnl}
                      {en.net_pnl != null && <span className="ml-1 text-[10px] font-normal text-slate-400">{curUnit(currencyOf(en.symbol))}</span>}
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="number"
                        step="0.5"
                        value={en.return_pct}
                        onChange={(e) => {
                          const next = [...m5Entries];
                          next[idx] = {
                            ...next[idx],
                            return_pct: Number(e.target.value),
                          };
                          edit(next, `已儲存交易紀錄 ${en.trade_id} 的修改`);
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-16 text-white"
                      />
                    </td>
                    <td className="py-1.5 px-1.5">
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={en.emotion_score}
                        onChange={(e) => {
                          const next = [...m5Entries];
                          next[idx] = {
                            ...next[idx],
                            emotion_score: Number(e.target.value),
                          };
                          edit(next, `已儲存交易紀錄 ${en.trade_id} 的修改`);
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-14 text-amber-300"
                      />
                    </td>
                    <td className="py-1.5 px-1.5">{en.high_5d_after_exit}</td>
                    <td className="py-1.5 px-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            m5Source === 'mine' &&
                            !window.confirm(
                              `確定刪除交易紀錄 ${en.trade_id}（${en.symbol}）？刪除後沒辦法復原。`,
                            )
                          ) {
                            bus.toast?.('ℹ️ 已取消，交易紀錄沒有變動');
                            return;
                          }
                          edit(
                            m5Entries.filter((_, i) => i !== idx),
                            `已刪除交易紀錄 ${en.trade_id}（${en.symbol}）`,
                            true,
                          );
                        }}
                        className="text-rose-400 hover:text-rose-300 cursor-pointer"
                      >
                        刪除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PCard>

        {(m5Data?.open_positions || []).length > 0 && (
          <PCard
            id="mod5-open"
            span={12}
            title={`持有中部位（${m5Data.open_positions.length} 檔，帳面損益）`}
            sub="不算進勝率與賺賠比，賣出成交後才會變成一筆完整交易"
            tip={<Tip text="還沒賣出的部位，用最新收盤價計算帳面損益與持有天數。不算進勝率、賺賠比與賣飛統計，賣出成交後才會變成一筆完整交易。" />}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono whitespace-nowrap">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-sans">
                    <th className="py-1.5 px-2">標的</th>
                    <th className="py-1.5 px-2">股數</th>
                    <th className="py-1.5 px-2">成本</th>
                    <th className="py-1.5 px-2">現價</th>
                    <th className="py-1.5 px-2">帳面損益</th>
                    <th className="py-1.5 px-2">報酬率</th>
                    <th className="py-1.5 px-2">持有天數</th>
                    <th className="py-1.5 px-2 font-sans">來源</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {m5Data.open_positions.map((o: any) => (
                    <tr key={`${o.symbol}-${o.trade_id}`}>
                      <td className="py-1.5 px-2 text-slate-200">{o.symbol}</td>
                      <td className="py-1.5 px-2">{Number(o.shares || 0).toLocaleString()}</td>
                      <td className="py-1.5 px-2">{o.entry_price}</td>
                      <td className="py-1.5 px-2">
                        {o.current_price ?? '--'}
                        {o.price_date && <span className="text-slate-500">（{o.price_date}）</span>}
                      </td>
                      <td className={`py-1.5 px-2 ${colorOf(o.net_pnl)}`}>
                        {o.net_pnl != null ? `${Number(o.net_pnl).toLocaleString()} ${curUnit(o.currency || currencyOf(o.symbol))}` : '--'}
                      </td>
                      <td className={`py-1.5 px-2 ${colorOf(o.return_pct)}`}>
                        {o.return_pct != null ? `${o.return_pct}%` : '--'}
                      </td>
                      <td className="py-1.5 px-2">{o.holding_days ?? '--'}</td>
                      <td className="py-1.5 px-2 font-sans text-slate-400">{o.source || '交易紀錄'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PCard>
        )}
      </div>

      {m5Data && m5Data.closed_trades_used !== 0 && (
        <AiExplain
          module="mod5"
          provenance={[
            JSON.stringify(m5Entries) === JSON.stringify(DEFAULT_JOURNAL)
              ? { text: '交易紀錄目前是內建範例，不是你的真實交易', sample: true }
              : { text: '交易紀錄來自你輸入的資料' },
          ]}
          data={m5Data}
        />
      )}
    </div>
  );
}

export { Mod5Panel };
