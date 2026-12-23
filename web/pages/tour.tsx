// 新手導覽（會真的切換頁面、打開對應分頁，並把要看的區塊框起來）＋「功能怎麼串在一起」說明
import { bus } from '../bus';
import { LS_TOUR, writeLS } from '../ui';

const { useState, useEffect, useRef } = React;


// 導覽分章：內容越來越多，一次走完太長；說明頁可以只挑一章看
const CHAPTERS = [
  { id: 'basic', title: '入門', desc: '導覽列、大盤指數列、說明頁在哪裡' },
  { id: 'watch', title: '看盤與模擬下單', desc: '自選股、行情、市場熱力、我的持股、下單選項與暫存匣' },
  { id: 'market', title: '大盤籌碼、產業鏈與多圖走勢', desc: '開盤前看大環境、全部產業一張圖、一次看多檔分時走勢、自訂版面' },
  { id: 'analysis', title: '技術分析・回測・新聞', desc: '支撐壓力與買賣條件、回測這檔、新聞是否已反映' },
  { id: 'risk', title: '組合風控、下單紀錄與交易檢討', desc: '持股集中度與壓力測試、每筆模擬成交、交易紀錄找壞習慣' },
  {
    id: 'savings',
    title: '存股計畫',
    desc: '定期定額正推反推、股息試算、生命週期退休試算、多檔投資組合',
  },
  { id: 'ai', title: '設定與 AI', desc: '接雲端或本地模型、各頁 AI 解讀' },
];

// chapter＝屬於哪一章；go＝切到哪一頁；watch＝看盤頁要開哪個左側／右側分頁；
// savings＝存股計畫頁要開哪個分頁；target＝要框起來的區塊（data-tour）
const TOUR_STEPS = [
  {
    chapter: 'basic',
    title: '歡迎',
    body: '這是「看盤 + 分析 + 模擬交易」的工具。行情是真實資料；分析由程式計算，AI 只是選配（到「設定」接雲端或本地模型）。接下來會一頁一頁帶你看，每一步都會切到那一頁並把位置框起來，你也可以直接在框內操作。',
    go: 'watch',
  },
  {
    chapter: 'basic',
    title: '左側導覽列',
    body: '所有功能都在左邊（手機版點左上角 ☰ 打開選單）：行情（個股／大盤籌碼／產業鏈／多圖走勢；「個股」頁的報價卡裡再分行情、技術分析、新聞研究、市場熱力四個分頁）、分析（策略回測）、風控與檢討（組合風控／交易檢討）、長期規劃（存股計畫）、系統（自檢／設定／說明）。展開時目前頁面的標籤會和右邊內容區連在一起；最下方「« 收合」可縮成浮動的圖示膠囊（目前頁面是亮色圓形，滑到圖示上會顯示名稱），也顯示目前用的 AI。最上面一排是全站工具：搜尋代號或名稱（Enter 跳到該股，打字時會篩選左邊清單）、✦ AI 分析、紅漲綠跌配色、減少動態、版面設定、畫面縮放、匯出報告、重置。',
    go: 'watch',
    target: 'sidebar',
  },
  {
    chapter: 'basic',
    title: '個股頁的四個分頁',
    body: '報價卡下方有四個分頁：行情（走勢、五檔、模擬下單、新聞、估值、基本資料）、技術分析（K 線、買賣訊號、支撐壓力）、新聞研究（新聞語氣與是否已反映）、市場熱力（熱力圖＋熱門漲跌、ETF、主題排行）。左邊的清單一直都在，四個分頁看的是同一檔股票：在分頁裡點左邊另一檔，內容會跟著換（自動帶入時不會呼叫 AI，要 AI 請按該頁的按鈕）。',
    go: 'watch',
    target: 'stock-tabs',
  },
  {
    chapter: 'basic',
    title: '大盤指數列',
    body: '頂部一直顯示加權指數、S&P 500、那斯達克、道瓊、費半與美元匯率（真實資料，每 30 秒更新），紅漲綠跌。',
    go: 'watch',
    target: 'index-bar',
  },
  {
    chapter: 'basic',
    title: '說明頁',
    body: '說明頁有「功能怎麼串在一起」的流程圖（每個方塊都能點去那一頁或從那一步開始導覽）、K 線怎麼看、基本交易策略與名詞辭典。導覽分成好幾章（看盤與下單、大盤與多圖、分析、風控與檢討、存股計畫、設定與 AI），在說明頁可以只挑想看的那一章；看盤頁「新手導覽」直接從看盤章開始。',
    go: 'guide',
    target: 'guide-flow',
  },
  {
    chapter: 'watch',
    title: '自選股：市場與分類',
    body: '「篩選與排序」那一列點開：先選「全部／台股／美股」，再用「類型」下拉選單篩選股票、ETF 或債券，「持有」只看有持股的；收起來時會寫出目前的條件。排序選「我的順序」時，按住每列左邊的 ⠿ 拖到別列放開就能調整順序（鍵盤：選好一檔按 Alt＋↑↓）。點上方搜尋列（或按 /）打代號或台股名稱（2330、台積電、NVDA），按 ★ 加入自選、Enter 開啟該股；↑↓ 換上／下一檔。清單右上角 ⇤ 可收成只剩代號的細條，個股畫面用滿寬度。',
    go: 'watch',
    watch: { listTab: 'watch' },
    target: 'watch-filters',
  },
  {
    chapter: 'watch',
    title: '右側：行情',
    body: '報價卡有最新成交價，下面的卡片有走勢（交易時段內線尾會接上每 5 秒的最新成交價；可切分時、5 日、日 K，日 K 會標出頭和底、多頭確認與出場等 K 線收盤規則的標記，以及雙頂／雙底、頭肩、楔形等反轉型態的頸線（虛線）；滑鼠移上去看該點的時間、價、量；分時圖上的彩色圓點是新聞發布時間：紅利多、綠利空、灰中性，停上去看標題、點一下開原文，不想看可在圖右上取消勾選）、今日與 52 週區間位置、開高低收、量比、振幅、五檔。',
    go: 'watch',
    watch: { rightTab: 'quote' },
    target: 'watch-quote',
  },
  {
    chapter: 'watch',
    title: '卡片：拖曳、加寬、收合、隱藏',
    body: '報價卡最上面一行是問候語與指標卡（持股市值、今日損益、未實現損益、提醒，點了直接打開）。行情分頁最上方是這檔的報價與「買進／賣出／加入我的持股／設提醒／存股試算」按鈕，接著一排大數字卡（成交量與量比、開盤與昨收、最高與漲停、最低與跌停、日內振幅與最小跳動），下面是一排卡片：分時走勢、五檔・區間（委買委賣五檔＋今日／52 週區間）、模擬下單、相關新聞、估值參考（下方附分析師共識：目標價區間、評等分布、券商調升調降；ETF 與債券不顯示）、基本資料・配息、我的持股。每張卡的 ⋮⋮ 可以拖曳換位置（鍵盤按方向鍵也行），⇔ 加寬成整列，▾ 收合，✕ 隱藏；右上角「版面設定」可以勾選顯示哪些卡、全部收合或展開、還原預設。相關新聞卡有利多／中性／利空比例、已反映程度、分類篩選與原文連結；基本資料卡分基本資料、財報、配息三類（美股多一個「持股結構」：機構與內部人持股、前 10 大機構、內部人買賣）；我的持股卡有全部持股的配置圓餅與各檔損益。設定會記住，也包含在備份裡。',
    go: 'watch',
    watch: { rightTab: 'quote' },
    target: 'watch-quote',
  },
  {
    chapter: 'watch',
    title: '✦ AI 分析（右側抽屜）',
    body: '最上面的「✦ AI 分析」會從右側滑出抽屜（個股頁可選任務：個股研究、技術面、事件、貼文章（貼上一篇文章讓 AI 判斷對這檔的影響）；策略回測、組合風控、交易檢討頁也有專屬右側 AI 抽屜）。下面列出每個資料面向（價格走勢、技術指標、籌碼面、基本面與評價、財報與市場預期、分析師與持股結構、近期新聞與公告、大盤環境（含近期重要經濟事件）、我的持股部位）有沒有資料，點開看實際內容；沒資料的標「資料不足」、不能勾。勾好後點建議問題或自己輸入，按按鈕才會送出（用你的 AI 連線，可能產生費用）：有填問題就直接回答那個問題，留空才寫完整報告。沒勾的面向不會抓也不會送給 AI，它會寫「資料不足」而不是用常識猜；回答裡的數字仍會逐一核對。需要先在設定頁新增 AI 連線。',
    go: 'watch',
    watch: { rightTab: 'quote' },
    target: 'ai-drawer-btn',
  },
  {
    chapter: 'watch',
    title: '基本資料與配息',
    body: '行情分頁往下的「基本資料・配息」卡（預設收合，導覽會幫你展開）可看公司／ETF 資料、配息頻率、哪幾個月除息、下一次除息日與發放日（已公告或依歷史推測，會標明），ETF 還有成分股與權重。',
    go: 'watch',
    watch: { rightTab: 'info' },
    target: 'watch-cards',
  },
  {
    chapter: 'watch',
    title: '股市熱力圖',
    body: '報價卡下方的「市場熱力」分頁：上面是熱力圖，一格一檔、依族群分區，方塊大小＝成交金額（可切換市值、等權重、我的持股市值），顏色＝今天漲跌（紅漲綠跌）。範圍可選「我的自選＋持股」「台股熱門族群」「台股全產業」「美股核心」「美股全產業」。單擊選股、雙擊看行情，下方按鈕可一鍵送技術分析或「查今天的新聞」。熱力圖下面是排行（原本左側的「探索」）：台股／美股的熱門升幅、熱門跌幅、成交熱門、台股 ETF 精選與主題榜，點一檔就選中、★ 加入自選。',
    go: 'watch',
    watch: { rightTab: 'heatmap' },
    target: 'heatmap',
  },
  {
    chapter: 'watch',
    title: '我的持股（所有頁面共用）',
    body: '在左側「我的持股」輸入代號、股數、成本，或貼券商 CSV。每檔有「分析」（跳到技術分析並對照你的成本）、「加碼」「賣出」（帶入買進／賣出委託）；新增或匯入的持股也會在「下單紀錄」記一筆。這份持股會自動同步到技術分析與組合風控。最上方是總市值、今日損益、未實現損益；「持股占比・對帳細節」點開有圓餅圖（同一檔不同券商會合併，前 6 檔各自一塊）與帳戶現金、投資金額、已領配息的對帳；每檔的按鈕滑過或選中那一列才出現；按住每列左邊的 ⠿ 拖到別列放開可以調整順序（鍵盤：選好一檔按 Alt＋↑↓）；「＋ 新增持股／CSV 匯入」點開填寫。',
    go: 'watch',
    watch: { listTab: 'hold', rightTab: 'quote' },
    target: 'watch-list',
  },
  {
    chapter: 'watch',
    title: '成交模擬交易 → 規則確認下單 → 交易檢討',
    body: '填好委託後先做「規則確認下單」（勾選個人交易規則），即可按「規則確認並直接成交」或「加入暫存匣」再按「成交」：買進會加入我的持股（自動算平均成本），賣出會扣持股並寫入交易紀錄（含手續費與證交稅），接著點「前往交易檢討」進行行為審計。委託選項跟券商 App 一樣：台股有盤中／盤後、限價／漲停／跌停／平盤／市價、ROD／IOC／FOK，價格與數量有 −／＋（價格依跳動檔位）；美股有一般委託／觸價單／限定開盤／限定收盤、市價賣出、長效單與外幣／台幣交割；海外的券商手續費可填費率與每筆最低收費，預估金額與成交紀錄都會算進去。',
    go: 'watch',
    watch: { rightTab: 'quote' },
    target: 'watch-order',
  },
  {
    chapter: 'watch',
    title: '技術檢視・提醒・配息',
    body: '「自選」切到「技術」檢視，一張表看所有自選股的 RSI、距 20 日均線、量比與趨勢，表上方有趨勢分布圓餅與 RSI × 距 MA20 象限圖（點圓點切到該股），點欄位標題可排序；清單底部的「提醒」設價格／漲跌幅／RSI 條件（網頁開著才會檢查）；「我的持股」切到「配息」檢視看整份清單哪幾個月除息（12 個月格）、持股預估每月股利。',
    go: 'watch',
    watch: { listTab: 'overview' },
    target: 'watch-list',
  },
  {
    chapter: 'market',
    title: '大盤籌碼',
    body: '開盤前先看大環境：國際指數與美股期貨、本週國際經濟日曆（CPI、非農、央行利率決議等，台灣時間，自動跳到下一個事件）、台指期日盤＋夜盤（含期現貨價差）、三大法人近 10 日買賣超、外資近 10 日買賣超直條圖、台灣 50 權值股產業權重圓餅、產業漲跌排行、類股成交比重資金流向與台灣 50 成分股。全部是公開資料，不需金鑰。頁面上方「這頁怎麼用」有每張卡片的說明。',
    go: 'board',
    target: 'board-root',
  },
  {
    chapter: 'market',
    title: '產業鏈地圖',
    body: '大盤在中心，全部證交所類股依上下游分圈繞行，用即時類股指數上色（紅漲綠跌，球越大成交越多；漲跌越大引力與天氣越強：大漲龍捲風、大跌漩渦）。點有「鏈」標記的產業展開上中下游環節，光點代表資金流向；再點環節看成分個股。拖曳平移、滾輪縮放、Esc 返回上一層；展開後可按「回放近 30 日」看漲跌怎麼由上游傳到下游。環節分類是自行整理的示意。',
    go: 'chains',
    target: 'chains-root',
  },
  {
    chapter: 'market',
    title: '型態選股',
    body: '收盤後從上市櫃全部股票找出今天符合 10 種 K 棒型態的標的：偏多、偏空各 5 張卡片，數字是符合的檔數。點卡片看清單與採用的規則，可再點產業別（半導體、金融…）縮小範圍，再點一列就跳到那一檔；也能切到美股市值前 500 大，或只看自選股、持股。清單上方附這個型態過去之後怎麼走，和「任何一天買進」比較。',
    go: 'patterns',
    target: 'patterns-root',
  },
  {
    chapter: 'market',
    title: '多圖走勢',
    body: '一次看多檔當日分時走勢。格數可選 2×2／3×3／4×4，或按「▦ 點選格數」用滑鼠點出幾列幾欄，也可以在「自訂」輸入（每邊 1～6）；每格左上角輸入代號按 Enter。版面可以「＋ 新增版面」（最多 20 組），雙擊名稱改名，「帶入自選股／持股」一鍵填滿。',
    go: 'multichart',
    target: 'multichart-root',
  },
  {
    chapter: 'analysis',
    title: '個股頁：技術分析分頁',
    body: '報價卡下方的分頁可在行情、技術分析、新聞研究、熱力圖之間切換，看的是同一檔股票。這是技術分析分頁：輸入代號（下方會即時顯示名稱）按 Enter 或「查詢標的」：真實日 K 計算均線、RSI、MACD、ATR、支撐壓力，並給出買進／觀望／賣出條件。可切日線／週線，標示「規則引擎」或「AI」來源。K 線上方的「買賣訊號」可開關買賣標記，旁邊的選單可選「K 線收盤規則」（標出頭和底、多頭確認、跌破前一天低點出場、高檔大量轉弱，並用虛線畫出雙頂／雙底、頭肩、楔形等反轉型態）或「20 日突破」（都是固定規則，歷史統計沒有明顯優勢，僅供參考），「布林通道」可疊上波動範圍（預設關閉）；「K 線週期」除了日線、週線，也能切 5／15／60 分 K（只畫圖、不標訊號）。',
    go: 'mod1',
    target: 'mod1-query',
  },
  {
    chapter: 'analysis',
    title: '技術分析 × 我的持股',
    body: '如果你持有這檔，這裡會顯示持有股數與成本、目前未實現損益，以及「跌到停損價」「漲到目標價」時你的部位會賺賠多少。上方代號可一鍵切換分析你的其他持股；也能跳回看盤頁賣出或加碼。',
    go: 'mod1',
    target: 'mod1-holding',
  },
  {
    chapter: 'analysis',
    title: '回測這檔',
    body: '技術分析裡的「回測這檔」會把同一檔送到策略回測，用真實歷史日 K 模擬策略（預設雙均線，可換 KD、量價突破、法人連買等 9 種或自訂條件，並設停損停利與大盤濾網；訊號隔日開盤成交、扣手續費與稅）。回測的交易是「模擬成交」，不是你的真實交易。',
    go: 'mod1',
    target: 'mod1-backtest',
  },
  {
    chapter: 'analysis',
    title: '策略回測：先看單檔回測',
    body: '策略回測頁預設只顯示「單檔回測」，新手先用這個就夠了。要看今天自選股有哪些訊號、把多個策略組合、自己用條件積木寫策略或匯出 Pine v5，按右側「進階功能」展開。',
    go: 'mod3',
    target: 'mod3-modes',
  },
  {
    chapter: 'analysis',
    title: '策略回測：參數與結果',
    body: '在這裡選策略、期間、停損停利與大盤濾網，按「執行回測」。結果先看「績效總覽」與「交易明細」；想檢驗策略是不是只是剛好湊出來的，按結果列右側「更多驗證與工具」，裡面有環境與前後段驗證、參數最佳化、蒙地卡羅與 K 線回放。',
    go: 'mod3',
    target: 'mod3-params',
  },
  {
    chapter: 'analysis',
    title: '個股頁：新聞研究分頁',
    body: '切到報價卡下方的「新聞研究」分頁，輸入代號按「分析新聞」：自動從多個來源（台股：Google News、鉅亨網、Yahoo奇摩、MoneyDJ、證交所重訊與分析專欄）抓真實新聞，整理後挑出最重要的一則，用它發布當下已知的價格算「事件前漲了多少」（是否已反映）。畫面是研究摘要：整體語氣、已反映程度、資料缺口、事件時間軸，以及「我讀了這些」清單：每一則都有「原文↗」連結、可展開「細節」看逐則整理與發布後股價反應，點標題可改用它評估；沒整理的其他新聞收在清單下方（同樣有連結）。接了 AI 時，每則的利多／利空由 AI 判斷。想自己填標題、情緒測試假設，展開最下方「手動輸入」。',
    go: 'mod2',
    target: 'mod2-news',
  },
  {
    chapter: 'risk',
    title: '組合風控',
    body: '自動帶入「我的持股」，呈現風險等級、目前與目標配置雙圓餅、目標再平衡表、多情境壓力測試、最傷情境個股拖累排行（含過去 2 年真實最大回撤重演）、持股相關係數矩陣、分散與避險方式比較，以及 ETF 穿透曝險。也可點右上角「✦ AI 組合風控分析」打開右側抽屜做 AI 組合健檢。',
    go: 'mod4',
    target: 'mod4-source',
  },
  {
    chapter: 'risk',
    title: '下單紀錄',
    body: '每一筆模擬成交都會記在這裡：買進加進了哪檔持股、賣出平倉賺賠多少（附交易紀錄編號）。在我的持股新增或匯入的部位標「手動新增」「CSV 匯入」，更早就有的持股標「期初持股」。可以篩選買進／賣出、用代號找，每筆都能跳到個股行情、我的持股或交易檢討。上方的「練習流程」步驟條在策略回測、下單紀錄、交易檢討三頁都有：① 策略回測 → ② 今日訊號 → ③ 模擬下單 → ④ 下單紀錄 → ⑤ 交易檢討 → ⑥ 個人規則，點哪一步就跳過去。',
    go: 'orders',
    target: 'orders-root',
  },
  {
    chapter: 'risk',
    title: '交易檢討',
    body: '自動分析「我的交易紀錄」（模擬成交或 CSV 匯入）：檢討成績、勝負與賣飛分布圓餅、累積報酬曲線、每筆交易報酬分布、持有天數 × 報酬率散佈圖，並偵測賣太早、處置效應、報復性交易等壞習慣，最後產生 3 條規則（同步成為下單前的勾選清單）。右上角可開啟「✦ AI 交易教練分析」右側抽屜。',
    go: 'mod5',
    target: 'mod5-source',
  },
  {
    chapter: 'savings',
    title: '存股計畫：定期定額',
    body: '先選存股標的（例如 0050），系統用上市以來含息還原的資料算三種報酬率：歷史（上市以來年化）、穩定（近 15 年裡持有 5 年的中位數）、較差（第 20 百分位）。再選「每月存多少 → 未來資產」或「目標金額 → 每月要存多少」；「加入下單暫存匣」會把每月金額換成零股帶到看盤頁。',
    go: 'savings',
    savings: { tab: 'plan' },
    target: 'savings-root',
  },
  {
    chapter: 'savings',
    title: '存股計畫：股息試算',
    body: '「每月想領多少 → 要存多少本金」或「一次投入多少 → 每月可領多少」，並列出 10 檔高股息 ETF 比較：近 3 年平均殖利率、配息頻率、近 3 年總報酬與規模。配息高不代表賺得多，記得一起看總報酬；試算未扣二代健保與所得稅。',
    go: 'savings',
    savings: { tab: 'income' },
    target: 'savings-root',
  },
  {
    chapter: 'savings',
    title: '存股計畫：生命週期',
    body: '輸入年齡、退休年齡、預估壽命、初期投入與每月儲蓄，算出退休時資產（拆成退休前儲蓄＋投資獲利）與退休後每月可領，並用通膨換算成「今天的錢」。可一鍵用目前持股市值當初期投入。',
    go: 'savings',
    savings: { tab: 'life' },
    target: 'savings-root',
  },
  {
    chapter: 'savings',
    title: '存股計畫：投資組合',
    body: '同時存好幾檔 ETF 時用這頁：直接填每檔每月扣多少錢（跟銀行、券商設定定期定額一樣，比例自動算），或改填比例；也可以一鍵依持股的投入成本或目前市值帶入。「每月扣款買進明細」列出每檔的買進金額、碎股與整股股數；下面算出整個組合的三種參考報酬率、年化波動、最大回撤，與加權指數比較走勢，並回測過去 1／3／5／10 年的實際結果。可以存好幾組並排比較。',
    go: 'savings',
    savings: { tab: 'portfolio' },
    target: 'savings-root',
  },
  {
    chapter: 'ai',
    title: '設定：接 AI（選配）',
    body: '不接 AI 也能用。要接的話：雲端（Gemini／OpenAI／Claude）填 Key；本地模型這裡會自動掃描你電腦上的 Ollama／LM Studio，按「新增並使用」。AI 只解讀程式算好的資料，輸出會經過檢查，不通過就退回規則引擎。',
    go: 'settings',
    target: 'settings-local',
  },
  {
    chapter: 'ai',
    title: '設定：主題、動態效果、資訊密度與漲跌配色',
    body: '設定頁的「外觀」可以選主題（A 霧面玻璃／B 暖色／C 奶油淺色／D 白底紫色）、動態效果（自動／減少）、資訊密度（舒適／緊湊）與漲跌配色（紅漲綠跌／綠漲紅跌，頂欄也能直接切），按了馬上生效。覺得換頁淡入、報價跳動會分心就選「減少」；想同一畫面看到更多資料就選「緊湊」。動畫只用來說明變化，不影響任何數字。',
    go: 'settings',
    target: 'settings-appearance',
  },
  {
    chapter: 'ai',
    title: '各頁的「AI 解讀」',
    body: '技術分析、新聞研究的分頁最下面有「AI 解讀」，策略回測、組合風控、交易檢討則從右上角打開右側 AI 抽屜：把這頁算好的數字交給 AI，並依你的持股給建議。輸入框留空會寫完整報告；填了問題（或按「可以這樣問」帶入）就直接回答那個問題。回答裡的數字會自動和資料核對，對不上的會標示出來。沒接 AI 時這一區會提示到設定頁連線。分析時會顯示步驟條（整理資料、連線 AI、產生回答、核對數字），並可展開看這次實際送給 AI 的資料項目；核對數字找不到的會標出來。',
    go: 'mod1',
    target: 'ai-explain-mod1',
  },
];

function useTargetRect(selector, active) {
  const [rect, setRect] = useState(null);
  useEffect(() => {
    setRect(null);
    if (!active || !selector) return undefined;
    let tries = 0;
    let scrolls = 0;
    const tick = () => {
      const el = document.querySelector(`[data-tour="${selector}"]`);
      if (el) {
        // 切頁後頁面可能又被捲回頂端（或上方資料載入把它推下去）：目標不在畫面內就再捲一次，最多 4 次
        const pre = el.getBoundingClientRect();
        const outOfView = pre.bottom < 0 || pre.top > window.innerHeight;
        if (scrolls === 0 || (outOfView && scrolls < 4)) {
          el.scrollIntoView({ block: 'center', behavior: scrolls === 0 ? 'smooth' : 'auto' });
          scrolls += 1;
        }
        const r = el.getBoundingClientRect();
        // 目標在畫面外（例如手機版收起來的選單）就不畫框，也不顯示「還在載入」
        const visible = r.width > 0 && r.right > 0 && r.left < window.innerWidth;
        setRect(
          visible
            ? { top: r.top, left: r.left, width: r.width, height: r.height }
            : { offscreen: true },
        );
      } else if (tries > 25) {
        setRect(null);
      }
      tries += 1;
    };
    tick();
    const id = setInterval(tick, 250); // 頁面切換、資料載入、捲動時持續追蹤位置
    return () => clearInterval(id);
  }, [selector, active]);
  return rect;
}

// start：數字＝全部步驟的第幾步（流程圖的「導覽」按鈕用），字串＝章節代號（從那一章第一步開始）
const resolveStart = (start) => {
  if (typeof start === 'string' && CHAPTERS.some((c) => c.id === start)) return { chapter: start, i: 0 };
  const g = Math.max(0, Math.min(Number(start) || 0, TOUR_STEPS.length - 1));
  const chapter = TOUR_STEPS[g].chapter;
  return { chapter, i: TOUR_STEPS.slice(0, g).filter((s) => s.chapter === chapter).length };
};

function GuideTour({ open, start = 0, onClose, onGo }) {
  const [pos, setPos] = useState(() => resolveStart(start));
  const lastGo = useRef(null);
  useEffect(() => {
    if (open) {
      setPos(resolveStart(start));
      lastGo.current = null;
    }
  }, [open, start]);
  const steps = TOUR_STEPS.filter((s) => s.chapter === pos.chapter);
  const i = Math.min(pos.i, steps.length - 1);
  const setI = (k) => setPos((p) => ({ ...p, i: k }));
  const chIdx = CHAPTERS.findIndex((c) => c.id === pos.chapter);
  const nextCh = CHAPTERS[chIdx + 1];
  const step = steps[i];
  const stepKey = `${pos.chapter}:${i}`;
  // 每一步：切頁 → 通知看盤頁切換分頁
  useEffect(() => {
    if (!open) return;
    if (step.go && lastGo.current !== stepKey) {
      onGo(step.go);
      lastGo.current = stepKey;
    }
    if (step.savings) {
      const t = setTimeout(
        () => window.dispatchEvent(new CustomEvent('savings-action', { detail: step.savings })),
        150,
      );
      return () => clearTimeout(t);
    }
    if (step.watch) {
      bus._pendingWatch = step.watch;
      // 快速按「下一步」時要取消上一步還沒送出的切換，否則舊步驟會在 150ms 後把分頁切回去
      const t = setTimeout(
        () => window.dispatchEvent(new CustomEvent('watch-action', { detail: step.watch })),
        150,
      );
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open, stepKey]); // eslint-disable-line
  const found = useTargetRect(step?.target, open);
  const rect = found && !found.offscreen ? found : null;
  if (!open) return null;
  const last = i === steps.length - 1;
  const finish = () => {
    writeLS(LS_TOUR, true);
    onClose();
  };
  const pad = 6;
  const lowerHalf = rect && rect.top + rect.height / 2 > window.innerHeight / 2;
  return (
    <>
      {rect ? (
        <div
          className="fixed z-[60] rounded-xl border-2 border-sky-400 pointer-events-none transition-all duration-200"
          style={{
            top: rect.top - pad,
            left: rect.left - pad,
            width: rect.width + pad * 2,
            height: Math.min(rect.height + pad * 2, window.innerHeight),
            boxShadow: '0 0 0 9999px rgba(2,6,23,0.55)',
          }}
        />
      ) : (
        <div className="fixed inset-0 z-[60] bg-slate-950/55 pointer-events-none" />
      )}
      <div
        className={`fixed z-[61] left-1/2 -translate-x-1/2 w-[min(560px,calc(100vw-32px))] ${
          lowerHalf ? 'top-4' : 'bottom-4'
        }`}
      >
        <div className="bg-slate-900 border border-sky-500/60 rounded-2xl p-5 shadow-2xl space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="flex flex-wrap items-center gap-2">
              <select
                value={pos.chapter}
                onChange={(e) => setPos({ chapter: e.target.value, i: 0 })}
                aria-label="導覽章節"
                className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-xs text-slate-200"
              >
                {CHAPTERS.map((c, k) => (
                  <option key={c.id} value={c.id}>
                    {k + 1}. {c.title}
                  </option>
                ))}
              </select>
              {i + 1} / {steps.length}
              {step.target && !found && (
                <span className="ml-2 text-amber-300">（這一區還在載入或目前沒有資料）</span>
              )}
            </span>
            <button type="button" onClick={finish} className="hover:text-white cursor-pointer">
              結束導覽 ✕
            </button>
          </div>
          <h3 className="text-lg font-bold text-white">{step.title}</h3>
          <p className="text-sm text-slate-300 leading-relaxed">{step.body}</p>
          <div className="flex gap-1">
            {steps.map((s, k) => (
              <button
                type="button"
                key={s.title}
                title={s.title}
                aria-label={`跳到第 ${k + 1} 步：${s.title}`}
                onClick={() => setI(k)}
                className={`h-1.5 flex-1 rounded cursor-pointer ${k <= i ? 'bg-sky-400' : 'bg-slate-700'}`}
              />
            ))}
          </div>
          <div className="flex justify-between">
            <button
              type="button"
              disabled={i === 0}
              onClick={() => setI(i - 1)}
              className="px-4 py-2 rounded-lg bg-slate-800 text-slate-200 text-sm disabled:opacity-30 cursor-pointer"
            >
              ← 上一步
            </button>
            {last ? (
              <span className="flex gap-2">
                {nextCh && (
                  <button
                    type="button"
                    onClick={() => setPos({ chapter: nextCh.id, i: 0 })}
                    className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-sm cursor-pointer"
                  >
                    下一章：{nextCh.title} →
                  </button>
                )}
                <button
                  type="button"
                  onClick={finish}
                  className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 font-bold text-sm cursor-pointer"
                >
                  {nextCh ? '先到這裡' : '開始使用 →'}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setI(i + 1)}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-sm cursor-pointer"
              >
                下一步 →
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// ---------- 說明頁：功能怎麼串在一起 ----------
const stepIndex = (target) => TOUR_STEPS.findIndex((s) => s.target === target);
const FLOWS = [
  {
    title: '① 找標的 → 分析 → 回測',
    nodes: [
      ['watch', '看盤：自選股篩選與排序', 'watch-filters'],
      ['mod1', '技術分析（送入技術分析）', 'mod1-query'],
      ['mod3', '策略回測（回測這檔）', 'mod1-backtest'],
    ],
    text: '在看盤頁選好標的（或從我的持股點選） → 切到「技術分析」看支撐壓力與買賣條件 → 點「回測這檔」（或直接切到策略回測）自動帶入標的、停損幅度與持股部位金額，用歷史資料驗證策略並查看當下訊號與後續推演。',
  },
  {
    title: '② 熱力圖找異動 → 查新聞',
    nodes: [
      ['watch', '看盤：股市熱力圖', 'heatmap'],
      ['mod2', '新聞判斷：自動抓這檔新聞', 'mod2-news'],
    ],
    text: '在熱力圖看到某檔大漲大跌 → 點方塊選它 → 按「查今天的新聞」，會直接切到新聞判斷、帶入代號並自動抓最新新聞與公告，馬上知道為什麼動。也可以按「送技術分析」看位階。',
  },
  {
    title: '③ 持股 技術分析 組合風控',
    nodes: [
      ['watch', '看盤：我的持股', 'watch-list'],
      ['mod1', '技術分析：持股卡', 'mod1-holding'],
      ['mod4', '組合風控：自動帶入', 'mod4-source'],
    ],
    text: '持股只要輸入一次：技術分析會顯示你這檔的成本、停損／目標時的賺賠；組合風控自動用這份持股算集中度、Beta 與歷史最大回撤。持股列的「分析」「加碼」「賣出」可在各頁之間來回。',
  },
  {
    title: '④ 成交模擬交易 → 規則確認下單 → 下單紀錄 → 交易檢討',
    nodes: [
      ['watch', '成交模擬交易（買進／賣出）', 'watch-order'],
      ['watch', '規則確認下單（勾選個人規則）', 'watch-order'],
      ['orders', '下單紀錄：每筆成交', 'orders-root'],
      ['mod5', '交易檢討：我的交易紀錄', 'mod5-source'],
    ],
    text: '設定模擬交易委託 → 勾選個人交易規則確認紀律後下單成交（買進加入持股、賣出平倉寫入交易紀錄，碎股與非整張也能平倉；每筆成交都記在「下單紀錄」） → 前往「交易檢討」分析已平倉的交易、找出壞習慣並產生 3 條個人化規則，規則再同步回下單面板供下次下單確認。',
  },
  {
    title: '⑤ 開盤前：大盤籌碼 → 多圖走勢 → 看盤',
    nodes: [
      ['board', '大盤籌碼：國際指數、台指期、法人', 'board-root'],
      ['chains', '產業鏈地圖：哪些產業在漲、環節與個股', 'chains-root'],
      ['multichart', '多圖走勢：多檔分時一次看', 'multichart-root'],
      ['watch', '看盤：挑一檔細看與下單', 'watch-quote'],
    ],
    text: '開盤前先看國際股市、台指期夜盤與法人動向判斷今天偏多或偏空（台灣 50 點股票名稱可直接切到看盤頁） → 在產業鏈地圖看哪個產業、哪個環節最強 → 在多圖走勢同時盯持股與觀察名單的分時 → 發現異動再回看盤頁看五檔、新聞與下單。',
  },
  {
    title: '⑥ 看盤 ⇄ 存股計畫 → 模擬下單',
    nodes: [
      ['watch', '看盤：選中標的按「存股試算」', 'watch-quote'],
      ['savings', '存股計畫：每月存多少／要存多少', 'savings-root'],
      ['watch', '看盤：下單暫存匣（零股）', 'watch-order'],
    ],
    text: '在看盤頁選好一檔按「存股試算」，直接帶到存股計畫算三種參考報酬率與每月要存的金額（股息試算的比較表點 ETF 名稱也能換成那一檔） → 按「加入下單暫存匣」把這個月的金額換成零股 → 回看盤頁確認規則後成交，持股就會累積；存股頁的「到看盤頁看這檔」可以隨時回去看行情。',
  },
  {
    title: '⑦ 我的持股 → 存股計畫：生命週期',
    nodes: [
      ['watch', '看盤：我的持股', 'watch-list'],
      ['savings', '生命週期：持股市值當初期投入', 'savings-root'],
    ],
    text: '在生命週期分頁按「用目前持股市值當初期投入」，會用即時報價 × 股數（外幣換成台幣）算出你現在的資產，接著算存到退休、退休後每月可領多少，並換算成今天的錢；累積期報酬率也可以一鍵改用定期定額分頁選的那檔的穩定報酬率。',
  },
  {
    title: '⑧ 自選股／持股 → 多圖走勢 → 看盤・技術分析',
    nodes: [
      ['watch', '看盤：自選股與持股', 'watch-filters'],
      ['multichart', '多圖走勢：一鍵帶入、自訂格數', 'multichart-root'],
      ['mod1', '技術分析（每格「分析」）', 'mod1-query'],
    ],
    text: '多圖走勢的「帶入自選股／帶入持股」直接用看盤頁的清單填滿版面；盯盤時哪一格有異動，按該格的「看盤」切到看盤頁看五檔、新聞與下單，或按「分析」送技術分析看支撐壓力。',
  },
  {
    title: '⑨ AI（選配）貫穿各頁',
    nodes: [
      ['settings', '設定：雲端或本地模型', 'settings-local'],
      ['mod1', '各頁的「AI 解讀」', 'ai-explain-mod1'],
    ],
    text: '在設定接好一次 AI，技術分析的決策、新聞情緒、交易規則與每頁的 AI 解讀都會使用；不接也能完整使用，畫面會標明是「規則引擎」還是「AI」。',
  },
  {
    title: '⑩ 練習流程：策略回測 → 今日訊號 → 模擬下單 → 下單紀錄 → 交易檢討 → 個人規則',
    nodes: [
      ['mod3', '① 策略回測：策略過去有沒有優勢', 'mod3-params'],
      ['mod3', '② 今日訊號：今天哪些股票有買賣點', 'mod3-modes'],
      ['watch', '③ 模擬下單：勾規則後成交', 'watch-order'],
      ['orders', '④ 下單紀錄：每筆成交明細', 'orders-root'],
      ['mod5', '⑤ 交易檢討：找壞習慣', 'mod5-source'],
      ['watch', '⑥ 個人規則：回到下單前勾選', 'watch-order'],
    ],
    text: '先在策略回測確認一套規則過去真的有優勢（回測的交易明細是策略自己算的，不是你的交易） → 用「今日訊號」以同一套規則掃自選股或持股，挑出今天有訊號的股票 → 到個股頁模擬下單（已經有持股也可以直接從我的持股按「加碼」「賣出」開始），勾選個人規則後成交 → 在「下單紀錄」核對每筆成交 → 賣出平倉後到「交易檢討」看勝率與偏誤、產生 3 條規則 → 規則回到下單卡，下一次下單前要勾選。策略回測、下單紀錄、交易檢討三頁上方都有這條步驟條，點哪一步就跳過去。',
  },
];

function FlowGuide({ onGo }) {
  return (
    <div
      data-tour="guide-flow"
      className="ta-card rounded-2xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-white">功能怎麼串在一起（連動說明）</h3>
        <span className="text-[11px] text-slate-500">
          點方塊：去那一頁；點「導覽」：從那一步開始帶你看
        </span>
      </div>
      {FLOWS.map((f) => (
        <div
          key={f.title}
          className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2"
        >
          <div className="text-sm font-semibold text-sky-300">{f.title}</div>
          <div className="flex flex-wrap items-center gap-2">
            {f.nodes.map(([tab, label, target], k) => (
              <span key={label} className="flex items-center gap-2">
                {k > 0 && <span className="text-slate-500">→</span>}
                <span className="inline-flex rounded-lg border border-slate-700 overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => onGo(tab)}
                    className="px-3 py-1.5 bg-slate-900 text-slate-100 hover:bg-slate-800 cursor-pointer"
                  >
                    {label}
                  </button>
                  {stepIndex(target) >= 0 && (
                    <button
                      type="button"
                      onClick={() => bus.startTour?.(stepIndex(target))}
                      className="px-2 py-1.5 bg-sky-600/30 text-sky-200 hover:bg-sky-600/50 cursor-pointer"
                      title="從這一步開始導覽"
                    >
                      導覽
                    </button>
                  )}
                </span>
              </span>
            ))}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">{f.text}</p>
        </div>
      ))}
    </div>
  );
}

// ---------- 說明頁：導覽章節清單 ----------
function TourChapters() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
      {CHAPTERS.map((c, k) => (
        <button
          type="button"
          key={c.id}
          onClick={() => bus.startTour?.(c.id)}
          className="text-left rounded-xl border border-slate-800 bg-slate-950/60 hover:border-sky-500/60 hover:bg-slate-900 px-3 py-2 cursor-pointer"
        >
          <div className="text-sm font-semibold text-white">
            {k + 1}. {c.title}
            <span className="ml-2 text-[11px] font-normal text-slate-500">
              {TOUR_STEPS.filter((s) => s.chapter === c.id).length} 步
            </span>
          </div>
          <div className="text-[11px] text-slate-400">{c.desc}</div>
        </button>
      ))}
    </div>
  );
}

export { GuideTour, FlowGuide, TourChapters, TOUR_STEPS };
