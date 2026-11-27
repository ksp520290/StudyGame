/**
 * tutorialSystem.js
 * -----------------------------------------
 * 【追加要望対応】ポップアップ＋スポットライト式の操作体験型チュートリアル。
 *
 * 各ステップは次の流れで進む：
 *   1. 説明するボタン／部分「以外」を暗転する（上下左右4枚の暗幕で囲み、説明する部分だけ穴をあける）。
 *      暗幕はタップを受け止めるため、説明している部分以外は操作できない。
 *   2. ポップアップ（説明カード）に何をすればよいかを表示する。
 *   3. 次のどちらかで次のステップへ進む：
 *        a. 穴の部分（説明している実際のボタン）をタップする
 *           → 本物のボタンが押され、その結果（画面遷移・ポップアップ表示・解答）を検知して進む
 *        b. ポップアップの「次へ」ボタンを押す
 *           → 実際のボタンを代わりに押して進める（ただし「実際に1問答える」ステップだけは
 *             解答を代行できないため、そのまま次の説明へ進む）
 *   いつでも「スキップ」で終了できる。
 *
 * 起動元は2箇所：
 *   - 待ち受け（タイトル）画面の「チュートリアル」ボタン（未ログイン時）
 *   - 設定画面いちばん下の「チュートリアル」ボタン（ログイン後、いつでも再受講用）
 * 未ログイン状態から起動された場合は、実際の画面を使った説明にするため、
 * 「この端末の保存データで続ける」と同じ処理で先にログインしてから開始する。
 *
 * 【仕様に明記が無く判断した点（要レビュー。HANDOFF.md 20章参照）】
 *   - 地図（fogStageSelect / areaMap）はSVGでパン・ズームできるため、穴の位置は
 *     getBoundingClientRect() で求めており、パン・ズーム中は追従が遅れることがある
 *     （進行の判定は画面遷移の検知で行うため、操作自体は成立する）。
 *   - 対象が見つからない間（画面遷移の直後など）は、画面全体を暗転して説明だけを表示する。
 *   - ジャンルが1つも登録されていない場合は、地図をタップする体験ができないため、
 *     その旨の案内に切り替えて最終ステップへ進む。
 */

const TutorialSystem = (() => {
  let active = false;
  let stepIndex = 0;
  let ringEl = null;
  let bubbleEl = null;
  let dimEls = [];
  let lastScrolledStep = -1;
  let mutationObserver = null;
  let pollTimer = null;
  let resizeHandler = null;

  /**
   * ステップ定義。selector/textは値でも関数でも良い（stateに応じて出し分ける場合は関数を使う）。
   * isSatisfied()がtrueを返すと自動的に次のステップへ進む。manual:trueのステップは
   * 「次へ」ボタンで手動で進む（isSatisfiedを持たない＝ユーザー操作で自動検知できない
   * 説明だけのステップ）。
   */
  function stepDefs() {
    const state = (typeof GameState !== "undefined") ? GameState.getState() : null;
    const hasGenres = !!(state && state.genres && state.genres.length > 0);

    return [
      {
        selector: '.nav-btn[data-screen="explore"]',
        text: "ここが「探索」ボタンです。新しい学習や復習は、ここから始まります。実際に押してみましょう。",
        isSatisfied: () => Router.getCurrentScreen() === "explore",
      },
      {
        selector: ".explore-list .explore-btn",
        text: "「未知の霧」を押すと、新しい問題に挑戦して土地の霧を晴らせます。押してみましょう。",
        isSatisfied: () => Router.getCurrentScreen() === "fogStageSelect",
      },
      hasGenres ? {
        selector: ".map-area-group",
        text: "地図に浮かぶ土地（ジャンル）をタップして選んでみましょう。",
        isSatisfied: () => Router.getCurrentScreen() === "questionSetSelect",
      } : {
        text: "ジャンルがまだ登録されていないようです。設定画面の「ジャンル追加」から追加すると、" +
          "ここに土地が現れます。続きは、実際にジャンルを追加してから試してみてください。",
        manual: true,
      },
      {
        selector: ".area-list-card",
        text: "「道」を1つタップして選んでみましょう。",
        isSatisfied: () => Router.getCurrentScreen() === "areaMap",
      },
      {
        selector: ".map-stage-group",
        text: "地図上のステージの図形をタップしてみましょう。挑戦できるレベルが表示されます。",
        isSatisfied: () => !!document.getElementById("map-stage-popup"),
      },
      {
        selector: "#map-stage-popup .stage-level-buttons button:first-child",
        text: "「○ Lv1」を押すと、実際に問題が始まります。押してみましょう。",
        isSatisfied: () => Router.getCurrentScreen() === "quiz",
      },
      {
        selector: ".quiz-item",
        text: "実際に1問答えてみましょう。正解でも不正解でも大丈夫、間違えてもやり直せます。（「次へ」を押すと、答えずに次の説明へ進みます）",
        skipOnNext: true, // 解答は代行できないため、「次へ」では答えずに進む
        isSatisfied: () => {
          const s = (typeof QuizSystem !== "undefined") ? QuizSystem.getSession() : null;
          return !!(s && s.userAnswers && s.userAnswers.length > 0);
        },
      },
      {
        text: "問題に答えるとその場で正誤が分かり、ステージをクリアするとコンパスや設計図の欠片が" +
          "もらえます。ここから先は自由に進めてOKです。困ったときは、設定画面いちばん下の" +
          "「チュートリアル」ボタンから、いつでもこのチュートリアルをやり直せます。",
        manual: true,
      },
    ];
  }

  function resolveVal(v) {
    return typeof v === "function" ? v() : v;
  }

  function cleanupDom() {
    if (ringEl) { ringEl.remove(); ringEl = null; }
    if (bubbleEl) { bubbleEl.remove(); bubbleEl = null; }
    dimEls.forEach((d) => d.remove());
    dimEls = [];
  }

  function stopWatchers() {
    if (mutationObserver) { mutationObserver.disconnect(); mutationObserver = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (resizeHandler) {
      window.removeEventListener("resize", resizeHandler);
      window.removeEventListener("orientationchange", resizeHandler);
      window.removeEventListener("scroll", resizeHandler, true);
      resizeHandler = null;
    }
  }

  function finish() {
    active = false;
    stopWatchers();
    cleanupDom();
  }

  function currentTarget() {
    const step = stepDefs()[stepIndex];
    const selector = step ? resolveVal(step.selector) : null;
    return selector ? document.querySelector(selector) : null;
  }

  /** 暗幕を作る（上・下・左・右の4枚。穴の部分だけ本物の画面が見えてタップできる） */
  function ensureDims() {
    if (dimEls.length === 4) return;
    dimEls.forEach((d) => d.remove());
    dimEls = [0, 1, 2, 3].map(() => {
      const d = Utils.el("div", { class: "tutorial-dim" });
      document.body.appendChild(d);
      return d;
    });
  }

  function setDim(el, left, top, width, height) {
    el.style.left = `${left}px`; el.style.top = `${top}px`;
    el.style.width = `${Math.max(0, width)}px`; el.style.height = `${Math.max(0, height)}px`;
  }

  /**
   * 説明する部分（穴）の位置に合わせて、暗幕・枠・ポップアップを配置する。
   * 対象が無い（または非表示）の場合は、画面全体を暗転して説明だけを表示する。
   */
  function positionHighlight() {
    if (!active || !ringEl || !bubbleEl) return;
    ensureDims();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const target = currentTarget();
    const rect = target ? target.getBoundingClientRect() : null;
    const hasHole = !!(rect && (rect.width > 0 || rect.height > 0));

    if (!hasHole) {
      setDim(dimEls[0], 0, 0, vw, vh);
      for (let i = 1; i < 4; i++) setDim(dimEls[i], 0, 0, 0, 0);
      ringEl.style.opacity = "0";
      bubbleEl.classList.remove("is-top");
      bubbleEl.classList.add("is-bottom");
      return;
    }

    const pad = 6;
    const left = Math.max(0, rect.left - pad);
    const top = Math.max(0, rect.top - pad);
    const right = Math.min(vw, rect.right + pad);
    const bottom = Math.min(vh, rect.bottom + pad);
    setDim(dimEls[0], 0, 0, vw, top);                    // 上
    setDim(dimEls[1], 0, bottom, vw, vh - bottom);       // 下
    setDim(dimEls[2], 0, top, left, bottom - top);       // 左
    setDim(dimEls[3], right, top, vw - right, bottom - top); // 右
    ringEl.style.opacity = "1";
    ringEl.style.left = `${left}px`;
    ringEl.style.top = `${top}px`;
    ringEl.style.width = `${right - left}px`;
    ringEl.style.height = `${bottom - top}px`;

    // 説明の対象が画面の上半分にあればポップアップは下に、下半分にあれば上に出す
    const center = (top + bottom) / 2;
    const placeBottom = center < vh / 2;
    bubbleEl.classList.toggle("is-bottom", placeBottom);
    bubbleEl.classList.toggle("is-top", !placeBottom);
  }

  /** 現在のステップの完了条件を満たしていれば、次のステップへ進める */
  function checkAdvance() {
    if (!active) return;
    const steps = stepDefs();
    const step = steps[stepIndex];
    if (!step || step.manual || !step.isSatisfied) return;
    let done = false;
    try { done = !!step.isSatisfied(); } catch (err) { done = false; }
    if (done) goToStep(stepIndex + 1);
  }

  function goToStep(index) {
    const steps = stepDefs();
    if (index >= steps.length) { finish(); return; }
    stepIndex = index;
    render();
  }

  /**
   * 「次へ」ボタン：説明している実際のボタンを代わりに押して、その結果の検知で進める。
   * 手動ステップ・対象が見つからないとき・解答の代行ができないステップは、そのまま次へ進む。
   */
  function onNext() {
    const step = stepDefs()[stepIndex];
    if (!step) { finish(); return; }
    const target = currentTarget();
    if (step.manual || step.skipOnNext || !target || !step.isSatisfied) { goToStep(stepIndex + 1); return; }
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    // 画面の更新を待ってから、完了条件を満たしていれば進む（満たさなければ次の検知を待つ）
    setTimeout(checkAdvance, 60);
  }

  function render() {
    const steps = stepDefs();
    const step = steps[stepIndex];
    if (!step) { finish(); return; }

    ensureDims();
    if (!ringEl) {
      ringEl = Utils.el("div", { class: "tutorial-highlight-ring" });
      document.body.appendChild(ringEl);
    }
    if (!bubbleEl) {
      bubbleEl = Utils.el("div", { class: "tutorial-bubble", role: "dialog", "aria-live": "polite" });
      document.body.appendChild(bubbleEl);
    }

    bubbleEl.innerHTML = "";
    bubbleEl.appendChild(Utils.el("div", { class: "tutorial-step-count" }, `ステップ ${stepIndex + 1} / ${steps.length}`));
    bubbleEl.appendChild(Utils.el("div", { class: "tutorial-bubble-text" }, resolveVal(step.text)));

    const isLast = stepIndex === steps.length - 1;
    const actions = Utils.el("div", { class: "tutorial-bubble-actions" });
    if (isLast) {
      actions.appendChild(Utils.el("button", { class: "btn btn-moss btn-block", onclick: finish }, "とじる"));
    } else {
      actions.appendChild(Utils.el("button", { class: "btn btn-secondary", onclick: finish }, "スキップ"));
      actions.appendChild(Utils.el("button", { class: "btn btn-moss", onclick: onNext }, "次へ"));
    }
    bubbleEl.appendChild(actions);

    // 対象が画面外にあるときだけスクロールして見えるようにする（SVG内の図形は対象外）
    if (lastScrolledStep !== stepIndex) {
      lastScrolledStep = stepIndex;
      const t = currentTarget();
      if (t && !(t instanceof SVGElement) && t.scrollIntoView) t.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    positionHighlight();
  }

  function attachWatchers() {
    stopWatchers();
    // 画面はinnerHTMLの総入れ替えで再描画されるため、DOMの変化を監視して
    // 穴の位置の再計算・完了条件の再判定を行う。ポーリングも併用し、
    // クラス付与のみの変化などMutationObserverで拾いきれないケースに備える。
    mutationObserver = new MutationObserver((mutations) => {
      // 自分自身（暗幕・ポップアップ）の追加・移動では再計算しない（無限ループ防止）
      const own = (n) => n.nodeType === 1 && (n.classList.contains("tutorial-dim") || n.classList.contains("tutorial-highlight-ring") || n.classList.contains("tutorial-bubble"));
      const external = mutations.some((m) => ![...m.addedNodes, ...m.removedNodes].every(own));
      if (!external) return;
      checkAdvance();
      positionHighlight();
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    pollTimer = setInterval(() => { checkAdvance(); positionHighlight(); }, 400);
    resizeHandler = () => positionHighlight();
    window.addEventListener("resize", resizeHandler);
    window.addEventListener("orientationchange", resizeHandler);
    window.addEventListener("scroll", resizeHandler, true);
  }

  async function start() {
    if (active) return;
    active = true;
    stepIndex = 0;
    lastScrolledStep = -1;

    try {
      if (typeof Router !== "undefined" && Router.getCurrentScreen() === "title") {
        // 実際の画面・実際のボタンを使ったチュートリアルにするため、未ログイン時は
        // 「この端末の保存データで続ける」と同じ手順で先にログインしてから開始する。
        await GameState.init();
        if (typeof App !== "undefined" && App.playCutscene) await App.playCutscene("open", "扉が開く…");
        Router.navigate("home");
      } else if (typeof Router !== "undefined" && Router.getCurrentScreen() !== "home") {
        Router.navigate("home");
      }
    } catch (err) {
      console.error("[tutorialSystem] ログイン処理に失敗しました", err);
    }

    render();
    attachWatchers();
  }

  return { start };
})();
