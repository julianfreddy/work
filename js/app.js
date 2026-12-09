// =============================================================
// StudyBrain - 脳科学ベースの勉強アプリ
//   - 暗記カード：間隔反復（忘却曲線）＋ 想起練習（テスト効果）
//   - ミックス復習：インターリービング
//   - 集中タイマー：集中と休憩を区切る（ポモドーロ式）
// データはブラウザの localStorage に保存する。
// =============================================================

const STORAGE_KEY = "studybrain-v1";
const DAY = 24 * 60 * 60 * 1000;

// ---------- データの読み書き ----------

function defaultData() {
  return {
    decks: [{ id: makeId(), name: "はじめての科目" }],
    cards: [],
    // 日付ごとの記録 { "2026-12-09": { reviews: 3, focusMin: 25 } }
    log: {},
    settings: { focus: 25, break: 5, long: 15, every: 4 },
  };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return Object.assign(defaultData(), JSON.parse(raw));
  } catch (e) {
    console.error("データの読み込みに失敗", e);
  }
  return defaultData();
}

function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 日付を "2026-12-09" の形にする（端末の時刻で）
function dateKey(time = Date.now()) {
  const d = new Date(time);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function todayLog() {
  const key = dateKey();
  if (!data.log[key]) data.log[key] = { reviews: 0, focusMin: 0 };
  return data.log[key];
}

let data = loadData();

// ---------- 小さなお助け関数 ----------

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  children.forEach((c) => node.append(c));
  return node;
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function deckName(id) {
  const d = data.decks.find((x) => x.id === id);
  return d ? d.name : "（科目なし）";
}

// ---------- タブ切り替え ----------

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => showView(tab.dataset.view));
});

function showView(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  if (name === "home") renderHome();
  if (name === "review") resetReviewScreen();
  if (name === "cards") renderCards();
}

// =============================================================
// 間隔反復のスケジュール（SM-2 というアルゴリズムを簡単にしたもの）
//   rate: 0=もう一度 1=むずかしい 2=できた 3=かんたん
//   思い出せた → 次の復習までの間隔をのばす
//   忘れてた   → 間隔をリセットしてすぐ出し直す
// =============================================================

function nextSchedule(card, rate) {
  let ease = card.ease;
  let interval = card.interval; // 日数
  let reps = card.reps;

  if (rate === 0) {
    ease = Math.max(1.3, ease - 0.2);
    return { ease, interval: 0, reps: 0, lapses: card.lapses + 1, againSoon: true };
  }
  if (rate === 1) {
    ease = Math.max(1.3, ease - 0.15);
    interval = reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2));
  } else if (rate === 2) {
    interval = reps === 0 ? 1 : reps === 1 ? 3 : Math.round(interval * ease);
  } else {
    ease = ease + 0.15;
    interval = reps === 0 ? 4 : Math.round(Math.max(interval, 1) * ease * 1.3);
  }
  return { ease, interval: Math.max(1, interval), reps: reps + 1, lapses: card.lapses, againSoon: false };
}

function intervalLabel(s) {
  if (s.againSoon) return "すぐ";
  const d = s.interval;
  if (d < 30) return d + "日後";
  if (d < 365) return Math.round(d / 30) + "か月後";
  return (d / 365).toFixed(1) + "年後";
}

function isDue(card) {
  return card.due <= Date.now();
}

function dueCards(deckId) {
  return data.cards.filter((c) => isDue(c) && (deckId === "all" || c.deckId === deckId));
}

// =============================================================
// ホーム
// =============================================================

const TIPS = [
  "答えを見る前に、5秒だけでいいから自分で思い出してみよう。思い出す努力が記憶を強くするよ。",
  "一気に詰め込むより、日を分けて少しずつ復習したほうが長く覚えていられるよ。",
  "寝ている間に記憶は整理される。寝る前の軽い復習と、しっかり睡眠がおすすめ。",
  "科目を混ぜて解くと最初はむずかしく感じるけど、それが応用力につながるよ。",
  "休憩中はスマホを置いて、目を閉じてぼーっとしよう。そのほうが記憶が定着しやすい。",
  "「むずかしい」と感じるくらいの負荷がちょうどいい。楽すぎる復習は効果が薄いんだ。",
  "覚えたことを誰かに説明するつもりで言葉にしてみると、理解が深まるよ。",
];

function renderHome() {
  const log = data.log[dateKey()] || { reviews: 0, focusMin: 0 };
  $("stat-due").textContent = dueCards("all").length;
  $("stat-reviewed").textContent = log.reviews;
  $("stat-focus").textContent = log.focusMin;
  $("stat-streak").textContent = calcStreak();
  const dayIndex = Math.floor(startOfToday() / DAY);
  $("tip-text").textContent = TIPS[dayIndex % TIPS.length];
}

// 何日連続で勉強したか（復習 or 集中タイマーをした日を数える）
function calcStreak() {
  const studied = (key) => {
    const l = data.log[key];
    return l && (l.reviews > 0 || l.focusMin > 0);
  };
  let streak = 0;
  let t = Date.now();
  // 今日まだやってなくても、昨日まで続いていればそれを表示する
  if (!studied(dateKey(t))) t -= DAY;
  while (studied(dateKey(t))) {
    streak++;
    t -= DAY;
  }
  return streak;
}

$("home-start-review").addEventListener("click", () => showView("review"));

// ---------- バックアップ ----------

$("export-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `studybrain-${dateKey()}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
});

$("import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (!Array.isArray(imported.cards) || !Array.isArray(imported.decks)) throw new Error("形式がちがう");
    if (!confirm("いまのデータを、読み込んだデータで置きかえるよ。いい？")) return;
    data = Object.assign(defaultData(), imported);
    saveData();
    renderHome();
    applyTimerSettings();
    alert("読み込んだよ！");
  } catch (err) {
    alert("読み込めなかった…ファイルを確認してね。");
  } finally {
    e.target.value = "";
  }
});

// =============================================================
// 復習（想起練習 ＋ 間隔反復 ＋ ミックス）
// =============================================================

let queue = [];
let current = null;
let sessionDone = 0;

function fillDeckSelect(select, withAll, allLabel) {
  select.innerHTML = "";
  if (withAll) select.append(el("option", { value: "all", textContent: allLabel }));
  data.decks.forEach((d) => select.append(el("option", { value: d.id, textContent: d.name })));
}

function resetReviewScreen() {
  const sel = $("review-deck");
  const prev = sel.value;
  sel.innerHTML = "";
  sel.append(el("option", { value: "all", textContent: `ぜんぶミックス（${dueCards("all").length}枚）` }));
  data.decks.forEach((d) => {
    sel.append(el("option", { value: d.id, textContent: `${d.name}（${dueCards(d.id).length}枚）` }));
  });
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  $("review-setup").classList.remove("hidden");
  $("review-session").classList.add("hidden");
  $("review-done").classList.add("hidden");
}

$("review-start").addEventListener("click", () => {
  const deckId = $("review-deck").value;
  queue = shuffle(dueCards(deckId));
  sessionDone = 0;
  if (queue.length === 0) {
    finishReview(true);
    return;
  }
  $("review-setup").classList.add("hidden");
  $("review-session").classList.remove("hidden");
  nextCard();
});

function nextCard() {
  current = queue.shift();
  if (!current) {
    finishReview(false);
    return;
  }
  $("review-progress").textContent = `のこり ${queue.length + 1} 枚`;
  $("review-deck-tag").textContent = deckName(current.deckId);
  $("review-front").textContent = current.front;
  $("review-back").textContent = current.back;
  $("review-back").classList.add("hidden");
  $("rate-buttons").classList.add("hidden");
  $("show-answer").classList.remove("hidden");
  $("review-hint").classList.remove("hidden");

  // 各ボタンに「次はいつ出るか」を表示
  document.querySelectorAll("#rate-buttons .btn").forEach((b) => {
    b.querySelector("small").textContent = intervalLabel(nextSchedule(current, Number(b.dataset.rate)));
  });
}

$("show-answer").addEventListener("click", () => {
  $("review-back").classList.remove("hidden");
  $("rate-buttons").classList.remove("hidden");
  $("show-answer").classList.add("hidden");
  $("review-hint").classList.add("hidden");
});

document.querySelectorAll("#rate-buttons .btn").forEach((b) => {
  b.addEventListener("click", () => rateCard(Number(b.dataset.rate)));
});

function rateCard(rate) {
  const s = nextSchedule(current, rate);
  current.ease = s.ease;
  current.interval = s.interval;
  current.reps = s.reps;
  current.lapses = s.lapses;
  if (s.againSoon) {
    // 忘れていたカードは、このセッションの少しあとにもう一度出す
    current.due = Date.now();
    queue.splice(Math.min(3, queue.length), 0, current);
  } else {
    current.due = startOfToday() + s.interval * DAY;
  }
  todayLog().reviews++;
  sessionDone++;
  saveData();
  nextCard();
}

function finishReview(nothingDue) {
  $("review-setup").classList.add("hidden");
  $("review-session").classList.add("hidden");
  $("review-done").classList.remove("hidden");
  $("review-done-text").textContent = nothingDue
    ? "いま復習するカードはないよ。新しいカードを追加するか、また明日来てね。"
    : `${sessionDone} 回こたえたよ。忘れかけたころにまた出すね。`;
}

$("review-back-home").addEventListener("click", () => showView("home"));

// キーボード操作：スペースで答え表示、1〜4で評価
document.addEventListener("keydown", (e) => {
  if (!$("view-review").classList.contains("active") || $("review-session").classList.contains("hidden")) return;
  if (e.target.matches("input, textarea, select")) return;
  if (e.code === "Space" && !$("show-answer").classList.contains("hidden")) {
    e.preventDefault();
    $("show-answer").click();
  } else if (["1", "2", "3", "4"].includes(e.key) && !$("rate-buttons").classList.contains("hidden")) {
    rateCard(Number(e.key) - 1);
  }
});

// =============================================================
// カード管理
// =============================================================

let editingId = null;

function renderCards() {
  // 科目チップ
  const list = $("deck-list");
  list.innerHTML = "";
  data.decks.forEach((d) => {
    const count = data.cards.filter((c) => c.deckId === d.id).length;
    const del = el("button", { textContent: "×", title: "科目を削除" });
    del.addEventListener("click", () => deleteDeck(d.id));
    list.append(el("span", { className: "chip" }, [`${d.name}（${count}）`, del]));
  });

  const keepCardDeck = $("card-deck").value;
  const keepFilter = $("list-deck-filter").value;
  fillDeckSelect($("card-deck"), false);
  fillDeckSelect($("list-deck-filter"), true, "すべての科目");
  if (keepCardDeck && data.decks.some((d) => d.id === keepCardDeck)) $("card-deck").value = keepCardDeck;
  if (keepFilter && (keepFilter === "all" || data.decks.some((d) => d.id === keepFilter))) {
    $("list-deck-filter").value = keepFilter;
  }
  renderCardList();
}

function renderCardList() {
  const filter = $("list-deck-filter").value || "all";
  const cards = data.cards.filter((c) => filter === "all" || c.deckId === filter);
  $("card-count").textContent = `（${cards.length}枚）`;
  const ul = $("card-list");
  ul.innerHTML = "";
  if (cards.length === 0) {
    ul.append(el("li", { className: "muted", textContent: "まだカードがないよ。上のフォームから追加してね。" }));
    return;
  }
  cards
    .slice()
    .reverse()
    .forEach((c) => {
      const when = isDue(c) ? "今日復習" : `次回 ${dateKey(c.due).slice(5).replace("-", "/")}`;
      const edit = el("button", { className: "btn small", textContent: "編集" });
      edit.addEventListener("click", () => startEdit(c.id));
      const del = el("button", { className: "btn small", textContent: "削除" });
      del.addEventListener("click", () => deleteCard(c.id));
      ul.append(
        el("li", {}, [
          el("div", { className: "qa" }, [
            el("div", { className: "q", textContent: c.front }),
            el("div", { className: "a", textContent: c.back }),
            el("div", { className: "meta", textContent: `${deckName(c.deckId)}・${when}` }),
          ]),
          edit,
          del,
        ])
      );
    });
}

$("list-deck-filter").addEventListener("change", renderCardList);

$("add-deck").addEventListener("click", addDeck);
$("new-deck-name").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) addDeck();
});

function addDeck() {
  const name = $("new-deck-name").value.trim();
  if (!name) return;
  const deck = { id: makeId(), name };
  data.decks.push(deck);
  saveData();
  $("new-deck-name").value = "";
  renderCards();
  $("card-deck").value = deck.id;
}

function deleteDeck(id) {
  const count = data.cards.filter((c) => c.deckId === id).length;
  if (data.decks.length === 1) {
    alert("科目は最低1つ必要だよ。");
    return;
  }
  if (!confirm(`「${deckName(id)}」と、その中のカード${count}枚を削除するよ。いい？`)) return;
  data.decks = data.decks.filter((d) => d.id !== id);
  data.cards = data.cards.filter((c) => c.deckId !== id);
  saveData();
  renderCards();
}

$("save-card").addEventListener("click", () => {
  const front = $("card-front").value.trim();
  const back = $("card-back").value.trim();
  if (!front || !back) {
    alert("問題と答えの両方を入れてね。");
    return;
  }
  if (editingId) {
    const c = data.cards.find((x) => x.id === editingId);
    Object.assign(c, { front, back, deckId: $("card-deck").value });
    stopEdit();
  } else {
    data.cards.push({
      id: makeId(),
      deckId: $("card-deck").value,
      front,
      back,
      ease: 2.5,
      interval: 0,
      reps: 0,
      lapses: 0,
      due: Date.now(), // 新しいカードはすぐ復習できる
      created: Date.now(),
    });
    $("card-front").value = "";
    $("card-back").value = "";
    $("card-front").focus();
  }
  saveData();
  renderCards();
});

function startEdit(id) {
  const c = data.cards.find((x) => x.id === id);
  editingId = id;
  $("card-deck").value = c.deckId;
  $("card-front").value = c.front;
  $("card-back").value = c.back;
  $("card-form-title").textContent = "カードを編集";
  $("save-card").textContent = "保存する";
  $("cancel-edit").classList.remove("hidden");
  $("card-front").scrollIntoView({ behavior: "smooth", block: "center" });
}

function stopEdit() {
  editingId = null;
  $("card-front").value = "";
  $("card-back").value = "";
  $("card-form-title").textContent = "カードを追加";
  $("save-card").textContent = "追加する";
  $("cancel-edit").classList.add("hidden");
}

$("cancel-edit").addEventListener("click", stopEdit);

function deleteCard(id) {
  if (!confirm("このカードを削除する？")) return;
  data.cards = data.cards.filter((c) => c.id !== id);
  if (editingId === id) stopEdit();
  saveData();
  renderCards();
}

// =============================================================
// 集中タイマー
//   終了時刻を覚えておく方式なので、タブを裏にしてもズレにくい。
// =============================================================

const timer = {
  mode: "focus", // "focus" | "break" | "long"
  endAt: null, // 動いているときの終了時刻
  remaining: 0, // 止まっているときの残りミリ秒
  doneInCycle: 0, // 今のサイクルで終えた集中の回数
  tick: null,
};

function modeMinutes(mode) {
  const s = data.settings;
  return mode === "focus" ? s.focus : mode === "break" ? s.break : s.long;
}

function applyTimerSettings() {
  $("set-focus").value = data.settings.focus;
  $("set-break").value = data.settings.break;
  $("set-long").value = data.settings.long;
  $("set-every").value = data.settings.every;
  if (!timer.endAt) {
    timer.remaining = modeMinutes(timer.mode) * 60 * 1000;
    renderTimer();
  }
}

["focus", "break", "long", "every"].forEach((key) => {
  $("set-" + key).addEventListener("change", (e) => {
    const v = parseInt(e.target.value, 10);
    if (v > 0) data.settings[key] = v;
    saveData();
    applyTimerSettings();
  });
});

function timeLeft() {
  return timer.endAt ? Math.max(0, timer.endAt - Date.now()) : timer.remaining;
}

function renderTimer() {
  const ms = timeLeft();
  const total = Math.ceil(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  $("timer-time").textContent = `${mm}:${ss}`;
  const label = timer.mode === "focus" ? "集中" : timer.mode === "break" ? "休憩" : "長い休憩";
  $("timer-mode").textContent = label;
  $("timer-box").classList.toggle("break", timer.mode !== "focus");
  $("break-tip").classList.toggle("hidden", timer.mode === "focus");
  $("timer-start").textContent = timer.endAt ? "一時停止" : "スタート";
  $("timer-count").textContent = `今日の集中：${(data.log[dateKey()] || {}).focusMin || 0}分`;
  document.title = timer.endAt ? `${mm}:${ss} ${label} - StudyBrain` : "StudyBrain - 脳科学ベースの勉強アプリ";
}

$("timer-start").addEventListener("click", () => {
  if (timer.endAt) {
    // 一時停止
    timer.remaining = timeLeft();
    timer.endAt = null;
    clearInterval(timer.tick);
  } else {
    // スタート
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
    unlockSound();
    timer.endAt = Date.now() + timer.remaining;
    timer.tick = setInterval(onTick, 250);
  }
  renderTimer();
});

$("timer-reset").addEventListener("click", () => {
  clearInterval(timer.tick);
  timer.endAt = null;
  timer.remaining = modeMinutes(timer.mode) * 60 * 1000;
  renderTimer();
});

$("timer-skip").addEventListener("click", () => switchMode(false));

function onTick() {
  if (timeLeft() <= 0) {
    switchMode(true);
  } else {
    renderTimer();
  }
}

// finished: 最後まで終えたか（スキップなら false）
function switchMode(finished) {
  clearInterval(timer.tick);
  timer.endAt = null;
  if (timer.mode === "focus") {
    if (finished) {
      todayLog().focusMin += data.settings.focus;
      saveData();
    }
    timer.doneInCycle++;
    if (timer.doneInCycle >= data.settings.every) {
      timer.doneInCycle = 0;
      timer.mode = "long";
    } else {
      timer.mode = "break";
    }
    if (finished) notify("集中おつかれ！", "休憩しよう。スマホは見ずに目を閉じてね。");
  } else {
    timer.mode = "focus";
    if (finished) notify("休憩おわり", "さあ、次の集中タイムだよ。");
  }
  timer.remaining = modeMinutes(timer.mode) * 60 * 1000;
  renderTimer();
}

// ---------- お知らせ（音と通知） ----------

let audioCtx = null;

function unlockSound() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
}

function beep() {
  if (!audioCtx) return;
  [0, 0.35, 0.7].forEach((delay) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.2, audioCtx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + delay + 0.3);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(audioCtx.currentTime + delay);
    osc.stop(audioCtx.currentTime + delay + 0.3);
  });
}

function notify(title, body) {
  beep();
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body });
  }
}

// =============================================================
// 起動
// =============================================================

applyTimerSettings();
renderHome();
