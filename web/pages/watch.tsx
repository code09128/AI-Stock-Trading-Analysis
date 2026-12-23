// 看盤頁：左側清單（自選股/ETF/持股）＋右側報價、分時圖、五檔、模擬下單
import { bus } from '../bus';
import { notifySaved, notifySavedLater } from '../sync_store';
import { DEFAULT_WATCH, LS_CART, LS_WATCH, marketSessionOpen, baseCode, colorOf, currencyOf, feeDiscount, fmt, intlFee, intlFeeCfg, isOnTick, isTW, localDate, marketName, marketOf, normSym, readLS, shownQuote, TRIAL_TIP, twFee, twSellTaxRate, twTick, tzOf, writeLS } from '../ui';
import { fillOrder, setHoldings, usePortfolio } from '../portfolio_store';
import { RefreshButton } from '../refresh_button';
import { Row, StarToggle, usePriceFlash } from './watch_parts';
import { SearchPalette } from './search_palette';
import { ExploreBar, ExploreRows, useRanking, useThemes } from './explore_list';
import { AlertsPanel, OverviewPanel, useAlerts } from './overview_alerts';
import { GreetingBar } from './watch_kpis';
import { CatChip, DividendCalendar, StockInfoPanel } from './stock_info_panel';
import { OrderPanel, orderLabel } from './order_panel';
import { HoldingsPanel } from './holdings_panel';
import { HeatmapPanel } from './heatmap';
import { CardBox, CardGrid, LayoutMenu, useCardLayout } from './card_box';
import type { CardDef } from './card_box';
import { ValuationCard } from './valuation_card';
import { AiDrawer } from './ai_drawer';
import { StockTabs } from './stock_tabs';
import { StockChart } from './stock_chart';
import { DepthBody, HoldBody, NewsBody, Ranges, StatsKpis } from './quote_cards';
import { HBars } from './mini_charts';
import { openSavings } from './savings_plan';
import { pollEvery } from '../desktop_bridge';
import { cachedJson } from '../fetch_cache';

const { useState, useEffect, useMemo, useCallback, useRef } = React;



// ---------- 看盤頁 ----------
// 行情分頁的卡片（順序＝預設順序；span 是 12 欄格線裡佔幾欄）
const CARD_DEFS: CardDef[] = [
  { id: 'chart', title: '分時走勢', span: 8 },
  // 開高低量改成卡片格線上方的一排大數字卡（StatsKpis）；今日／52 週區間併進五檔卡
  { id: 'depth', title: '五檔・區間', span: 4 },
  { id: 'order', title: '模擬下單', span: 8 },
  { id: 'hold', title: '我的持股', span: 4 },
  { id: 'news', title: '相關新聞', span: 8 },
  { id: 'profile', title: '基本資料・配息', span: 4 },
  { id: 'val', title: '估值參考', span: 8 },
];
const PROFILE_TABS = [
  ['basic', '基本資料'],
  ['fin', '財報'],
  ['div', '配息'],
  ['own', '持股結構'], // 只有美股顯示
];

// 檢視 → 所屬的頂層分頁；頂層分頁 → 點下去先顯示的檢視
const LIST_TOP: Record<string, string> = { watch: 'watch', overview: 'watch', hold: 'hold', div: 'hold' };
// 原本的第三個分頁「探索」（熱門漲跌、ETF 精選、主題榜）已併進右側「市場熱力」：熱力圖下方的排行
const LIST_TABS = [
  ['watch', '自選', 'watch'],
  ['hold', '我的持股', 'hold'],
] as const;
const MKT_LABEL: Record<string, string> = { ALL: '全部市場', TW: '台股', INTL: '美股' };
const CAT_LABEL: Record<string, string> = { ALL: '全部類型', STOCK: '股票', ETF: 'ETF', BOND: '債券' };
const SORT_LABEL: Record<string, string> = { default: '我的順序', chg: '漲幅大→小', chgAsc: '跌幅大→小', turn: '成交金額' };
const LS_LIST_MINI = 'tw_us_watch_list_mini_v1';
const LIST_VIEWS: Record<string, readonly (readonly [string, string, string])[]> = {
  watch: [
    ['watch', '清單', '價格、漲跌與走勢'],
    ['overview', '技術', '技術總覽：RSI、距月線、量比、趨勢'],
  ],
  hold: [
    ['hold', '持股', '持股、成本與損益'],
    ['div', '配息', '配息月曆：持股的除息月份與預估入帳'],
  ],
};

function WatchPage({ active = 'watch', goTab, techPanel, newsPanel, m1Ticker, m1Data, m2Data, m2Target, onSendToMod1, onSendToMod2, onSendHoldings, onShowTour }: any) {
  const [watch, setWatch] = useState(() => readLS(LS_WATCH, DEFAULT_WATCH));
  // 左側清單：頂層三個分頁（自選／持股／探索），每個分頁底下再分檢視。listTab 存的是「檢視」id，
  // 沿用舊的六個值，導覽與其他頁面送來的 { listTab } 指令不用改；只有 'alerts' 改成打開底部的提醒抽屜
  const [listTab, setListView] = useState('watch');
  const [alertsOpen, setAlertsOpen] = useState(false);
  // 舊的「探索」（listTab:'etf'）指令：導覽、說明頁或其他頁面送來的，改成打開右側「市場熱力」
  const setListTab = (id: string) =>
    id === 'alerts' ? setAlertsOpen(true) : id === 'etf' ? setRightTab('heatmap') : setListView(id);
  const listTop = LIST_TOP[listTab] || 'watch';
  // 探索分頁：市場、榜單種類（ETF 精選也是其中一種）、主題（產業鏈 id）
  const [exploreMarket, setExploreMarket] = useState('TW');
  const [exploreKind, setExploreKind] = useState('gain');
  const [exploreTheme, setExploreTheme] = useState('');
  const [rightTab, setRightTab] = useState('quote');
  // 排行（原本左側「探索」）放在「市場熱力」頁：打開那一頁才抓榜單
  const exploreOn = active === 'watch' && rightTab === 'heatmap';
  const showEtf = exploreOn && exploreKind === 'etf';
  const rankState = useRanking(exploreMarket, exploreKind, exploreTheme, exploreOn);
  const exploreThemes = useThemes(exploreMarket, exploreOn && exploreKind === 'theme');
  // 左側清單收合成細條（只剩代號＋漲跌色點），讓右邊個股畫面用滿寬度
  const [listMini, setListMini] = useState(() => readLS(LS_LIST_MINI, false) === true);
  useEffect(() => writeLS(LS_LIST_MINI, listMini), [listMini]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dragSym, setDragSym] = useState<string | null>(null);
  const [overSym, setOverSym] = useState<string | null>(null);
  // 切到「主題」或換市場後，主題清單回來了就預設選第一條
  useEffect(() => {
    if (exploreKind === 'theme' && exploreThemes.length && !exploreThemes.some((t) => t.id === exploreTheme)) {
      setExploreTheme(exploreThemes[0].id);
    }
  }, [exploreKind, exploreThemes, exploreTheme]);
  const [holdPrefill, setHoldPrefill] = useState(null); // 「加入我的持股」要預填到持股面板表單的內容
  const [etfs, setEtfs] = useState({ etfs: [], pending_yields: 0, sources: {} });
  const [etfSort, setEtfSort] = useState('hot');
  const [selected, setSelected] = useState(
    () => bus._watchSelected || readLS(LS_WATCH, DEFAULT_WATCH)[0] || '2330',
  );
  useEffect(() => {
    bus._watchSelected = selected;
  }, [selected]);
  // 切頁回來先顯示上次的報價（bus.quoteMemo），不用等新一輪回來才有畫面
  const [quotes, setQuotes] = useState<any>(() =>
    Object.fromEntries(Object.entries((bus.quoteMemo || {}) as Record<string, any>).map(([k, m]) => [k, m.q])),
  );
  const [updatedAt, setUpdatedAt] = useState('--:--:--');
  const [netError, setNetError] = useState(null);
  const [polling, setPolling] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [cart, setCart] = useState(() => readLS(LS_CART, []));
  const [sparks, setSparks] = useState({});
  const [intraday, setIntraday] = useState(null);
  // 走勢圖上的新聞點：預設打開，可以關（打開後每換一檔會抓一次新聞，後端有 5 分鐘快取）
  const [showNews, setShowNews] = useState(() => readLS('tw_us_chart_news_v2', true) !== false);
  const [digest, setDigest] = useState<{ symbol: string; data: any; error: string; loading: boolean } | null>(null);
  const [profileTab, setProfileTab] = useState('basic');
  // 「持股結構」只有美股：切到台股時先顯示基本資料（不改掉使用者選的分頁，切回美股會回來）
  const pTab = profileTab === 'own' && marketOf(selected) !== 'US' ? 'basic' : profileTab;
  const [holdOnly, setHoldOnly] = useState(false);
  const [listQuery, setListQuery] = useState('');
  const [selOverview, setSelOverview] = useState<any>(null);
  const [slots, setSlots] = useState<{ chip: Element | null; layout: Element | null }>({ chip: null, layout: null });
  const [sortKey, setSortKey] = useState('default');
  // 持股改用跨頁共用的資料（組合風控、交易檢討也讀同一份）
  const portfolio = usePortfolio();
  const holdings = portfolio.holdings;
  const [fx, setFx] = useState({}); // 幣別 -> 兌台幣匯率
  const [fxWarn, setFxWarn] = useState(null);
  const listRef = useRef(null);
  const [order, setOrder] = useState({
    side: 'BUY',
    lotType: 'ROUND',
    tif: 'ROD',
    priceType: 'LIMIT', // 台股：LIMIT 限價／UP 漲停／DOWN 跌停／FLAT 平盤／MKT 市價
    session: 'REGULAR', // 台股：REGULAR 盤中／AFTER 盤後
    usKind: 'NORMAL', // 美股：NORMAL 一般／STOP 觸價／MOO 限定開盤／MOC 限定收盤
    stopPrice: '',
    gtc: false, // 美股長效單
    gtcDate: '',
    usType: 'LIMIT',
    usTif: 'ANY',
    settle: 'FX', // 美股交割：FX 外幣／TWD 台幣
    price: '',
    qty: 1,
  });
  const toastTimer = useRef(null);

  const say = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const [categories, setCategories] = useState({});
  const [catFilter, setCatFilter] = useState('ALL');
  const [mktFilter, setMktFilter] = useState(() => readLS('tw_us_mkt_filter_v1', 'ALL'));
  useEffect(() => writeLS('tw_us_mkt_filter_v1', mktFilter), [mktFilter]);
  // 市場區分：台股（含上櫃、ETF、債券 ETF）／美股與其他海外市場
  const inMkt = (x) => mktFilter === 'ALL' || (mktFilter === 'TW' ? isTW(x) : !isTW(x));
  // 篩選鈕上的數量：「我的持股・配息」數持股（同一檔只算一次），其他檢視數自選股
  const filterScope: string[] = listTab === 'div' ? Array.from(new Set(holdings.map((h) => h.symbol))) : watch;
  const mktCounts = {
    ALL: filterScope.length,
    TW: filterScope.filter(isTW).length,
    INTL: filterScope.filter((x) => !isTW(x)).length,
  };
  const cardCtl = useCardLayout(CARD_DEFS);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTask, setAiTask] = useState('stock');
  // 接收導覽或其他頁面的指令：{ listTab, rightTab, select }
  useEffect(() => {
    const apply = (d) => {
      if (!d) return;
      if (d.listTab) setListTab(d.listTab);
      // 「基本資料與配息」已改成行情分頁裡的一張卡：舊的 rightTab:'info' 指令（導覽、舊連結）改成展開那張卡
      if (d.rightTab === 'info') {
        setRightTab('quote');
        setProfileTab('div');
        cardCtl.reveal('profile');
      } else if (d.rightTab) setRightTab(d.rightTab);
      if (d.select) setSelected(d.select);
      // 步驟條「模擬下單」：展開下單卡並捲過去
      if (d.card) {
        cardCtl.reveal(d.card);
        setTimeout(
          () => document.querySelector(`[data-tour="watch-${d.card}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
          300,
        );
      }
    };
    apply(bus._pendingWatch);
    bus._pendingWatch = null;
    const on = (e) => apply(e.detail);
    window.addEventListener('watch-action', on);
    return () => window.removeEventListener('watch-action', on);
  }, []);
  const [overviewRows, setOverviewRows] = useState({});
  const [overviewLoading, setOverviewLoading] = useState(false);
  const { alerts, setAlerts, log: alertLog } = useAlerts(); // 檢查由 App 上的 AlertWatcher 負責

  useEffect(() => writeLS(LS_WATCH, watch), [watch]);
  useEffect(() => writeLS('tw_us_chart_news_v2', showNews), [showNews]);
  // 技術分析、新聞研究分頁不需要這份（新聞研究有自己的按鈕）；AI 抽屜的事件任務會用到
  const wantNews = aiOpen || (active === 'watch' && rightTab === 'quote' && (showNews || cardCtl.isOpen('news')));
  // 新聞卡或走勢圖新聞點有打開才抓；連續切換標的時等 0.4 秒才抓；過期的回應不要蓋掉新標的。
  // 這裡不帶 AI 設定：語氣用關鍵字規則，不會呼叫 AI、不產生費用
  useEffect(() => {
    if (!wantNews) {
      setDigest(null);
      return undefined;
    }
    let stop = false;
    setDigest({ symbol: selected, data: null, error: '', loading: true });
    const timer = setTimeout(() => {
      cachedJson('/api/news/digest', { symbol: selected }, 295000) // 後端快取 5 分鐘
        .then((d) => {
          if (stop) return;
          setDigest({ symbol: selected, data: d, error: d?.error ? String(d.error) : '', loading: false });
        })
        .catch((e) => !stop && setDigest({ symbol: selected, data: null, error: `新聞載入失敗：${e.message}`, loading: false }));
    }, 400);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [wantNews, selected]);
  // 開高低量卡的「量比」：只抓目前這檔（後端快取 5 分鐘）
  useEffect(() => {
    let stop = false;
    setSelOverview(null);
    cachedJson('/api/overview', { symbols: [selected] }, 295000)
      .then((d) => !stop && setSelOverview(d.rows?.[0] || null))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [selected]);
  // 頂欄的插槽（行情狀態、版面設定）在 App 的頂部列；頂部搜尋欄打字時篩選左邊清單
  useEffect(() => {
    setSlots({ chip: document.getElementById('topbar-chip'), layout: document.getElementById('topbar-layout') });
    const onQ = (e) => setListQuery(String(e.detail || ''));
    window.addEventListener('watch-query', onQ);
    return () => window.removeEventListener('watch-query', onQ);
  }, []);
  // 技術分析／新聞研究分頁和左邊清單看同一檔：
  // 在分頁裡點左邊另一檔 → 分析那一檔（不帶 AI，免費）；從別處或輸入框分析了別檔 → 標頭跟著換
  const same = (a, b) => baseCode(String(a || '')) === baseCode(String(b || ''));
  const quoteOf = (s) => quotes[baseCode(s)] || { symbol: s, name: s };
  useEffect(() => {
    if (active === 'mod1' && !same(m1Ticker, selected)) onSendToMod1?.(quoteOf(selected), { silent: true });
    if (active === 'mod2' && !same(m2Target, selected)) onSendToMod2?.(selected, quoteOf(selected).name, { silent: true });
  }, [selected]); // eslint-disable-line
  useEffect(() => {
    if (active === 'mod1' && m1Ticker && !same(m1Ticker, selected)) setSelected(baseCode(m1Ticker));
    if (active === 'mod2' && m2Target && !same(m2Target, selected)) setSelected(baseCode(m2Target));
  }, [active]); // eslint-disable-line
  const m1Sym = m1Data?.snapshot?.symbol;
  useEffect(() => {
    if (active === 'mod1' && m1Sym && !same(m1Sym, selected)) setSelected(baseCode(m1Sym));
  }, [m1Sym]); // eslint-disable-line
  // 頂欄「✦ AI 分析」：依目前分頁決定任務
  useEffect(() => {
    bus.openStockAi = (task) => {
      setAiTask(task || (active === 'mod1' ? 'tech' : active === 'mod2' ? 'event' : 'stock'));
      setAiOpen(true);
    };
    return () => {
      bus.openStockAi = null;
    };
  }, [active]);
  useEffect(() => writeLS(LS_CART, cart), [cart]);

  useEffect(() => {
    let stop = false;
    let timer = null;
    const load = (ttl = 600000) =>
      cachedJson('/api/etf', undefined, ttl)
        .then((d) => {
          if (stop) return;
          setEtfs(d);
          if (d.pending_yields > 0) timer = setTimeout(() => load(0), 6000); // 殖利率背景計算中
        })
        .catch(() => {});
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);

  // 需要報價的代號：自選 + 目前選中 + 持股 + 提醒；ETF 名單只有打開 ETF 分頁才抓（平常每 5 秒多抓幾十檔沒人看）
  const allSyms = useMemo(() => {
    const set = new Set(watch);
    if (selected) set.add(selected);
    if (showEtf) for (const e of etfs.etfs) set.add(e.symbol);
    for (const h of holdings) set.add(h.symbol);
    for (const a of alerts) set.add(a.symbol);
    return [...set];
  }, [watch, etfs, selected, holdings, alerts, showEtf]);
  const symKey = allSyms.join(',');

  const quotesRun = useRef<Promise<boolean> | null>(null);
  const quotesDone = useRef<Record<string, { at: number; key: string }>>({});
  const loadQuotes = useCallback((mode?: unknown): Promise<boolean> => {
    // 上一輪還沒回來（網路或資料來源卡住）就不另發請求，直接回傳那一輪（按「立即更新」時會等它跑完），請求不會越疊越多
    if (quotesRun.current) return quotesRun.current;
    quotesRun.current = runQuotes(mode).finally(() => {
      quotesRun.current = null;
    });
    return quotesRun.current;
  }, [symKey]); // eslint-disable-line
  // 回傳 true＝每一組都抓成功（或休市略過）；false＝至少一組失敗（錯誤訊息另外顯示在頁面上）
  const runQuotes = async (mode?: unknown): Promise<boolean> => {
    let ok = true;
    // 台股與美股分開請求：台股很快就能先顯示，美股（Yahoo 較慢）晚點補上
    const syms = symKey.split(',').filter(Boolean);
    // 自動更新時，整組都在休市就 30 秒才抓一次（清單有變或按「立即更新」不受限）
    const closedSkip = (group: string[], name: string) => {
      if (mode !== 'auto') return false;
      const last = quotesDone.current[name];
      return !!last && last.key === group.join(',') && Date.now() - last.at < 30000 && !group.some((s) => marketSessionOpen(s));
    };
    const groups = [
      ['tw', syms.filter(isTW)] as [string, string[]],
      ['intl', syms.filter((x) => !isTW(x))] as [string, string[]],
    ].filter(([name, g]) => g.length && !closedSkip(g, name));
    await Promise.all(
      groups.map(async ([name, group]) => {
        try {
          const res = await fetch('/api/quotes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbols: group }),
          });
          const data = await res.json();
          if (data.error) throw new Error(data.error);
          bus.quoteMemo = bus.quoteMemo || {};
          for (const qq of data.quotes) bus.quoteMemo[baseCode(qq.symbol)] = { q: qq, at: Date.now() }; // 提醒檢查共用
          quotesDone.current[name] = { at: Date.now(), key: group.join(',') };
          setQuotes((prev) => {
            const next = { ...prev };
            for (const qq of data.quotes) next[baseCode(qq.symbol)] = qq;
            return next;
          });
          setUpdatedAt(data.timestamp);
          setNetError(null);
        } catch (e) {
          ok = false;
          setNetError(
            `無法連到本機伺服器 (${e.message})。請確認 python -m src.api_server 正在執行。`,
          );
        }
      }),
    );
    return ok;
  };

  useEffect(() => {
    loadQuotes();
    if (!polling) return undefined;
    return pollEvery(() => loadQuotes('auto'), 5000);
  }, [loadQuotes, polling]);

  // 迷你走勢：自選股與持股（10 分鐘快取在後端）
  const sparkKey = [...new Set([...watch, ...holdings.map((h) => h.symbol)])].join(',');
  useEffect(() => {
    const syms = sparkKey.split(',').filter(Boolean);
    if (!syms.length) return;
    cachedJson('/api/sparks', { symbols: syms }, 600000) // 後端快取 10 分鐘
      .then((d) => setSparks((prev) => ({ ...prev, ...(d.sparks || {}) })))
      .catch(() => {});
  }, [sparkKey]);

  // 匯率（持股換算台幣用）：依持股實際幣別向後端要各幣別兌台幣匯率，每 5 分鐘更新
  const holdCurrencies = [
    ...new Set(
      holdings
        .map((h) => quotes[baseCode(h.symbol)]?.currency || currencyOf(h.symbol))
        .filter((c) => c && c !== 'TWD'),
    ),
  ]
    .sort()
    .join(',');
  useEffect(() => {
    if (!holdCurrencies) {
      setFx({});
      setFxWarn(null);
      return undefined;
    }
    let stop = false;
    const load = () =>
      cachedJson('/api/fx', { currencies: holdCurrencies.split(',') }, 295000)
        .then((d) => {
          if (stop) return;
          setFx(Object.fromEntries(Object.entries(d.rates || {}).map(([c, r]: [string, any]) => [c, r.rate])));
          const warns = Object.values(d.rates || {})
            .map((r: any) => r.warning)
            .filter(Boolean);
          setFxWarn(warns.length ? warns.join('；') : null);
        })
        .catch(() => {});
    load();
    const cancel = pollEvery(load, 300000);
    return () => {
      stop = true;
      cancel();
    };
  }, [holdCurrencies]);

  // 選中標的的當日分時圖，每 30 秒更新
  useEffect(() => {
    let stop = false;
    let busy = false; // 上一輪還沒回來就跳過
    setIntraday(null);
    const load = (force = false): Promise<boolean> => {
      if (busy) return Promise.resolve(true);
      busy = true;
      // 切頁回來不用重抓；30 秒輪詢照常更新；按「立即更新」時 force 不用前端快取
      return cachedJson('/api/intraday', { symbol: selected }, force ? 0 : 25000)
        .then((d) => {
          if (!stop) setIntraday(d);
          return !d?.error;
        })
        .catch(() => false)
        .finally(() => {
          busy = false;
        });
    };
    load();
    intradayLoad.current = load;
    const cancel = pollEvery(() => load(), 30000);
    return () => {
      stop = true;
      intradayLoad.current = null;
      cancel();
    };
  }, [selected]);

  // 「立即更新」（RefreshButton）：報價與分時圖一起重抓，分時圖不用前端快取；兩個都成功才算成功
  const intradayLoad = useRef<((force?: boolean) => Promise<boolean>) | null>(null);
  const manualRefresh = async () => {
    const [okQ, okI] = await Promise.all([loadQuotes('manual'), intradayLoad.current?.(true) ?? Promise.resolve(true)]);
    return okQ && okI;
  };

  // 台美股以外：每手股數與法定稅費（港股每檔不同，後端查港交所清單）
  const [tradeRules, setTradeRules] = useState(null);
  // 手續費折數（與策略回測共用）：在下單面板或回測頁改了，這裡跟著重算
  const [feeDisc, setFeeDisc] = useState(feeDiscount);
  useEffect(() => {
    const on = () => setFeeDisc(feeDiscount());
    window.addEventListener('fee-discount-changed', on);
    return () => window.removeEventListener('fee-discount-changed', on);
  }, []);
  // 海外券商手續費（費率、每筆最低）：在下單面板改了就重算
  const [intlFeeSet, setIntlFeeSet] = useState(intlFeeCfg);
  useEffect(() => {
    const on = () => setIntlFeeSet(intlFeeCfg());
    window.addEventListener('intl-fee-changed', on);
    return () => window.removeEventListener('intl-fee-changed', on);
  }, []);
  useEffect(() => {
    let stop = false;
    setTradeRules(null);
    const m = marketOf(selected);
    if (m === 'TW') return; // 美股也要查：SEC 規費、FINRA TAF 由後端依今天日期決定
    cachedJson('/api/trade_rules', { symbol: selected }, 3600000)
      .then((d) => !stop && setTradeRules(d))
      .catch(
        (e) =>
          !stop &&
          setTradeRules({ lot: null, fees: [], error: `交易規則查詢失敗：${e.message}` }),
      );
    return () => {
      stop = true;
    };
  }, [selected]);

  // 技術總覽 / RSI 提醒用的指標（後端快取 5 分鐘）
  const needOverview = listTab === 'overview';
  const ovKey = watch.join(',');
  useEffect(() => {
    if (!needOverview) return undefined;
    let stop = false;
    const load = () => {
      setOverviewLoading(true);
      cachedJson('/api/overview', { symbols: ovKey.split(',').filter(Boolean) }, 295000)
        .then((d) => {
          if (stop) return;
          const m = {};
          for (const r of d.rows || []) m[baseCode(r.symbol)] = r;
          setOverviewRows((prev) => ({ ...prev, ...m }));
        })
        .catch(() => {})
        .finally(() => !stop && setOverviewLoading(false));
    };
    load();
    const cancel = pollEvery(load, 300000);
    return () => {
      stop = true;
      cancel();
    };
  }, [needOverview, ovKey]);

  // 分類（股票 / ETF / 債券）
  const catKey = [...new Set([...watch, ...holdings.map((h) => h.symbol)])].join(',');
  useEffect(() => {
    const syms = catKey.split(',').filter(Boolean);
    if (!syms.length) return;
    cachedJson('/api/categories', { symbols: syms }, 3600000)
      .then((d) => setCategories((prev) => ({ ...prev, ...(d.categories || {}) })))
      .catch(() => {});
  }, [catKey]);

  const catCounts = useMemo(() => {
    const inScope = filterScope.filter(inMkt);
    const c = { ALL: inScope.length, STOCK: 0, ETF: 0, BOND: 0 };
    for (const s2 of inScope) {
      const k = categories[baseCode(s2)]?.category;
      if (k) c[k] += 1;
    }
    return c;
  }, [filterScope.join(','), categories, mktFilter]); // eslint-disable-line

  const watchRows = useMemo(() => {
    const val = (s) => quotes[baseCode(s)];
    const keyFn = {
      chg: (s) => val(s)?.change_pct ?? -999,
      chgAsc: (s) => -(val(s)?.change_pct ?? 999),
      turn: (s) => (val(s)?.price || 0) * (val(s)?.volume || 0) * (isTW(s) ? 1000 : 1),
    }[sortKey];
    const base = watch
      .filter(inMkt)
      .filter((x) => catFilter === 'ALL' || categories[baseCode(x)]?.category === catFilter)
      .filter((x) => !holdOnly || holdings.some((h) => baseCode(h.symbol) === baseCode(x)))
      .filter((x) => {
        const t = listQuery.trim().toLowerCase();
        return !t || x.toLowerCase().includes(t) || String(val(x)?.name || '').toLowerCase().includes(t);
      });
    return keyFn ? [...base].sort((a, b) => keyFn(b) - keyFn(a)) : base;
  }, [watch, quotes, sortKey, catFilter, categories, mktFilter, holdOnly, holdings, listQuery]); // eslint-disable-line

  // 「我的持股・配息」只列持股（同一檔分批買只列一次），套用上方的台股／美股與類型篩選；
  // 以前配息是獨立分頁、列的是自選股，搬到持股底下後要改成持股，否則會把自選股帶進來
  const holdRows = useMemo(
    () =>
      Array.from(new Set(holdings.map((h) => h.symbol)))
        .filter(inMkt)
        .filter((x) => catFilter === 'ALL' || categories[baseCode(x)]?.category === catFilter),
    [holdings, catFilter, categories, mktFilter], // eslint-disable-line
  );

  // 篩選收起來時顯示的摘要；有套用條件（不是全部）時用強調色，避免忘了自己篩過
  const filterActive = mktFilter !== 'ALL' || catFilter !== 'ALL' || (listTab === 'watch' && holdOnly);
  const filterSummary = [
    MKT_LABEL[mktFilter],
    CAT_LABEL[catFilter],
    listTab === 'watch' && holdOnly ? '只看持有' : null,
    listTab === 'watch' ? SORT_LABEL[sortKey] : null,
  ]
    .filter(Boolean)
    .join('・');

  const q = quotes[baseCode(selected)];
  // 報價卡顯示用：盤前沒有成交價時改顯示試撮價／昨收並加標記（提醒、下單等仍用 q）
  const dq = q ? shownQuote(q) : q;
  const priceFlash = usePriceFlash(dq?.price, selected);
  const tw = isTW(selected);
  const etfFlag = /^00/.test(baseCode(selected));

  // 選股時把價格預設帶入下單面板：每檔只帶一次，之後報價跳動不會蓋掉使用者手動輸入的限價
  const pricedFor = useRef(null);
  useEffect(() => {
    if (q?.price && pricedFor.current !== selected) {
      pricedFor.current = selected;
      setOrder((o) => ({ ...o, price: String(q.price) }));
    }
  }, [q?.price, selected]); // eslint-disable-line

  const bellOf = (sym) => {
    const mine = alerts.filter((a) => baseCode(a.symbol) === baseCode(sym));
    return mine.length ? (mine.some((a) => !a.active) ? 'fired' : 'on') : undefined;
  };
  const isWatched = (sym) => watch.some((x) => baseCode(x) === baseCode(sym));
  // ★（搜尋視窗、探索榜單、ETF 精選共用）：加入或移出自選
  const toggleFromSearch = (sym) => {
    const hit = watch.find((x) => baseCode(x) === baseCode(sym));
    if (hit) removeSymbol(hit);
    else {
      setWatch([...watch, sym]);
      notifySaved(`已把 ${sym} 加入自選股`);
    }
  };
  // 拖動或 Alt＋↑↓ 調整自選股順序：把 from 移到 to 的前面（after＝後面），順序跟著自選清單一起存
  const moveWatch = useCallback((from: string, to: string, after = false) => {
    if (from === to) return;
    setWatch((w: string[]) => {
      if (!w.includes(from) || !w.includes(to)) return w;
      const rest = w.filter((x) => x !== from);
      rest.splice(rest.indexOf(to) + (after ? 1 : 0), 0, from);
      return rest;
    });
    notifySavedLater('watch-order', '已調整自選股順序');
  }, []);
  const removeSymbol = (s) => {
    setWatch(watch.filter((x) => x !== s));
    if (selected === s) setSelected(watch.find((x) => x !== s) || '2330');
    notifySaved(`已從自選股移除 ${s}`);
  };

  const etfRows = useMemo(() => {
    const rows = etfs.etfs.map((e) => {
      const lq = quotes[e.symbol];
      const turnover = lq?.price && lq?.volume ? lq.price * lq.volume * 1000 : 0;
      return { ...e, lq, turnover };
    });
    const key = {
      hot: 'turnover',
      aum: 'aum_billion',
      plan: 'savings_plan_accounts',
      yield: 'yield_pct',
    }[etfSort];
    // 沒有資料的排最後
    return rows.sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
  }, [etfs, quotes, etfSort]);

  // 鍵盤：/ 開搜尋視窗；↑↓ 在目前分頁的清單中切換標的，並把焦點與捲動跟到新選的那一列
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || paletteOpen) return;
      if (e.key === '/') {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (active === 'watch' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const list = listTab === 'hold' ? holdings.map((h) => h.symbol) : listTab === 'div' ? holdRows : watchRows;
        const i = list.findIndex((x) => baseCode(x) === baseCode(selected));
        // Alt＋↑↓：把選中的自選股往上／下移一格（拖動排序的鍵盤版；排序選「我的順序」時才有作用）
        if (e.altKey) {
          const to = i >= 0 ? list[i + (e.key === 'ArrowDown' ? 1 : -1)] : undefined;
          if (listTab === 'watch' && sortKey === 'default' && to) {
            e.preventDefault();
            moveWatch(list[i], to, e.key === 'ArrowDown');
          } else if (listTab === 'hold' && to) {
            // 持股：和上／下一列（同一檔分券商時以第一列為準）交換位置
            e.preventDefault();
            const a = holdings.findIndex((h) => baseCode(h.symbol) === baseCode(list[i]));
            const b = a + (e.key === 'ArrowDown' ? 1 : -1);
            if (a >= 0 && b >= 0 && b < holdings.length) {
              const next = [...holdings];
              [next[a], next[b]] = [next[b], next[a]];
              setHoldings(next);
              notifySavedLater('hold-order', '已調整持股順序');
            }
          }
          return;
        }
        const next =
          list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (next) {
          e.preventDefault();
          setSelected(next);
          requestAnimationFrame(() => {
            const row = listRef.current?.querySelector(`[data-sym="${baseCode(next)}"]`);
            row?.focus({ preventScroll: true });
            row?.scrollIntoView({ block: 'nearest' });
          });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, listTab, holdings, holdRows, watchRows, selected, paletteOpen, sortKey, moveWatch]);

  const etfMetric = (r) => {
    if (etfSort === 'hot') return `成交 ${fmt(r.turnover / 1e8, 1)} 億`;
    if (etfSort === 'aum')
      return r.aum_billion == null ? '規模 無資料' : `市值約 ${fmt(r.aum_billion, 0)} 億`;
    if (etfSort === 'plan')
      return r.savings_plan_accounts == null
        ? '定期定額戶數：不在前 20 名'
        : `定期定額 ${fmt(r.savings_plan_accounts / 10000, 1)} 萬戶`;
    return r.yield_pct == null
      ? '殖利率計算中…'
      : `近12月殖利率 ${fmt(r.yield_pct, 2)}%（${r.n_dividends} 次配息）`;
  };

  // 下單試算與檢核
  // 台股價格類型不是「限價」時，價格跟著報價走：漲停／跌停／平盤（昨收）；市價買用最佳賣價、賣用最佳買價
  // 盤後整張是「盤後定價交易」，一律用收盤價
  const afterRound = tw && order.session === 'AFTER' && order.lotType === 'ROUND';
  const derivedPrice = !tw
    ? null
    : afterRound
      ? q?.price
      : order.priceType === 'UP'
        ? q?.limit_up
        : order.priceType === 'DOWN'
          ? q?.limit_down
          : order.priceType === 'FLAT'
            ? q?.prev_close
            : order.priceType === 'MKT'
              ? (order.side === 'BUY' ? q?.asks?.[0]?.price : q?.bids?.[0]?.price) || q?.price
              : null;
  const priceLocked = tw && (afterRound || order.priceType !== 'LIMIT');
  const priceNum = priceLocked ? Number(derivedPrice || 0) : Number(order.price);
  const qtyNum = Number(order.qty);
  const shares = tw ? (order.lotType === 'ROUND' ? qtyNum * 1000 : qtyNum) : qtyNum;
  const amount = priceNum * shares;
  // 台股手續費與證交稅都是「元以下無條件捨去」（與券商對帳單一致）；手續費整張最低 20 元、零股最低 1 元
  // 海外：券商手續費依下單面板的設定（預設 0），法定稅費另外算在 tax
  const fee = tw ? twFee(amount, order.lotType === 'ROUND', feeDisc) : intlFee(amount, intlFeeSet);
  const sideKey = order.side === 'SELL' ? 'SELL' : 'BUY';
  const statutoryTax = (tradeRules?.fees || [])
    .filter((f) => f.side === sideKey || f.side === 'BOTH')
    .reduce((s, f) => {
      // 與後端 trade_rules.statutory_cost 相同：按金額（rate）或按股數（per_share，美股 TAF），可有最低／上限
      let v = f.per_share != null ? shares * f.per_share : amount * f.rate;
      v = f.ceil ? Math.ceil(v - 1e-9) : Math.round(v * 100) / 100;
      if (f.min != null) v = Math.max(f.min, v);
      if (f.max != null) v = Math.min(f.max, v);
      return s + v;
    }, 0);
  const tax = tw
    ? order.side === 'SELL'
      ? Math.floor(amount * twSellTaxRate(baseCode(selected)) + 1e-9)
      : 0
    : Math.round(statutoryTax * 100) / 100;
  const orderIssues = [];
  if (!(priceNum > 0))
    orderIssues.push(priceLocked ? '目前取不到這個價格類型的報價資料（漲跌停／昨收／五檔），請改用限價' : '請輸入價格');
  // 數量：台股整張與零股買進要整數；台股零股賣出允許小數（把銀行碎股記錄平倉用）；美股可交易碎股
  if (!(qtyNum > 0)) orderIssues.push('數量需大於 0');
  else if (tw && order.lotType === 'ROUND' && !Number.isInteger(qtyNum))
    orderIssues.push('整張數量需為整數');
  else if (tw && !Number.isInteger(qtyNum) && order.side === 'BUY')
    orderIssues.push('台股零股買進需為整數股');
  else if (tw && !Number.isInteger(qtyNum))
    orderIssues.push('提醒：台股實際不能交易小數股，這裡只是把持股裡的碎股記錄平倉');
  if (tw && order.lotType === 'ODD' && qtyNum >= 1000) orderIssues.push('零股需少於 1000 股');
  if (tw && priceNum > 0 && !isOnTick(priceNum, twTick(priceNum, etfFlag)))
    // 只提醒不擋：券商分批成交的均價不會剛好在檔位上，補記真實成交時要能照填
    orderIssues.push(`提醒：價格不在台股跳動檔位（此價位應為 ${twTick(priceNum, etfFlag)} 的倍數）；填券商的成交均價可以照常成交，實際掛單則要改成檔位價`);
  if (tw && q?.limit_up && priceNum > q.limit_up) orderIssues.push(`高於漲停價 ${q.limit_up}`);
  if (tw && q?.limit_down && priceNum > 0 && priceNum < q.limit_down)
    orderIssues.push(`低於跌停價 ${q.limit_down}`);
  if (tw && order.lotType === 'ODD' && order.tif === 'ROD' && order.session === 'REGULAR')
    // 盤中零股是集合競價：09:10 第一次撮合，之後每 5 秒一次（2024-12-02 起；原本寫「逐筆撮合」是錯的）
    // 出處：證交所／櫃買中心零股交易規則 https://www.tpex.org.tw/zh-tw/mainboard/trading/rules/odd-lot.html（查證 2026-10-29）
    orderIssues.push('提醒：盤中零股是集合競價，09:10 第一次撮合、之後每 5 秒撮合一次；ROD 當日有效');
  if (tw && order.session === 'AFTER') {
    orderIssues.push(
      order.lotType === 'ROUND'
        ? '提醒：盤後定價交易 14:00～14:30 接受委託，一律以當日收盤價成交（模擬用目前價格）'
        : '提醒：盤後零股 13:40～14:30 接受委託，14:30 一次撮合',
    );
    if (order.tif !== 'ROD') orderIssues.push('盤後交易只接受 ROD');
    if (order.lotType === 'ODD' && order.priceType !== 'LIMIT') orderIssues.push('盤後零股只接受限價委託');
  }
  if (tw && order.priceType === 'MKT' && order.session === 'REGULAR')
    orderIssues.push('提醒：市價單不保證成交價，模擬以目前最佳一檔價格計算');
  if (!tw && order.usType === 'MARKET' && order.side === 'BUY') orderIssues.push('市價只能用在賣出');
  if (!tw && order.usKind === 'STOP' && !(Number(order.stopPrice) > 0)) orderIssues.push('觸價單請輸入觸發價');
  if (!tw && order.usKind === 'STOP' && Number(order.stopPrice) > 0)
    orderIssues.push(
      `提醒：觸價單要等價格${order.side === 'BUY' ? '漲到' : '跌到'} ${order.stopPrice} 才會送出；模擬成交不等待觸發`,
    );
  if (!tw && (order.usKind === 'MOO' || order.usKind === 'MOC'))
    orderIssues.push(
      `提醒：${order.usKind === 'MOO' ? '限定開盤只在開盤競價' : '限定收盤只在收盤競價'}成交；模擬以目前價格計算`,
    );
  if (!tw && order.gtc && !(order.gtcDate > localDate()))
    orderIssues.push('長效單的到期日要晚於今天');
  const lot = tradeRules?.lot;
  if (!tw && tradeRules?.error) orderIssues.push(`提醒：${tradeRules.error}，無法檢查每手股數`);
  if (!tw && lot > 1 && qtyNum > 0 && qtyNum % lot !== 0)
    orderIssues.push(
      order.side === 'BUY'
        ? `每手 ${lot} 股，買進股數需為 ${lot} 的倍數`
        : `提醒：每手 ${lot} 股，不足一手的部分實際要在碎股市場賣出`,
    );

  const hardIssues = orderIssues.filter((x) => !x.startsWith('提醒'));
  // 模擬「成交」：買進加入持股、賣出寫入交易紀錄（跨頁共用）
  const fillCartItem = (c) => {
    const sh = c.market === 'TW' && c.unit === '張' ? c.qty * 1000 : c.qty;
    const r = fillOrder({
      symbol: normSym(c.symbol),
      side: c.side,
      price: c.price,
      shares: sh,
      fees: (c.fee || 0) + (c.tax || 0),
      name: c.name && c.name !== c.symbol ? c.name : '',
      orderType: c.type || '',
    });
    if (r.ok) {
      setCart(cart.filter((x) => x.id !== c.id));
      notifySaved(r.msg); // 持股／交易紀錄真的存進檔案才顯示成功
    } else {
      say(`⚠️ ${r.msg}`);
    }
  };

  const addToCart = () => {
    if (hardIssues.length) {
      say(`⚠️ 無法加入：${hardIssues[0]}`);
      return false;
    }
    const item = {
      id: Date.now(),
      symbol: selected,
      name: q?.name || selected,
      market: marketOf(selected),
      side: order.side,
      price: priceNum,
      qty: qtyNum,
      unit: tw ? (order.lotType === 'ROUND' ? '張' : '股') : '股',
      type: orderLabel(order, tw),
      amount,
      fee,
      tax,
    };
    setCart([item, ...cart]);
    notifySaved(
      `已把 ${selected} ${order.side === 'BUY' ? '買進' : '賣出'}委託加入暫存匣（模擬，不會真的下單）`,
    );
    return true;
  };


  // 行情分頁的卡片：外框是 CardBox，模擬下單、估值、基本資料沿用原本的元件與資料
  const newsData = digest?.data;
  const chartNews = newsData ? [...(newsData.items || []), ...(newsData.others || [])] : undefined;
  const goOrder = (side) => {
    setRightTab('quote');
    goTab?.('watch');
    setOrder((o) => ({ ...o, side }));
    cardCtl.reveal('order');
    setTimeout(() => document.querySelector('[data-card="order"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  };
  const openAi = (task) => {
    setAiTask(task);
    setAiOpen(true);
  };
  const onStockTab = (id) => {
    if (id === 'heatmap' || id === 'watch') {
      setRightTab(id === 'heatmap' ? 'heatmap' : 'quote');
      goTab?.('watch');
    } else if (id === 'mod1') {
      if (same(m1Ticker, selected) && m1Data) goTab?.('mod1');
      else onSendToMod1?.(quoteOf(selected), { silent: true });
    } else if (same(m2Target, selected)) goTab?.('mod2');
    else onSendToMod2?.(selected, quoteOf(selected).name, { silent: true });
  };
  const inWatch = watch.some((x) => baseCode(x) === baseCode(selected));
  const toggleWatch = () => {
    if (inWatch) {
      setWatch(watch.filter((x) => baseCode(x) !== baseCode(selected)));
      notifySaved(`已把 ${baseCode(selected)} 移出自選股`);
    } else {
      setWatch([...watch, baseCode(selected)]);
      notifySaved(`已把 ${baseCode(selected)} 加入自選股`);
    }
  };
  const myHoldN = holdings.filter((h) => baseCode(h.symbol) === baseCode(selected)).reduce((a, h) => a + h.shares, 0);
  const renderCard = (id) => {
    if (!q) return null;
    switch (id) {
      case 'chart':
        return (
          <CardBox
            key={id}
            id={id}
            title="分時走勢"
            sub={
              <span key={q.price} className={`${colorOf(q.change)} ${priceFlash ? `ta-tick-${priceFlash}` : ''}`}>
                {fmt(q.price)}  {q.change_pct > 0 ? '+' : ''}
                {fmt(q.change_pct)}%
              </span>
            }
            ctl={cardCtl}
          >
            <StockChart
              symbol={selected}
              quoteTime={q?.quote_time}
              livePrice={q?.is_live && !q.price_is_mid ? q.price : undefined}
              intraday={intraday}
              tz={tzOf(selected)}
              news={chartNews}
              showNews={showNews}
              setShowNews={setShowNews}
              newsLoading={digest?.loading}
              newsError={digest?.error}
            />
          </CardBox>
        );
      case 'depth':
        return (
          <CardBox key={id} id={id} title="五檔・區間" sub={tw ? '委買／委賣' : `${marketName(selected)}無五檔`} ctl={cardCtl}>
            <DepthBody q={q} tw={tw} />
            <Ranges q={q} intraday={intraday} />
          </CardBox>
        );
      case 'order':
        return (
          <CardBox key={id} id={id} title="模擬下單" sub={`${order.side === 'BUY' ? '買進' : '賣出'}・暫存匣 ${cart.length}`} ctl={cardCtl}>
            <OrderPanel
              ctx={{
                addToCart,
                fillCartItem,
                amount,
                cart,
                fee,
                intlFeeSet,
                order,
                orderIssues,
                q,
                setCart,
                setOrder,
                tax,
                tradeRules,
                tw,
                priceNum,
                priceLocked,
                etfFlag,
                afterRound,
                feeDisc,
              }}
            />
          </CardBox>
        );
      case 'news':
        return (
          <CardBox key={id} id={id} title="相關新聞" sub={newsData?.items ? `${newsData.items.length + (newsData.others?.length || 0)} 則` : undefined} ctl={cardCtl}>
            <NewsBody
              digest={newsData}
              loading={!!digest?.loading}
              error={digest?.error || ''}
              onAskAi={() => openAi('event')}
              onDeep={() => onStockTab('mod2')}
            />
          </CardBox>
        );
      case 'val':
        return <ValuationCard key={id} symbol={selected} ctl={cardCtl} />;
      case 'profile':
        return (
          <CardBox key={id} id={id} title="基本資料・配息" ctl={cardCtl}>
            <div className="flex gap-1" role="tablist" aria-label="基本資料分類">
              {PROFILE_TABS.filter(([k]) => k !== 'own' || marketOf(selected) === 'US').map(([k, label]) => (
                <button
                  type="button"
                  role="tab"
                  key={k}
                  aria-selected={pTab === k}
                  onClick={() => setProfileTab(k)}
                  className={`flex-1 rounded-lg px-1 py-[5px] text-xs cursor-pointer ${pTab === k ? 'bg-sky-500/25 text-white' : 'bg-white/5 text-slate-400 hover:text-white'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div data-tour="stock-info" className="max-h-[440px] overflow-y-auto pr-1">
              <StockInfoPanel symbol={selected} hideValuation tab={pTab} onAskAi={() => openAi('stock')} />
            </div>
          </CardBox>
        );
      case 'hold':
        return (
          <CardBox key={id} id={id} title="我的持股" sub={myHoldN ? `${fmt(myHoldN, Number.isInteger(myHoldN) ? 0 : 4)} 股` : '未持有'} ctl={cardCtl}>
            <HoldBody
              holdings={holdings}
              quotes={quotes}
              fx={fx}
              selected={selected}
              price={q.price}
              onPick={setSelected}
              onSell={() => goOrder('SELL')}
            />
          </CardBox>
        );
      default:
        return null;
    }
  };

  // 排行（原本左側「探索」）：放在「市場熱力」頁熱力圖下方；點了選中那一檔（熱力圖同步標出），★ 加減自選
  const rankPanel = (
    <section className="ta-card bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3" data-tour="watch-rank" aria-label="排行">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="font-bold text-white text-sm">排行</h3>
        <span className="text-[11px] text-slate-500">熱門升幅、熱門跌幅、成交熱門、ETF 精選與主題榜；點一檔就選中（熱力圖同步標出）</span>
      </div>
      <ExploreBar
        market={exploreMarket}
        setMarket={(m) => {
          setExploreMarket(m);
          setExploreTheme('');
          if (m === 'US' && exploreKind === 'etf') setExploreKind('gain');
        }}
        kind={exploreKind}
        setKind={setExploreKind}
        theme={exploreTheme}
        setTheme={setExploreTheme}
        themes={exploreThemes}
        timestamp={showEtf ? null : rankState.data?.timestamp}
      />
      {showEtf && (
        <div className="space-y-1.5">
          <div className="ta-track grid grid-cols-4 gap-1 rounded-[10px] p-1 max-w-[520px]">
            {[
              ['hot', '今日熱門'],
              ['aum', '資產規模'],
              ['plan', '定期定額戶'],
              ['yield', '殖利率'],
            ].map(([id, label]) => (
              <button
                type="button"
                key={id}
                aria-pressed={etfSort === id}
                onClick={() => setEtfSort(id)}
                className={`ta-key py-1 rounded-lg text-xs cursor-pointer ${etfSort === id ? 'ta-key-on text-white' : 'text-slate-400 hover:text-white'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 leading-snug">
            {etfSort === 'hot'
              ? '今日熱門＝即時成交金額（真實報價計算）'
              : etfSort === 'aum'
                ? '市值估算＝TWSE 發行單位數 × 即時市價（非淨值規模）'
                : etfSort === 'plan'
                  ? 'TWSE 定期定額交易戶數排行，只有前 20 名有值（不是總持股人數）'
                  : '近 12 個月實際配息 ÷ 現價，由 Yahoo 配息紀錄自行計算'}
          </p>
        </div>
      )}
      {showEtf && etfRows.some((r) => r.yield_pct != null) && (
        <div className="max-w-[620px]">
          <div className="text-[11.5px] text-slate-400 mb-1">殖利率比較（前 8 檔）</div>
          <HBars
            items={etfRows
              .filter((r) => r.yield_pct != null)
              .slice(0, 8)
              .map((r) => ({ label: r.name || r.symbol, value: r.yield_pct, id: r.symbol, color: 'var(--ch-purple)' }))}
            format={(v) => `${fmt(v)}%`}
            onPick={setSelected}
            plain
          />
        </div>
      )}
      {/* 兩欄排列；榜單的說明文字（p）橫跨兩欄 */}
      <div className="grid md:grid-cols-2 gap-x-4 gap-y-1.5 [&>p]:col-span-full">
        {!showEtf && (
          <ExploreRows
            state={rankState}
            market={exploreMarket}
            kind={exploreKind}
            selected={baseCode(selected)}
            onSelect={setSelected}
            star={(sym, name) => <StarToggle on={isWatched(sym)} name={name || sym} onToggle={() => toggleFromSearch(sym)} />}
          />
        )}
        {showEtf &&
          etfRows.map((r, i) => (
            <Row
              key={r.symbol}
              sym={r.symbol}
              compact
              rank={i + 1}
              nameOverride={r.name}
              sub={`${r.tag}・${etfMetric(r)}`}
              quote={r.lq}
              active={baseCode(selected) === r.symbol}
              onClick={() => setSelected(r.symbol)}
              action={<StarToggle on={isWatched(r.symbol)} name={r.name || r.symbol} onToggle={() => toggleFromSearch(r.symbol)} />}
            />
          ))}
      </div>
    </section>
  );

  return (
    <div className="space-y-4" data-tour="watch-root">
      {/* 行情狀態、自動更新、立即更新、新手導覽、版面設定都放到頂欄（App 的頂部列留了插槽） */}
      {slots.chip &&
        ReactDOM.createPortal(
          <div className="flex flex-wrap items-center gap-1.5 text-xs" title="選一檔股票 → 看行情 → 送去技術分析。左邊挑標的，右邊看報價與模擬下單。紅色代表上漲、綠色代表下跌（台灣習慣，可用右邊按鈕切換）。">
            <button
              type="button"
              onClick={() => setPolling(!polling)}
              aria-pressed={polling}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-white/10 bg-white/5 text-slate-400 hover:text-white cursor-pointer"
            >
              <span
                aria-hidden="true"
                className={`w-[7px] h-[7px] rounded-full ${polling ? 'ta-live-dot' : 'bg-slate-500'}`}
              />
              {polling ? '即時行情・每 5 秒更新（休市 30 秒）' : '已暫停自動更新'}
              <span className="mono">{updatedAt}</span>
            </button>
            <RefreshButton
              onRefresh={manualRefresh}
              title="馬上重新抓報價與分時走勢（每 10 秒最多一次）"
              className="min-w-[104px] px-2.5 py-1 rounded-[10px]"
            />
            <button
              type="button"
              onClick={onShowTour}
              className="px-2.5 py-1 rounded-[10px] border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              新手導覽
            </button>
          </div>,
          slots.chip,
        )}
      {slots.layout && ReactDOM.createPortal(<LayoutMenu ctl={cardCtl} />, slots.layout)}

      {netError && (
        <div className="rounded-xl border border-rose-700 bg-rose-950/60 text-rose-200 text-sm px-4 py-3">
          ⚠️ {netError}
        </div>
      )}

      <div className={`grid grid-cols-1 gap-4 items-start ${listMini ? 'xl:grid-cols-[84px_minmax(0,1fr)]' : 'xl:grid-cols-[380px_minmax(0,1fr)]'}`}>
        {/* ===== 左：清單（可收合成細條：只剩代號＋漲跌色點）===== */}
        <aside
          className={`ta-card xl:sticky xl:top-0 xl:max-h-[calc(100vh-130px)] flex flex-col bg-slate-900/90 border border-slate-800 rounded-2xl gap-3 ${listMini ? 'p-2 items-stretch' : 'p-4 gap-3.5'}`}
          data-tour="watch-list"
        >
          {listMini ? (
            <>
              <button
                type="button"
                onClick={() => setListMini(false)}
                aria-expanded="false"
                aria-label="展開左側清單"
                title="展開清單"
                className="ta-icon w-9 h-9 mx-auto shrink-0 rounded-lg grid place-items-center text-slate-400 hover:text-white cursor-pointer"
              >
                ⇥
              </button>
              <nav className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5" aria-label={listTop === 'hold' ? '我的持股（精簡）' : '自選股（精簡）'}>
                {(listTop === 'hold' ? holdRows : watchRows).map((s) => {
                  const lq = quotes[baseCode(s)];
                  const c = lq?.change_pct;
                  const on = baseCode(selected) === baseCode(s);
                  return (
                    <button
                      type="button"
                      key={s}
                      onClick={() => setSelected(s)}
                      aria-current={on ? 'true' : undefined}
                      title={`${lq?.name || s}${c == null ? '' : `　${c > 0 ? '+' : ''}${fmt(c)}%`}`}
                      className={`ta-key w-full rounded-xl py-1.5 flex flex-col items-center gap-1 text-[11px] mono cursor-pointer ${on ? 'ta-key-on text-white' : 'text-slate-300'}`}
                    >
                      <span className="truncate max-w-full px-1">{baseCode(s)}</span>
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ background: c > 0 ? 'var(--up)' : c < 0 ? 'var(--down)' : 'rgb(var(--slate-500))' }}
                      />
                    </button>
                  );
                })}
              </nav>
            </>
          ) : (
          <>
          <div className="flex items-center gap-2 shrink-0">
          <div className="ta-track grid grid-cols-2 gap-1.5 p-1.5 rounded-xl flex-1" role="tablist" aria-label="左側清單">
            {LIST_TABS.map(([id, label, first]) => (
              <button
                type="button"
                key={id}
                role="tab"
                aria-selected={listTop === id}
                onClick={() => listTop !== id && setListTab(first)}
                className={`ta-key py-2.5 px-1 rounded-xl text-sm cursor-pointer transition-colors ${
                  listTop === id ? 'ta-key-on text-white font-semibold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
                <span className="mono text-[10px] opacity-60 ml-1">{id === 'watch' ? watch.length : holdings.length}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setListMini(true)}
            aria-expanded="true"
            aria-label="收合左側清單"
            title="收合清單（只留代號，右邊畫面用滿寬度）"
            className="ta-icon w-8 h-8 shrink-0 rounded-lg grid place-items-center text-slate-400 hover:text-white cursor-pointer"
          >
            ⇤
          </button>
          </div>

          {LIST_VIEWS[listTop] && (
            <fieldset className="flex items-center gap-2 shrink-0 order-1 border-0 p-0 m-0 min-w-0">
              <legend className="sr-only">檢視</legend>
              <span className="text-[11px] text-slate-500 mr-auto">
                {LIST_VIEWS[listTop].find(([v]) => v === listTab)?.[2]}
              </span>
              {LIST_VIEWS[listTop].map(([v, label, hint]) => (
                <button
                  type="button"
                  key={v}
                  aria-pressed={listTab === v}
                  title={hint}
                  onClick={() => setListTab(v)}
                  className={`ta-key px-3 py-1.5 rounded-lg text-xs cursor-pointer ${
                    listTab === v ? 'ta-key-on text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </fieldset>
          )}

          {listTop === 'watch' && (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-haspopup="dialog"
              className="ta-key shrink-0 order-2 flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer text-left"
            >
              <span aria-hidden="true">⌕</span>
              搜尋代號或台股名稱，加入自選
              <kbd className="ml-auto mono text-[10px] text-slate-500 border border-white/10 rounded px-1.5 py-0.5">/</kbd>
            </button>
          )}

          {(listTab === 'watch' || listTab === 'div' || listTab === 'overview') && (
            // 篩選與排序收成一列，點開才展開（清單可以多看幾檔）；摘要寫出目前條件，有篩選時用強調色
            <div data-tour="watch-filters" className="shrink-0 order-1">
              <button
                type="button"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen(!filtersOpen)}
                className="w-full flex items-center gap-2 text-[11.5px] text-slate-400 hover:text-slate-200 cursor-pointer text-left"
              >
                <span aria-hidden="true">⚲</span>
                <span className="shrink-0">{listTab === 'watch' ? '篩選與排序' : '篩選'}</span>
                <span className={`truncate ${filterActive ? 'text-sky-300' : 'text-slate-500'}`}>{filterSummary}</span>
                <span aria-hidden="true" className="ml-auto">
                  {filtersOpen ? '▴' : '▾'}
                </span>
              </button>
              {filtersOpen && (
                <div className="mt-2.5 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                  {[
                    ['ALL', '全部'],
                    ['TW', '台股'],
                    ['INTL', '美股'],
                  ].map(([k, label]) => (
                    <button
                      type="button"
                      key={k}
                      aria-pressed={mktFilter === k}
                      title={k === 'INTL' ? '美股與其他海外市場' : undefined}
                      onClick={() => setMktFilter(k)}
                      className={`ta-key px-3.5 py-1.5 rounded-full text-xs cursor-pointer ${
                        mktFilter === k ? 'ta-key-on text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {label} <span className="mono text-[10px] opacity-70">{mktCounts[k]}</span>
                    </button>
                  ))}
                  <select
                    value={catFilter}
                    onChange={(e) => setCatFilter(e.target.value)}
                    aria-label="依類型篩選"
                    className={`ta-key rounded-full text-xs px-3 py-1.5 cursor-pointer ${
                      catFilter !== 'ALL' ? 'ta-key-on text-white' : 'text-slate-400'
                    }`}
                  >
                    {[
                      ['ALL', '全部類型'],
                      ['STOCK', '股票'],
                      ['ETF', 'ETF'],
                      ['BOND', '債券'],
                    ].map(([k, label]) => (
                      <option key={k} value={k} className="bg-slate-900 text-slate-100">
                        {label}（{catCounts[k]}）
                      </option>
                    ))}
                  </select>
                  {listTab === 'watch' && (
                    <button
                      type="button"
                      aria-pressed={holdOnly}
                      title="只看有持股的自選股"
                      onClick={() => setHoldOnly(!holdOnly)}
                      className={`ta-key px-3.5 py-1.5 rounded-full text-xs cursor-pointer ${
                        holdOnly ? 'ta-key-on text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      持有
                    </button>
                  )}
                  </div>
                  {listTab === 'watch' && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-400">
                      排序
                      <select
                        value={sortKey}
                        onChange={(e) => setSortKey(e.target.value)}
                        aria-label="自選股排序"
                        className="bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-slate-200"
                      >
                        <option value="default">我的順序（可拖動）</option>
                        <option value="chg">漲幅大→小</option>
                        <option value="chgAsc">跌幅大→小</option>
                        <option value="turn">成交金額</option>
                      </select>
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          <div ref={listRef} className="flex-1 min-h-[120px] overflow-y-auto space-y-3 pr-1.5 py-1 order-4">
            {listTab === 'watch' &&
              watchRows.map((s) => (
                <Row
                  key={s}
                  sym={s}
                  quote={quotes[baseCode(s)]}
                  spark={sparks[s]}
                  tag={categories[baseCode(s)]}
                  bell={bellOf(s)}
                  active={baseCode(selected) === baseCode(s)}
                  onClick={() => setSelected(s)}
                  drag={
                    sortKey === 'default'
                      ? {
                          dragging: dragSym === s,
                          over: overSym === s && dragSym !== s,
                          onDragStart: (e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', s);
                            setDragSym(s);
                          },
                          onDragEnd: () => {
                            setDragSym(null);
                            setOverSym(null);
                          },
                          onDragOver: (e) => {
                            if (!dragSym) return;
                            e.preventDefault();
                            if (overSym !== s) setOverSym(s);
                          },
                          onDrop: (e) => {
                            e.preventDefault();
                            if (dragSym) moveWatch(dragSym, s);
                            setDragSym(null);
                            setOverSym(null);
                          },
                        }
                      : undefined
                  }
                  action={
                    <button
                      type="button"
                      title="從自選移除"
                      aria-label={`從自選移除 ${s}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeSymbol(s);
                      }}
                      className="ta-icon ta-reveal w-8 h-8 rounded-lg inline-flex items-center justify-center text-[14px] text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      ✕
                    </button>
                  }
                />
              ))}
            {listTab === 'overview' && (
              <OverviewPanel
                symbols={watchRows}
                rows={overviewRows}
                quotes={quotes}
                selected={selected}
                onSelect={setSelected}
                loading={overviewLoading}
              />
            )}
            {listTab === 'div' && (
              <DividendCalendar
                symbols={holdRows}
                quotes={quotes}
                categories={categories}
                selected={selected}
                holdings={holdings}
                fx={fx}
                onSelect={(x) => {
                  setSelected(x);
                  setRightTab('quote');
                  setProfileTab('div');
                  cardCtl.reveal('profile');
                  goTab?.('watch');
                }}
              />
            )}
            {listTab === 'hold' && (
              <HoldingsPanel
                holdings={holdings}
                quotes={quotes}
                fx={fx}
                fxWarn={fxWarn}
                holdCurrencies={holdCurrencies}
                sparks={sparks}
                selected={selected}
                onSelect={setSelected}
                onBuy={(r) => {
                  // 加碼：帶入代號與現價（沒有報價就用成本），股數沿用下單卡原本的設定
                  setSelected(r.symbol);
                  setRightTab('quote');
                  goTab?.('watch');
                  cardCtl.reveal('order');
                  setTimeout(() => document.querySelector('[data-card="order"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
                  setOrder((o) => ({
                    ...o,
                    side: 'BUY',
                    price: String(r.price ?? r.cost),
                    priceType: 'LIMIT',
                    session: 'REGULAR',
                  }));
                  say('已帶入加碼買進委託：確認股數後「加入暫存匣」再按「成交」，就會合併進持股並寫入下單紀錄');
                }}
                onSell={(r) => {
                  // 台股：整張用張；不足 1000 股用零股；超過 1000 股又不是整張，先帶整張，零頭要再下一筆零股
                  const t = isTW(r.symbol);
                  const lots = Math.floor(r.shares / 1000);
                  const rest = Math.round((r.shares - lots * 1000) * 10000) / 10000;
                  const round = t && lots > 0;
                  setSelected(r.symbol);
                  setRightTab('quote');
                  goTab?.('watch');
                  cardCtl.reveal('order');
                  setTimeout(() => document.querySelector('[data-card="order"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
                  setOrder((o) => ({
                    ...o,
                    side: 'SELL',
                    lotType: t ? (round ? 'ROUND' : 'ODD') : o.lotType,
                    qty: round ? lots : r.shares,
                    price: String(r.price ?? r.cost),
                    priceType: 'LIMIT',
                    session: 'REGULAR', // 之前選了盤後的話，整張會鎖成收盤價，帶入的價格就沒作用
                  }));
                  say(
                    round && rest > 0
                      ? `已帶入賣出 ${lots} 張；剩下的 ${rest} 股請成交後再切「零股」下一筆`
                      : '已帶入賣出委託：確認右側下單面板後「加入暫存匣」再按「成交」，就會寫入交易紀錄',
                  );
                }}
                say={say}
                onSendHoldings={onSendHoldings}
                prefill={holdPrefill}
                onPrefillUsed={() => setHoldPrefill(null)}
              />
            )}
            {listTab === 'watch' && watch.length > 0 && watchRows.length === 0 && (
              <div className="text-sm text-slate-500 text-center py-6">
                這個篩選條件下沒有自選股，可改選「全部」或新增代號。
              </div>
            )}
            {listTab === 'watch' && watch.length === 0 && (
              <div className="text-sm text-slate-500 text-center py-6">
                清單是空的，點上方的搜尋列（或按 /）找股票，按 ★ 加入。
              </div>
            )}
          </div>
          {/* 提醒：不佔分頁，收在清單底部的抽屜；打開時清單讓出高度 */}
          <div className="shrink-0 order-5 border-t border-white/10 pt-3" data-tour="watch-alerts">
            <button
              type="button"
              aria-expanded={alertsOpen}
              aria-controls="watch-alerts-drawer"
              onClick={() => setAlertsOpen(!alertsOpen)}
              className={`ta-key w-full flex items-center gap-2 rounded-lg px-3 py-2 text-xs cursor-pointer ${
                alertsOpen ? 'ta-key-on text-white' : 'text-slate-300'
              }`}
            >
              {alerts.some((a) => !a.active) && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />}
              提醒 {alerts.length} 則
              {alerts.some((a) => !a.active) && (
                <span className="text-amber-300">・{alerts.filter((a) => !a.active).length} 則已觸發</span>
              )}
              <span className="ml-auto text-slate-500" aria-hidden="true">{alertsOpen ? '▾' : '▴'}</span>
            </button>
            {alertsOpen && (
              <div id="watch-alerts-drawer" className="mt-2 max-h-[45vh] overflow-y-auto pr-1">
                <AlertsPanel alerts={alerts} setAlerts={setAlerts} selected={selected} log={alertLog} />
              </div>
            )}
          </div>
          {listTab === 'watch' && (
            <div className="shrink-0 order-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
              <span title={sortKey === 'default' ? '按住列左邊的 ⠿ 拖到其他列上放開；鍵盤：選好一檔按 Alt＋↑↓' : '排序選「我的順序」時才能拖動'}>
                {sortKey === 'default' ? '拖動 ⠿ 排序' : '排序中（不能拖動）'}
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="mono text-[10px] border border-white/10 rounded px-1">↑</kbd>
                <kbd className="mono text-[10px] border border-white/10 rounded px-1">↓</kbd>
                換上／下一檔
              </span>
              <button
                type="button"
                onClick={() => {
                  // 還原會蓋掉整份自選清單（含自己排的順序），先確認
                  if (!window.confirm(`把自選股還原成預設 8 檔？目前的 ${watch.length} 檔與排列順序會被取代。`)) return;
                  setWatch(DEFAULT_WATCH);
                  notifySaved('自選股已還原為預設 8 檔');
                }}
                className="ml-auto hover:text-slate-300 cursor-pointer"
              >
                共 {watch.length} 檔・↺ 還原預設
              </button>
            </div>
          )}
          </>
          )}
        </aside>
        <SearchPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          watch={watch}
          names={Object.fromEntries(Object.entries(quotes).map(([k, v]: [string, any]) => [k, v?.name || '']))}
          onOpen={(sym) => setSelected(sym)}
          onToggle={toggleFromSearch}
        />

        {/* ===== 右：報價卡（內含分頁）＋ 內容 ===== */}
        <section className="min-w-0 space-y-3.5">
          <div className="ta-card bg-slate-900/90 border border-slate-800 rounded-2xl px-4 py-3.5" data-tour="watch-quote">
            {/* 問候列（今天自選幾漲幾跌、持股市值與損益、提醒）併進報價卡頂端，少一層框 */}
            <div className="pb-3 mb-3 border-b border-white/10">
            <GreetingBar
              watch={watch}
              quotes={quotes}
              holdings={holdings}
              fx={fx}
              alerts={alerts}
              onOpenHold={() => setListTab('hold')}
              onOpenAlerts={() => setAlertsOpen(true)}
            />
            </div>
            {q ? (
              // 股價固定在右上角、左邊文字單行：換標的時（來源說明長短不同）數字位置不會跳
              <div className="flex items-start justify-between gap-3 min-h-[76px]">
                <div className="min-w-0 flex-1">
                  <div className="text-[22px] font-extrabold text-white truncate">
                    {q.name}
                    <small className="ml-1.5 text-[13px] font-medium text-slate-400 mono">{q.symbol}</small>
                  </div>
                  <div className="mt-1 flex items-center gap-1 min-w-0">
                    <span className="shrink-0 inline-block px-2 py-0.5 rounded-full text-[11px] bg-sky-500/20 text-sky-300">{marketName(selected)}</span>
                    {categories[baseCode(selected)] && <CatChip cls={categories[baseCode(selected)]} />}
                    {q.error ? (
                      <span className="text-xs text-rose-300 truncate" title={`抓取失敗：${q.error}（為避免誤導，不顯示任何替代數字）`}>
                        抓取失敗：{q.error}（為避免誤導，不顯示任何替代數字）
                      </span>
                    ) : q.notice && q.price == null && !dq.tag ? (
                      <span className="text-xs text-amber-200/90 truncate" title={q.notice}>
                        {q.notice}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400 truncate" title={`真實資料・${q.source}・${dq.tag === '試撮' ? '試撮時間' : '最後成交'} ${q.quote_time || '--'}`}>
                        真實資料・{String(q.source || '').split('（')[0]}・{dq.tag === '試撮' ? '試撮時間' : '最後成交'} {q.quote_time || '--'}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className={`mono text-[28px] sm:text-[38px] leading-tight font-extrabold ${colorOf(dq.change)} ${dq.tag ? 'opacity-80' : ''}`}>
                    {/* 價格變動時底色短暫閃紅／綠、數字上浮／下沉，和左側清單同一筆報價一起跳；key 隨價格變動才會重播動畫 */}
                    <span
                      key={dq.price}
                      className={`inline-block rounded-lg px-1.5 -mx-1.5 transition-colors duration-700 ${priceFlash ? `ta-tick-${priceFlash}` : ''}`}
                      style={{ background: priceFlash === 'up' ? 'var(--up-bg)' : priceFlash === 'down' ? 'var(--down-bg)' : 'transparent' }}
                    >
                      {fmt(dq.price)}
                    </span>
                  </div>
                  {dq.tag === '試撮' && (
                    <div className="text-[11px] text-amber-300" title={TRIAL_TIP}>
                      試撮價（尚未開盤成交{q.trial_volume != null ? `・試撮量 ${fmt(q.trial_volume, 0)} 張` : ''}）
                    </div>
                  )}
                  {dq.tag === '昨收' && (
                    <div className="text-[11px] text-slate-400" title="今天還沒有成交，也還沒開始試撮（8:30 開始），先顯示昨天收盤價。">
                      昨收（今日尚未成交）
                    </div>
                  )}
                  {q.price_is_mid && (
                    <div className="text-[11px] text-amber-300" title="證交所這一刻沒有回傳成交價，這裡顯示的是最佳買價與最佳賣價的平均，不是實際成交價；有成交後會自動換成成交價。">
                      買賣中間價（尚未成交）
                    </div>
                  )}
                  <span
                    className={`mono inline-block mt-1 px-2.5 py-0.5 rounded-full text-[13px] font-semibold whitespace-nowrap ${colorOf(dq.change)}`}
                    style={{
                      background: `color-mix(in srgb,${dq.change > 0 ? 'var(--up)' : dq.change < 0 ? 'var(--down)' : 'rgb(var(--slate-400))'} 16%,transparent)`,
                      boxShadow: dq.change && !dq.tag ? `0 0 18px color-mix(in srgb,${dq.change > 0 ? 'var(--up)' : 'var(--down)'} 30%,transparent)` : undefined,
                    }}
                  >
                    {dq.change > 0 ? '▲' : dq.change < 0 ? '▼' : ''} {fmt(Math.abs(dq.change))}（{dq.change_pct > 0 ? '+' : ''}
                    {fmt(dq.change_pct)}%）
                  </span>
                </div>
              </div>
            ) : (
              <div className="min-h-[76px] py-3 text-sm text-slate-400">正在抓取 {selected} 的報價…</div>
            )}
            <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
              <button
                type="button"
                onClick={() => goOrder('BUY')}
                className="px-3 py-1.5 rounded-[10px] text-[12.5px] font-bold text-white cursor-pointer hover:brightness-110"
                style={{ background: 'linear-gradient(135deg,var(--up),color-mix(in srgb,var(--up) 60%,#000))' }}
              >
                買進
              </button>
              <button
                type="button"
                onClick={() => goOrder('SELL')}
                className="px-3 py-1.5 rounded-[10px] text-[12.5px] font-bold text-[#04130d] cursor-pointer hover:brightness-110"
                style={{ background: 'linear-gradient(135deg,var(--down),color-mix(in srgb,var(--down) 60%,#000))' }}
              >
                賣出
              </button>
              {[
                ['加入我的持股', () => {
                  setHoldPrefill({ symbol: baseCode(selected), shares: '', cost: String(q?.price ?? '') });
                  setListTab('hold');
                }, undefined],
                ['設提醒', () => setListTab('alerts'), undefined],
                ['存股試算', () => openSavings?.(baseCode(selected)), '到存股計畫，用這檔的長期報酬率試算定期定額'],
                [inWatch ? '移出自選' : '加入自選', toggleWatch, undefined],
              ].map(([label, fn, hint]: any) => (
                <button
                  type="button"
                  key={label}
                  onClick={fn}
                  title={hint}
                  className="px-3 py-1.5 rounded-[10px] border border-white/10 bg-white/5 text-[12.5px] text-slate-100 hover:bg-white/10 cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3">
              <StockTabs active={active === 'watch' ? (rightTab === 'heatmap' ? 'heatmap' : 'watch') : active} onGo={onStockTab} />
            </div>
          </div>

          {active === 'mod1' && techPanel}
          {active === 'mod2' && newsPanel}
          {active === 'watch' && rightTab === 'heatmap' && (
            <>
            <HeatmapPanel
              watch={watch}
              holdings={holdings}
              selected={selected}
              onSelect={setSelected}
              onOpenQuote={(s) => {
                setSelected(s);
                setRightTab('quote');
              }}
              onSendMod1={(it) => onSendToMod1(quotes[baseCode(it.symbol)] || it)}
              onSendMod2={(it) => onSendToMod2(it.symbol, it.name)}
            />
            {rankPanel}
            </>
          )}
          {active === 'watch' && rightTab === 'quote' && q && (
            <>
              <StatsKpis q={q} tw={tw} etf={etfFlag} volRatio={selOverview?.volume_ratio} />
              <CardGrid ctl={cardCtl} render={renderCard} />
            </>
          )}
        </section>
      </div>

      <AiDrawer
        q={q}
        open={aiOpen}
        task={aiTask}
        setTask={setAiTask}
        onClose={() => setAiOpen(false)}
        m1Data={m1Data}
        m2Data={m2Data}
        digest={newsData}
        onRunTech={() => onSendToMod1?.(quoteOf(selected), { silent: true })}
      />

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-800 border border-slate-600 text-white text-sm px-4 py-2 rounded-xl shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

// 其他頁面（多圖走勢、大盤籌碼、存股計畫）一鍵切到看盤頁看某一檔：看盤頁掛上時讀 _pendingWatch
const openInWatch = (sym) => {
  if (!sym) return;
  const detail = { select: normSym(sym), rightTab: 'quote' };
  bus._pendingWatch = detail;
  bus.goTab?.('watch');
  window.dispatchEvent(new CustomEvent('watch-action', { detail }));
};

export { WatchPage, openInWatch };
