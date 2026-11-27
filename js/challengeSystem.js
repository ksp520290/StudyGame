/**
 * challengeSystem.js
 * -----------------------------------------
 * 【追加要望対応】チャレンジステージ（5ステージ／10ステージごとの特別ステージ）。
 *
 * 仕様（依頼文より）：
 *   ・道（問題セット）の中で、5ステージをすべてクリアすると「5ステージ チャレンジ」が解放される。
 *     その5ステージの問題がすべて一気に出題される。10ステージごとにも同じものを設ける
 *     （10ステージぶんの問題が一気に出題される）。
 *   ・Lv1〜Lv3の3種類。報酬は通常クエストの Lv1＝5倍／Lv2＝7倍／Lv3＝10倍。
 *   ・出題中に「連続3問」または「合計10問」まちがえると中断。中断後は次の2択：
 *       ① まちがえた問題だけを Lv1→Lv2→Lv3 の3形式で解き直し、もう一度挑戦する
 *       ② 今回は諦める → 翌日、「知の探究」（復習の欄）から再挑戦できる
 *
 * ブロックの鍵（blockKey）："<大きさ>-<先頭ステージの0始まり番号>"
 *   例：5-0＝ステージ1〜5、5-5＝ステージ6〜10、10-0＝ステージ1〜10、10-10＝ステージ11〜20。
 *   端数（例：12ステージの道の11〜12）はチャレンジを作らない。
 *
 * 【仕様に明記が無く判断した点（要レビュー。HANDOFF.md 20章にも記載）】
 *   ・チャレンジの Lv2 は Lv1 クリア後、Lv3 は Lv2 クリア後に挑戦可能（通常のステージと同じ段階解放）。
 *   ・報酬は各Lvの「初回クリア時のみ」（周回でコンパスを増やせると、学習よりチャレンジ周回が
 *     魅力的になりうるため）。クリア済みのLvも練習として何度でも挑戦できるが報酬は無い。
 *   ・誤答が「連続3問／合計10問」未満なら、誤答があってもクリア扱い（誤答は☆フォルダの
 *     誤答回数にも通常どおり数える）。
 *   ・「再度挑戦」は、解き直しの後にそのレベルを最初からやり直す（出題順は毎回ランダム）。
 *   ・解き直し（Lv1〜Lv3）の正誤は挑戦の合否・誤答回数には影響しない（学習用）。
 *   ・チャレンジは復習スケジュール（1日後〜1か月後）・設計図の欠片には関与しない。
 */

const ChallengeSystem = (() => {
  const MULTIPLIER = { lv1: 5, lv2: 7, lv3: 10 };
  const MAX_CONSECUTIVE_WRONG = 3;
  const MAX_TOTAL_WRONG = 10;
  const BLOCK_SIZES = [5, 10];
  const LEVELS = ["lv1", "lv2", "lv3"];

  // 現在のチャレンジ挑戦の状態（メモリ上のみ。画面を離れると破棄される）
  let session = null;

  /* ============================================================
     ブロック（どのステージ範囲がチャレンジになるか）
     ============================================================ */

  function makeKey(size, start) { return `${size}-${start}`; }

  /** 道（questionSet）から、チャレンジのブロック一覧を作る */
  function getBlocks(questionSet) {
    const stages = (questionSet && questionSet.quests) || [];
    const blocks = [];
    BLOCK_SIZES.forEach((size) => {
      for (let start = 0; start + size <= stages.length; start += size) {
        blocks.push({
          key: makeKey(size, start), size, start,
          stages: stages.slice(start, start + size),
          label: `ステージ${start + 1}〜${start + size}`,
        });
      }
    });
    // 表示順：ステージ範囲の終わりが早い順、同じなら小さいブロック（5ステージ）が先
    blocks.sort((a, b) => (a.start + a.size) - (b.start + b.size) || a.size - b.size);
    return blocks;
  }

  function findBlock(questionSet, key) {
    return getBlocks(questionSet).find((b) => b.key === key) || null;
  }

  function isStageCleared(stageId) {
    const p = GameState.getState().stageProgress[stageId];
    return !!(p && p.levels && p.levels.lv1 === "cleared" && p.levels.lv2 === "cleared" && p.levels.lv3 === "cleared");
  }

  /** ブロック内でまだ（Lv1〜3すべて）クリアしていないステージの数 */
  function remainingStages(block) {
    return block.stages.filter((s) => !isStageCleared(s.id)).length;
  }

  function isUnlocked(block) { return remainingStages(block) === 0; }

  function countQuestions(block) {
    return block.stages.reduce((sum, s) => sum + (s.questions || []).length, 0);
  }

  function getProgress(questionSetId, key) {
    const all = GameState.getState().challengeProgress || {};
    const p = (all[questionSetId] || {})[key] || {};
    return { lv1: p.lv1 || "none", lv2: p.lv2 || "none", lv3: p.lv3 || "none" };
  }

  function isLevelLocked(progress, level) {
    if (level === "lv2") return progress.lv1 !== "cleared";
    if (level === "lv3") return progress.lv2 !== "cleared";
    return false;
  }

  function levelReward(level) { return RewardSystem.calcCompassReward(level) * MULTIPLIER[level]; }

  /**
   * 地図のステージ図形に付ける🏆バッジ用。「このステージ番号（1始まり）で終わるブロックのうち、
   * 解放済みでまだ全Lvをクリアしていないものがあるか」。
   */
  function hasOpenChallengeEndingAt(questionSet, stageNumber) {
    return getBlocks(questionSet).some((b) => {
      if (b.start + b.size !== stageNumber || !isUnlocked(b)) return false;
      const p = getProgress(questionSet.id, b.key);
      return !(p.lv1 === "cleared" && p.lv2 === "cleared" && p.lv3 === "cleared");
    });
  }

  /** 地図画面ヘッダーの🏆ボタンに出す「挑戦できる数」 */
  function countOpenChallenges(questionSet) {
    return getBlocks(questionSet).filter((b) => {
      if (!isUnlocked(b)) return false;
      const p = getProgress(questionSet.id, b.key);
      return !(p.lv1 === "cleared" && p.lv2 === "cleared" && p.lv3 === "cleared");
    }).length;
  }

  /* ============================================================
     出題の組み立て
     ============================================================ */

  /**
   * ブロック内の問題から、指定レベルの出題を作る。
   * 選択肢（四択）・誤りの候補は通常のクエストと同じく「そのステージ内」の問題から作る。
   * @param {Set<string>|null} onlyIds nullなら全問、指定があればその問題IDのみ
   */
  function buildItems(block, level, onlyIds) {
    const items = [];
    block.stages.forEach((stage) => {
      const questions = stage.questions || [];
      if (questions.length === 0) return;
      QuestionSystem.buildQuestionsForLevel(level, questions).forEach((item) => {
        if (onlyIds && !onlyIds.has(item.questionId)) return;
        item.stageId = stage.id;
        items.push(item);
      });
    });
    return Utils.shuffle(items);
  }

  /* ============================================================
     地図画面から開く「チャレンジ一覧」ポップアップ
     ============================================================ */

  function openPopup(genre, questionSet) {
    const existing = document.getElementById("map-challenge-popup");
    if (existing) existing.remove();

    const overlay = Utils.el("div", { id: "map-challenge-popup", class: "map-popup-overlay" });
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });

    const panel = Utils.el("div", { class: "panel map-popup-panel challenge-popup-panel" }, [
      Utils.el("h3", {}, "🏆 チャレンジステージ"),
      Utils.el("p", { class: "explore-desc" },
        "5ステージ（10ステージ）をクリアすると、その範囲の問題が一気に出題されます。" +
        "報酬は通常の Lv1＝5倍／Lv2＝7倍／Lv3＝10倍（各レベル初回クリアのみ）。" +
        `連続${MAX_CONSECUTIVE_WRONG}問、または合計${MAX_TOTAL_WRONG}問まちがえると中断し、` +
        "まちがえた問題だけ解き直して再挑戦するか、今回は諦める（翌日、知の探究から再挑戦）を選べます。"),
    ]);

    const blocks = getBlocks(questionSet);
    if (blocks.length === 0) {
      panel.appendChild(Utils.el("p", { class: "empty-state" }, "この道にはまだチャレンジがありません（5ステージ以上で現れます）。"));
    }

    blocks.forEach((block) => {
      const unlocked = isUnlocked(block);
      const progress = getProgress(questionSet.id, block.key);
      const allCleared = LEVELS.every((lv) => progress[lv] === "cleared");
      const card = Utils.el("div", { class: "challenge-block" + (unlocked ? "" : " is-locked") });
      card.appendChild(Utils.el("h4", {}, `${block.size}ステージ チャレンジ：${block.label}${allCleared ? " ✓" : ""}`));
      card.appendChild(Utils.el("p", { class: "challenge-block-status" }, unlocked
        ? `挑戦できます（各レベル全${countQuestions(block)}問）`
        : `🔒 あと${remainingStages(block)}ステージをクリアすると解放されます`));

      const row = Utils.el("div", { class: "challenge-level-buttons" });
      LEVELS.forEach((level) => {
        const cleared = progress[level] === "cleared";
        const locked = !unlocked || isLevelLocked(progress, level);
        row.appendChild(Utils.el("button", {
          class: "btn btn-secondary challenge-level-btn" + (cleared ? " level-cleared" : ""),
          disabled: locked,
          onclick: () => {
            overlay.remove();
            startChallenge(genre.id, questionSet.id, block.key, level, { origin: "map" });
          },
        }, [
          `${QuizSystem.levelLabel(level)} ×${MULTIPLIER[level]}${cleared ? " ✓" : ""}`,
          Utils.el("span", { class: "challenge-btn-sub" }, cleared ? "報酬は受取済み" : `🧭 +${levelReward(level)}`),
        ]));
      });
      card.appendChild(row);
      panel.appendChild(card);
    });

    panel.appendChild(Utils.el("button", { class: "btn btn-secondary btn-block", onclick: () => overlay.remove() }, "閉じる"));
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
  }

  /* ============================================================
     挑戦の開始・出題画面
     ============================================================ */

  function startChallenge(genreId, questionSetId, key, level, opts = {}) {
    const genre = GameState.getState().genres.find((g) => g.id === genreId);
    const questionSet = genre ? (genre.questionSets || []).find((q) => q.id === questionSetId) : null;
    const block = questionSet ? findBlock(questionSet, key) : null;
    if (!block) { Utils.showToast("チャレンジのデータが見つかりませんでした", "error"); return false; }
    if (!isUnlocked(block)) { Utils.showToast("このチャレンジはまだ解放されていません", "error"); return false; }
    if (isLevelLocked(getProgress(questionSetId, key), level)) {
      Utils.showToast("前のレベルをクリアすると挑戦できます", "error");
      return false;
    }
    const items = buildItems(block, level, null);
    if (items.length === 0) { Utils.showToast("出題できる問題がありません", "error"); return false; }

    session = {
      genreId, questionSetId, key, level, block, items,
      index: 0, answers: [], consecutiveWrong: 0, totalWrong: 0,
      origin: opts.origin || "map",
      remedial: null,
      interruptReason: null,
    };
    Router.navigate("challengeQuiz");
    return true;
  }

  function sessionTitle() {
    return `🏆 ${session.block.size}ステージ チャレンジ（${session.block.label}）・${QuizSystem.levelLabel(session.level)}`;
  }

  function renderQuizScreen(root) {
    if (!session) { root.appendChild(Utils.el("p", { class: "empty-state" }, "チャレンジのデータがありません")); return; }
    const item = session.items[session.index];
    const wrap = Utils.el("div", { class: "screen-inner quiz-screen" });

    wrap.appendChild(Utils.el("div", { class: "challenge-title" }, sessionTitle()));
    wrap.appendChild(Utils.el("div", { class: "quiz-progress" }, `問題 ${session.index + 1} / ${session.items.length}`));

    // 連続ミス・合計ミスのメーター（あと何問まで大丈夫かを見せる＝ゴール勾配の逆向きの目安）
    const dots = [];
    for (let i = 0; i < MAX_CONSECUTIVE_WRONG; i++) {
      dots.push(Utils.el("span", { class: "challenge-dot" + (i < session.consecutiveWrong ? " is-on" : "") }, i < session.consecutiveWrong ? "●" : "○"));
    }
    wrap.appendChild(Utils.el("div", { class: "challenge-meter" }, [
      Utils.el("span", {}, "連続ミス "), ...dots,
      Utils.el("span", { class: "challenge-meter-total" }, `　合計ミス ${session.totalWrong} / ${MAX_TOTAL_WRONG}`),
    ]));

    wrap.appendChild(QuizSystem.renderQuestionItem(item, (raw) => submitAnswer(item, raw)));

    if (session.index > 0) {
      const prev = session.answers[session.answers.length - 1];
      if (prev) wrap.appendChild(QuizSystem.renderPreviousFeedback(prev));
    }
    root.appendChild(wrap);
  }

  function submitAnswer(item, raw) {
    const isCorrect = QuizSystem.checkAnswer(item, raw);
    session.answers.push({ questionId: item.questionId, isCorrect, item, userAnswer: raw });

    if (isCorrect) {
      session.consecutiveWrong = 0;
    } else {
      session.consecutiveWrong += 1;
      session.totalWrong += 1;
      // ☆フォルダ（3回以上まちがえた問題）の誤答回数にも通常どおり数える
      const added = GameState.recordQuestionMistake(item.questionId, session.genreId, item.stageId, session.level);
      if (added) Utils.showToast("この問題は☆フォルダに入りました（明日また出題されます）", "info");
    }
    Utils.showToast(isCorrect ? "正答" : "誤答", isCorrect ? "success" : "error");

    if (session.consecutiveWrong >= MAX_CONSECUTIVE_WRONG) {
      session.interruptReason = `連続${MAX_CONSECUTIVE_WRONG}問`;
      Router.navigate("challengeInterrupt");
    } else if (session.totalWrong >= MAX_TOTAL_WRONG) {
      session.interruptReason = `合計${MAX_TOTAL_WRONG}問`;
      Router.navigate("challengeInterrupt");
    } else if (session.index < session.items.length - 1) {
      session.index += 1;
      Router.navigate("challengeQuiz");
    } else {
      finishChallenge();
    }
  }

  /* ============================================================
     中断（連続3問／合計10問の誤答）
     ============================================================ */

  function wrongAnswers() {
    // 同じ問題を複数回まちがえることは1回の挑戦中には無いが、念のため問題IDで重複を除く
    const seen = new Set();
    return session.answers.filter((a) => {
      if (a.isCorrect || seen.has(a.questionId)) return false;
      seen.add(a.questionId);
      return true;
    });
  }

  function answerRow(a) {
    const correctDisplay = a.item.answerText != null ? a.item.answerText : a.item.correctAnswer;
    const row = Utils.el("div", { class: "answer-review-row " + (a.isCorrect ? "is-correct" : "is-wrong") }, [
      Utils.el("span", {}, a.item.prompt),
      Utils.el("span", { class: "answer-correct-value" }, `正解: ${Utils.formatAnswerValue(correctDisplay)}`),
    ]);
    row.addEventListener("click", () => Utils.showAnswerDetailPopup({
      questionId: a.item.questionId, prompt: a.item.prompt, isCorrect: a.isCorrect,
      userAnswer: a.userAnswer, correctAnswer: correctDisplay, note: a.item.note,
    }));
    return row;
  }

  function renderInterruptScreen(root) {
    if (!session) { root.appendChild(Utils.el("p", { class: "empty-state" }, "チャレンジのデータがありません")); return; }
    const wrong = wrongAnswers();
    const wrap = Utils.el("div", { class: "screen-inner result-screen" });
    wrap.appendChild(Utils.el("h2", { class: "result-fail-title" }, "ひと息つきましょう"));
    wrap.appendChild(Utils.el("p", {}, `${session.interruptReason}まちがえたので、いったん中断です。ここまでの学びは無駄になりません。`));
    wrap.appendChild(Utils.el("p", { class: "explore-desc" },
      `ここまで ${session.answers.length} 問に答え、まちがえたのは ${wrong.length} 問です。`));

    const list = Utils.el("div", { class: "panel answer-review-list" });
    wrong.forEach((a) => list.appendChild(answerRow(a)));
    wrap.appendChild(list);

    wrap.appendChild(Utils.el("button", {
      class: "btn btn-moss btn-block", style: "margin-bottom:12px;",
      onclick: () => startRemedial(),
    }, `まちがえた${wrong.length}問を Lv1〜Lv3 で解き直して、再挑戦する`));
    wrap.appendChild(Utils.el("button", {
      class: "btn btn-secondary btn-block",
      onclick: () => giveUp(),
    }, "今回は諦める（明日、知の探究から再挑戦）"));
    root.appendChild(wrap);
  }

  /* ============================================================
     解き直し（まちがえた問題だけを Lv1 → Lv2 → Lv3 の3形式で）
     ============================================================ */

  function startRemedial() {
    const ids = new Set(wrongAnswers().map((a) => a.questionId));
    const phases = LEVELS.map((level) => ({ level, items: buildItems(session.block, level, ids), answers: [] }))
      .filter((p) => p.items.length > 0);
    if (phases.length === 0) { retryFromStart(); return; }
    session.remedial = { phases, phase: 0, index: 0, finished: false };
    Router.navigate("challengeRemedial");
  }

  function renderRemedialScreen(root) {
    if (!session || !session.remedial) { root.appendChild(Utils.el("p", { class: "empty-state" }, "データがありません")); return; }
    const r = session.remedial;
    const wrap = Utils.el("div", { class: "screen-inner quiz-screen" });

    if (r.finished) {
      wrap.appendChild(Utils.el("h2", {}, "解き直し完了"));
      wrap.appendChild(Utils.el("p", {}, "まちがえた問題を3つの形式で確認できました。準備ができたら、もう一度挑戦しましょう。"));
      r.phases.forEach((p) => {
        const correct = p.answers.filter((a) => a.isCorrect).length;
        wrap.appendChild(Utils.el("div", { class: "panel" }, `${QuizSystem.levelLabel(p.level)}：${correct} / ${p.items.length} 問 正答`));
      });
      wrap.appendChild(Utils.el("button", { class: "btn btn-moss btn-block", style: "margin-bottom:12px;", onclick: () => retryFromStart() }, "このチャレンジに再挑戦する"));
      wrap.appendChild(Utils.el("button", { class: "btn btn-secondary btn-block", onclick: () => giveUp() }, "今回は諦める（明日、知の探究から再挑戦）"));
      root.appendChild(wrap);
      return;
    }

    const phase = r.phases[r.phase];
    const item = phase.items[r.index];
    wrap.appendChild(Utils.el("div", { class: "challenge-title" }, "まちがえた問題の解き直し"));
    wrap.appendChild(Utils.el("div", { class: "quiz-progress" },
      `${QuizSystem.levelLabel(phase.level)}　問題 ${r.index + 1} / ${phase.items.length}　（${r.phase + 1} / ${r.phases.length} 形式）`));
    wrap.appendChild(QuizSystem.renderQuestionItem(item, (raw) => {
      const isCorrect = QuizSystem.checkAnswer(item, raw);
      phase.answers.push({ questionId: item.questionId, isCorrect, item, userAnswer: raw });
      Utils.showToast(isCorrect ? "正答" : "誤答", isCorrect ? "success" : "error");
      if (r.index < phase.items.length - 1) {
        r.index += 1;
      } else if (r.phase < r.phases.length - 1) {
        r.phase += 1; r.index = 0;
      } else {
        r.finished = true;
      }
      Router.navigate("challengeRemedial");
    }));

    // 直前の問題の正誤・正答・補足
    const prev = phase.answers[phase.answers.length - 1];
    if (prev && r.index > 0) wrap.appendChild(QuizSystem.renderPreviousFeedback(prev));
    root.appendChild(wrap);
  }

  function retryFromStart() {
    if (!session) return;
    startChallenge(session.genreId, session.questionSetId, session.key, session.level, { origin: session.origin });
  }

  /* ============================================================
     諦める → 翌日、知の探究（復習の欄）から再挑戦
     ============================================================ */

  function giveUp() {
    if (!session) return;
    const { genreId, questionSetId, key, level, origin } = session;
    const tomorrow = Utils.addDays(Utils.todayStr(), 1);
    GameState.update((s) => {
      if (!s.challengeRetries) s.challengeRetries = [];
      const pending = s.challengeRetries.find((r) =>
        r.status === "pending" && r.questionSetId === questionSetId && r.blockKey === key && r.level === level);
      if (pending) {
        pending.scheduledDate = tomorrow; // 復習の欄から挑戦して再び諦めた場合は、また翌日へ
      } else {
        s.challengeRetries.push({
          id: Utils.generateId("chretry"), genreId, questionSetId, blockKey: key, level,
          scheduledDate: tomorrow, status: "pending",
        });
      }
    });
    Utils.showToast("今回は諦めました。明日、「知の探究」から再挑戦できます", "info");
    session = null;
    if (origin === "review") Router.navigate("review");
    else Router.navigate("areaMap", { genreId, questionSetId });
  }

  /* ============================================================
     クリア
     ============================================================ */

  function finishChallenge() {
    const { genreId, questionSetId, key, level } = session;
    const wasCleared = getProgress(questionSetId, key)[level] === "cleared";
    const wrongCount = session.answers.filter((a) => !a.isCorrect).length;

    let reward = 0;
    if (!wasCleared) {
      reward = levelReward(level);
      RewardSystem.grantCompass(reward);
    }
    GameState.update((s) => {
      if (!s.challengeProgress) s.challengeProgress = {};
      if (!s.challengeProgress[questionSetId]) s.challengeProgress[questionSetId] = {};
      const prev = s.challengeProgress[questionSetId][key] || { lv1: "none", lv2: "none", lv3: "none" };
      s.challengeProgress[questionSetId][key] = { ...prev, [level]: "cleared" };
      // 予約されていた再挑戦（諦めた分）は、クリアした時点で完了にする
      (s.challengeRetries || []).forEach((r) => {
        if (r.status === "pending" && r.questionSetId === questionSetId && r.blockKey === key && r.level === level) r.status = "done";
      });
    });
    // 「今日の目標」（コミットメント・デバイス）のカウントを進める
    GameState.recordQuestCompletionForDailyGoal();

    session.result = { reward, wasCleared, wrongCount };
    Router.navigate("challengeResult");
  }

  function renderResultScreen(root) {
    if (!session || !session.result) { root.appendChild(Utils.el("p", { class: "empty-state" }, "データがありません")); return; }
    const { reward, wasCleared, wrongCount } = session.result;
    const wrap = Utils.el("div", { class: "screen-inner result-screen pulse-once" });
    wrap.appendChild(Utils.el("h2", { class: "result-success-title" }, wrongCount === 0 ? "Perfect！" : "Clear！"));
    wrap.appendChild(Utils.el("p", {}, `${sessionTitle()} を達成しました（全${session.items.length}問・誤答${wrongCount}問）。`));

    wrap.appendChild(Utils.el("div", { class: "panel reward-panel" }, [
      Utils.el("div", { class: "reward-line" }, wasCleared
        ? "このレベルは報酬を受け取り済みのため、今回はコンパスはありません（練習としての挑戦です）"
        : `🧭 コンパス +${reward}（通常の${MULTIPLIER[session.level]}倍）`),
    ]));

    const wrong = session.answers.filter((a) => !a.isCorrect);
    if (wrong.length > 0) {
      wrap.appendChild(Utils.el("h3", {}, "まちがえた問題"));
      const list = Utils.el("div", { class: "panel answer-review-list" });
      wrong.forEach((a) => list.appendChild(answerRow(a)));
      wrap.appendChild(list);
    }

    const { genreId, questionSetId, origin } = session;
    if (origin === "review") {
      wrap.appendChild(Utils.el("button", { class: "btn btn-moss btn-block", onclick: () => { session = null; Router.navigate("review"); } }, "知の探究へ戻る"));
    } else {
      wrap.appendChild(Utils.el("button", {
        class: "btn btn-moss btn-block",
        onclick: () => { session = null; Router.navigate("areaMap", { genreId, questionSetId, openChallenge: true }); },
      }, "チャレンジ一覧へ"));
      wrap.appendChild(Utils.el("button", {
        class: "btn btn-secondary btn-block", style: "margin-top:8px;",
        onclick: () => { session = null; Router.navigate("areaMap", { genreId, questionSetId }); },
      }, "ステージ地図へ"));
    }
    root.appendChild(wrap);
  }

  /* ============================================================
     知の探究（復習の欄）との連携：諦めた分の再挑戦
     ============================================================ */

  function getDueRetries() {
    const today = Utils.todayStr();
    return (GameState.getState().challengeRetries || []).filter((r) => r.status === "pending" && r.scheduledDate <= today);
  }

  function retryLabel(entry) {
    const genre = GameState.getState().genres.find((g) => g.id === entry.genreId);
    const qs = genre ? (genre.questionSets || []).find((q) => q.id === entry.questionSetId) : null;
    const block = qs ? findBlock(qs, entry.blockKey) : null;
    const where = genre && qs ? `${genre.name} - ${qs.name} - ` : "";
    const what = block ? `${block.size}ステージ チャレンジ（${block.label}）` : "チャレンジ";
    return `${where}${what}・${QuizSystem.levelLabel(entry.level)}`;
  }

  function startFromRetry(entryId) {
    const entry = (GameState.getState().challengeRetries || []).find((r) => r.id === entryId);
    if (!entry) { Utils.showToast("再挑戦のデータが見つかりません", "error"); return; }
    const ok = startChallenge(entry.genreId, entry.questionSetId, entry.blockKey, entry.level, { origin: "review" });
    if (!ok) {
      // ステージの削除などで再挑戦できない予約は、残り続けないよう完了扱いにする
      GameState.update((s) => {
        const r = (s.challengeRetries || []).find((x) => x.id === entryId);
        if (r) r.status = "done";
      });
    }
  }

  Router.registerScreen("challengeQuiz", renderQuizScreen);
  Router.registerScreen("challengeInterrupt", renderInterruptScreen);
  Router.registerScreen("challengeRemedial", renderRemedialScreen);
  Router.registerScreen("challengeResult", renderResultScreen);

  return {
    getBlocks, getProgress, openPopup, startChallenge,
    hasOpenChallengeEndingAt, countOpenChallenges,
    getDueRetries, retryLabel, startFromRetry,
    MULTIPLIER, MAX_CONSECUTIVE_WRONG, MAX_TOTAL_WRONG,
  };
})();
