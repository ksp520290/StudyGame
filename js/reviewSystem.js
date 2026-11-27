/**
 * reviewSystem.js
 * -----------------------------------------
 * 仕様書16〜17章・50〜51章に基づく復習（知の探究）システム。
 */

const ReviewSystem = (() => {
  const REVIEW_STAGE_ORDER = ["1day", "3day", "1week", "2week", "1month"];
  const REVIEW_STAGE_DAYS = { "1day": 1, "3day": 3, "1week": 7, "2week": 14, "1month": 30 };
  const REVIEW_STAGE_LABEL = {
    "1day": "前日の復習", "3day": "3日前の復習", "1week": "1週間前の復習",
    "2week": "2週間前の復習", "1month": "1か月前の復習",
  };
  const REVIEW_COMPLETION_COMPASS = 2;
  // 【追加要望対応】☆フォルダ（3回以上間違えた問題の翌日再出題）の報酬は、
  // 通常の復習クエスト報酬の半分とする（仕様に明記が無いため、コンパスは
  // REVIEW_COMPLETION_COMPASSの半分、設計図確率は「1日後」基本確率の半分を採用）。
  const STAR_REVIEW_COMPASS = Math.max(1, Math.round(REVIEW_COMPLETION_COMPASS / 2));

  function scheduleInitialReviews(genreId, stageId, stageWasPerfect) {
    const today = Utils.todayStr();
    GameState.update((state) => {
      const entries = REVIEW_STAGE_ORDER.map((reviewStage) => ({
        id: Utils.generateId("review"),
        genreId, stageId, reviewStage,
        scheduledDate: Utils.addDays(today, REVIEW_STAGE_DAYS[reviewStage]),
        status: "pending",
        skippedProbabilityCarry: 0,
        perfectBonusNext: 0,
        correctionQuestion: null,
      }));

      if (stageWasPerfect) {
        const oneDay = entries.find((e) => e.reviewStage === "1day");
        const threeDay = entries.find((e) => e.reviewStage === "3day");
        oneDay.status = "skipped";
        threeDay.skippedProbabilityCarry += RewardSystem.BASE_FRAGMENT_PROB["1day"];
      }

      state.reviewSchedules.push(...entries);
    });
  }

  /**
   * 【追加要望対応】「復習専用」機能：外部（本・プリント等）で学習済みの内容を取り込み、
   * 新規学習（Lv1〜3）を経由せずに復習スケジュールだけを生成する。
   * learnedDateStrを起点に、通常のscheduleInitialReviewsと同じ日数（1/3/7/14/30日後）で
   * 各復習日を逆算する。Perfectスキップ等のボーナスは対象外（外部学習のため判定不能なので、
   * 素直に5段階すべてを生成する）。
   * 既にそのステージにreviewSchedulesが存在する場合は、重複登録を避けるため何もしない。
   * @returns {boolean} 実際に登録したらtrue、既存データがあり登録しなかったらfalse
   */
  function scheduleInitialReviewsFromDate(genreId, stageId, learnedDateStr) {
    const alreadyScheduled = GameState.getState().reviewSchedules.some((e) => e.stageId === stageId);
    if (alreadyScheduled) return false;

    GameState.update((state) => {
      // 新規学習（Lv1〜3）を経由していないため、ステージ進捗も「クリア済み」として
      // 補完しておく（地図の霧やステージ選択の表示を整合させるため）。既に何らかの
      // 進捗が記録されている場合は上書きしない。
      if (!state.stageProgress[stageId] || state.stageProgress[stageId].result === "none") {
        state.stageProgress[stageId] = {
          levels: { lv1: "cleared", lv2: "cleared", lv3: "cleared" },
          firstAttemptFailed: { lv1: false, lv2: false, lv3: false },
          levelResults: { lv1: "clear", lv2: "clear", lv3: "clear" },
          result: "clear",
          completedAt: learnedDateStr,
        };
      }

      const entries = REVIEW_STAGE_ORDER.map((reviewStage) => ({
        id: Utils.generateId("review"),
        genreId, stageId, reviewStage,
        scheduledDate: Utils.addDays(learnedDateStr, REVIEW_STAGE_DAYS[reviewStage]),
        status: "pending",
        skippedProbabilityCarry: 0,
        perfectBonusNext: 0,
        correctionQuestion: null,
      }));
      state.reviewSchedules.push(...entries);
    });
    return true;
  }

  function getCategorizedReviews() {
    const state = GameState.getState();
    const today = Utils.todayStr();
    const categories = {
      "前日の復習": [], "3日前の復習": [], "1週間前の復習": [], "2週間前の復習": [], "1か月前の復習": [], "未復習": [],
    };

    state.reviewSchedules
      .filter((e) => e.status === "pending")
      .forEach((entry) => {
        if (entry.scheduledDate > today) return;
        if (entry.scheduledDate < today) {
          categories["未復習"].push({ ...entry, overdueDays: Utils.diffDays(today, entry.scheduledDate) * -1 });
        } else {
          categories[REVIEW_STAGE_LABEL[entry.reviewStage]].push(entry);
        }
      });

    return categories;
  }

  /** 【追加要望対応】☆フォルダ：3回以上間違えた問題のうち、本日以降が出題予定日のもの */
  function getStarQuestionsDue() {
    const state = GameState.getState();
    const today = Utils.todayStr();
    return (state.starQuestions || []).filter((e) => e.status === "pending" && e.scheduledDate <= today);
  }

  function renderReviewListScreen(root) {
    const categories = getCategorizedReviews();
    const starEntries = getStarQuestionsDue();
    const wrap = Utils.el("div", { class: "screen-inner" });
    wrap.appendChild(Utils.el("h2", {}, "知の探究"));

    const challengeEntries = (typeof ChallengeSystem !== "undefined") ? ChallengeSystem.getDueRetries() : [];
    const totalPending = Object.values(categories).reduce((sum, arr) => sum + arr.length, 0);
    if (totalPending === 0 && starEntries.length === 0 && challengeEntries.length === 0) {
      wrap.appendChild(Utils.el("p", { class: "empty-state" }, "今日の復習はすべて完了しています。お疲れさまでした。"));
      root.appendChild(wrap);
      return;
    }

    // 【追加要望対応】☆フォルダ（3回以上間違えた問題）を最上部に表示する。
    if (starEntries.length > 0) {
      const details = Utils.el("details", { class: "review-accordion", open: "true" });
      details.appendChild(Utils.el("summary", {}, `☆ 3回以上間違えた問題（残り${starEntries.length}問）`));
      starEntries.forEach((entry) => {
        const ctx = GameState.findStageContext(entry.stageId);
        const question = GameState.findQuestionById(entry.questionId);
        const label = (ctx ? `${ctx.genre.name} - ${ctx.questionSet.name} - ${ctx.stage.name}` : entry.stageId)
          + (question ? `「${question.question}」` : "");
        details.appendChild(Utils.el("div", { class: "review-row review-row-available" }, [
          Utils.el("span", {}, label),
          Utils.el("button", { class: "btn btn-primary", onclick: () => Router.navigate("starReviewPlay", { entryId: entry.id }) }, "挑戦する"),
        ]));
      });
      wrap.appendChild(details);
    }

    // 【追加要望対応】諦めたチャレンジステージの再挑戦（翌日以降、復習の欄から）
    if (challengeEntries.length > 0) {
      const details = Utils.el("details", { class: "review-accordion", open: "true" });
      details.appendChild(Utils.el("summary", {}, `🏆 チャレンジの再挑戦（残り${challengeEntries.length}件）`));
      challengeEntries.forEach((entry) => {
        details.appendChild(Utils.el("div", { class: "review-row review-row-available" }, [
          Utils.el("span", {}, ChallengeSystem.retryLabel(entry)),
          Utils.el("button", { class: "btn btn-primary", onclick: () => ChallengeSystem.startFromRetry(entry.id) }, "挑戦する"),
        ]));
      });
      wrap.appendChild(details);
    }

    Object.entries(categories).forEach(([label, entries]) => {
      if (entries.length === 0) return;
      const details = Utils.el("details", { class: "review-accordion", open: "true" });
      details.appendChild(Utils.el("summary", {}, `${label}（残り${entries.length}クエスト）`));
      entries.forEach((entry) => {
        details.appendChild(renderReviewRow(entry, label === "未復習"));
      });
      wrap.appendChild(details);
    });

    root.appendChild(wrap);
  }

  function renderReviewRow(entry, isOverdue) {
    const ctx = GameState.findStageContext(entry.stageId);
    const stageName = ctx ? `${ctx.genre.name} - ${ctx.questionSet.name} - ${ctx.stage.name}` : entry.stageId;
    return Utils.el("div", { class: "review-row " + (isOverdue ? "review-row-overdue" : "review-row-available") }, [
      Utils.el("span", {}, stageName + (isOverdue ? `（${entry.overdueDays}日超過）` : "")),
      Utils.el("button", { class: "btn btn-primary", onclick: () => startReview(entry.id) }, "復習する"),
    ]);
  }

  function findEntry(entryId) {
    return GameState.getState().reviewSchedules.find((e) => e.id === entryId);
  }

  function startReview(entryId) {
    const entry = findEntry(entryId);
    if (!entry) { Utils.showToast("復習データが見つかりません", "error"); return; }
    Router.navigate("reviewPlay", { entryId });
  }

  function renderReviewPlayScreen(root, params) {
    const entry = findEntry(params.entryId);
    if (!entry) { root.appendChild(Utils.el("p", { class: "empty-state" }, "データがありません")); return; }
    const ctx = GameState.findStageContext(entry.stageId);
    if (!ctx) { root.appendChild(Utils.el("p", { class: "empty-state" }, "ステージが見つかりません")); return; }

    const wrap = Utils.el("div", { class: "screen-inner" });
    wrap.appendChild(Utils.el("h2", {}, REVIEW_STAGE_LABEL[entry.reviewStage]));

    // 【追加要望対応】復習の構造変更：
    //   1回目(1day)=タイピング（頭文字ヒント付き）／2回目(3day)=Lv2と同じ四択／
    //   3回目(1week)=用語の説明文を書いて解説を見て自己採点／4回目(2week)=Lv3と同じ並び替え／
    //   5回目(1month)=この範囲の学びの振り返り（従来のワークシート）
    if (entry.reviewStage === "1day") {
      wrap.appendChild(renderTypingReview(entry, ctx));
    } else if (entry.reviewStage === "3day") {
      wrap.appendChild(renderSequentialQuizReview(entry, ctx, "lv2"));
    } else if (entry.reviewStage === "1week") {
      wrap.appendChild(renderExplanationReview(entry, ctx));
    } else if (entry.reviewStage === "2week") {
      wrap.appendChild(renderSequentialQuizReview(entry, ctx, "lv3"));
    } else if (entry.reviewStage === "1month") {
      wrap.appendChild(renderWorksheetReview(entry, ctx));
    }

    root.appendChild(wrap);
  }

  function renderTypingReview(entry, ctx) {
    const items = buildTypingItems(ctx.stage.questions);
    const box = Utils.el("div", { class: "panel" });
    const inputs = [];

    box.appendChild(Utils.el("p", { class: "explore-desc" }, "答えの頭文字がヒントとして表示されます。全文を入力してください。"));
    items.forEach((item) => {
      // 【追加要望対応】1回目の復習：答えの頭文字だけをヒントとして表示する
      const initial = Array.from(item.correctAnswer)[0] || "";
      const input = Utils.el("input", { type: "text", class: "review-typing-input", placeholder: `頭文字「${initial}」から入力` });
      inputs.push({ item, input });
      box.appendChild(Utils.el("div", { class: "review-typing-row" }, [
        Utils.el("div", {}, item.prompt),
        Utils.el("div", { class: "review-initial-hint" }, `ヒント：頭文字「${initial}」`),
        input,
      ]));
    });

    box.appendChild(Utils.el("button", {
      class: "btn btn-primary btn-block",
      onclick: () => {
        const results = inputs.map(({ item, input }) => input.value.trim() === item.correctAnswer);
        const allCorrect = results.every(Boolean);
        // 【追加要望対応】☆フォルダ：復習タイピングでの誤答も問題単位で記録する。
        let anyAddedToStar = false;
        inputs.forEach(({ item }, i) => {
          if (!results[i]) {
            const added = GameState.recordQuestionMistake(item.questionId, entry.genreId, entry.stageId, "typing");
            if (added) anyAddedToStar = true;
          }
        });
        if (anyAddedToStar) Utils.showToast("誤答した問題が☆フォルダに入りました（明日また出題されます）", "info");
        showReviewFeedbackThenComplete(entry, allCorrect, inputs.map(({ item, input }, i) => ({
          prompt: item.prompt, correctAnswer: item.correctAnswer, isCorrect: results[i],
          userAnswer: input.value.trim(), note: item.note,
        })));
      },
    }, "採点する"));

    return box;
  }

  function buildTypingItems(questions) {
    // 【追加要望対応】並び替え問題用のグループ化記号"*"はタイピング復習では除去して表示・照合する。
    return questions.map((q) => ({ questionId: q.id, prompt: q.question, correctAnswer: QuestionSystem.stripReorderMarkers(q.answer), note: q.note || "" }));
  }

  /**
   * 【追加要望対応】2回目(Lv2形式)・4回目(Lv3形式)の復習：学習時と同じ四択／並び替えを
   * 1問ずつ出題する。1問でも誤答があれば「失敗」扱い（Perfectによる復習補正は全問正解のときのみ）。
   * 誤答は☆フォルダの誤答回数にも通常どおり数える。
   */
  function renderSequentialQuizReview(entry, ctx, level) {
    const items = Utils.shuffle(QuestionSystem.buildQuestionsForLevel(level, ctx.stage.questions));
    const box = Utils.el("div", {});
    const results = [];
    let anyAddedToStar = false;

    function showQuestion(index) {
      box.innerHTML = "";
      box.appendChild(Utils.el("div", { class: "quiz-progress" }, `問題 ${index + 1} / ${items.length}`));
      const item = items[index];
      box.appendChild(QuizSystem.renderQuestionItem(item, (rawAnswer) => {
        const isCorrect = QuizSystem.checkAnswer(item, rawAnswer);
        results.push({
          questionId: item.questionId, prompt: item.prompt, isCorrect, userAnswer: rawAnswer,
          correctAnswer: item.answerText != null ? item.answerText : item.correctAnswer, note: item.note,
        });
        if (!isCorrect) {
          const added = GameState.recordQuestionMistake(item.questionId, entry.genreId, entry.stageId, level);
          if (added) anyAddedToStar = true;
        }
        if (index < items.length - 1) {
          showQuestion(index + 1);
        } else {
          if (anyAddedToStar) Utils.showToast("誤答した問題が☆フォルダに入りました（明日また出題されます）", "info");
          showReviewFeedbackThenComplete(entry, results.every((r) => r.isCorrect), results);
        }
      }));
      if (index > 0) {
        const prev = results[results.length - 1];
        box.appendChild(QuizSystem.renderPreviousFeedback({ isCorrect: prev.isCorrect, item: { answerText: prev.correctAnswer, note: prev.note } }));
      }
    }

    if (items.length === 0) {
      box.appendChild(Utils.el("p", { class: "empty-state" }, "出題できる問題がありません。"));
      box.appendChild(Utils.el("button", { class: "btn btn-primary btn-block", onclick: () => completeReview(entry.id, false) }, "完了"));
    } else {
      showQuestion(0);
    }
    return box;
  }

  /**
   * 【追加要望対応】3回目の復習：各用語の説明文を自分で書き、解説（補足）を見て自己採点する。
   * 自己採点は用語ごとに「正答／誤答」を選び、全用語を採点すると完了できる（全て正答で「成功」）。
   */
  function renderExplanationReview(entry, ctx) {
    const questions = ctx.stage.questions || [];
    const box = Utils.el("div", { class: "panel" });
    if (questions.length === 0) {
      box.appendChild(Utils.el("p", { class: "empty-state" }, "出題できる用語がありません。"));
      box.appendChild(Utils.el("button", { class: "btn btn-primary btn-block", onclick: () => completeReview(entry.id, false) }, "完了"));
      return box;
    }

    box.appendChild(Utils.el("p", {}, "それぞれの用語について、自分の言葉で説明文を書いてください。書き終えたら解説を見て自己採点します。"));
    const inputs = questions.map((q) => {
      const textarea = Utils.el("textarea", { class: "review-textarea", rows: "3", placeholder: "この用語の説明を書く" });
      box.appendChild(Utils.el("div", { class: "review-explain-row" }, [
        Utils.el("div", { class: "quiz-prompt" }, q.question),
        textarea,
      ]));
      return textarea;
    });

    box.appendChild(Utils.el("button", {
      class: "btn btn-primary btn-block",
      onclick: () => {
        const empty = inputs.filter((t) => !t.value.trim()).length;
        if (empty > 0) { Utils.showToast(`あと${empty}個の用語に説明を書いてください`, "error"); return; }
        showSelfGrade(inputs.map((t) => t.value.trim()));
      },
    }, "書き終えた（解説を見て自己採点へ）"));

    function showSelfGrade(written) {
      box.innerHTML = "";
      box.appendChild(Utils.el("p", {}, "解説を見て、用語ごとに自己採点してください（あとから変更できます）。"));
      const grades = questions.map(() => null);
      const finishBtn = Utils.el("button", { class: "btn btn-primary btn-block", disabled: true, onclick: () => {
        const allCorrect = grades.every((g) => g === true);
        // 自己採点で誤答とした用語も☆フォルダの誤答回数に数える（Lv1〜3・タイピングと同様）
        grades.forEach((g, i) => { if (g === false) GameState.recordQuestionMistake(questions[i].id, entry.genreId, entry.stageId, "typing"); });
        completeReview(entry.id, allCorrect);
      } }, "採点を終えて完了");

      questions.forEach((q, i) => {
        const okBtn = Utils.el("button", { class: "btn btn-secondary" }, "正答");
        const ngBtn = Utils.el("button", { class: "btn btn-secondary" }, "誤答");
        function setGrade(v) {
          grades[i] = v;
          okBtn.classList.toggle("btn-moss", v === true);
          ngBtn.classList.toggle("btn-moss", v === false);
          finishBtn.disabled = grades.some((g) => g === null);
        }
        okBtn.addEventListener("click", () => setGrade(true));
        ngBtn.addEventListener("click", () => setGrade(false));

        const explanation = [`正答：${Utils.formatAnswerValue(QuestionSystem.stripReorderMarkers(q.answer))}`];
        if (q.note && String(q.note).trim()) explanation.push(`解説：${q.note}`);
        box.appendChild(Utils.el("div", { class: "review-explain-row" }, [
          Utils.el("div", { class: "quiz-prompt" }, q.question),
          Utils.el("div", { class: "review-explain-written" }, `あなたの説明：${written[i]}`),
          Utils.el("div", { class: "review-explain-answer" }, explanation.join("\n")),
          Utils.el("div", { class: "quiz-choice-row" }, [okBtn, ngBtn]),
        ]));
      });
      box.appendChild(finishBtn);
    }
    return box;
  }

  function renderWorksheetReview(entry, ctx) {
    const MIN_LENGTH = 20;
    const box = Utils.el("div", { class: "panel" }, [
      Utils.el("p", {}, `このステージ（${ctx.stage.name}）で学んだことを、自分の言葉で${MIN_LENGTH}文字以上でまとめてください。`),
    ]);
    const textarea = Utils.el("textarea", { class: "review-textarea", rows: "6" });
    const counter = Utils.el("div", { class: "char-counter" }, `0 / ${MIN_LENGTH}`);
    textarea.addEventListener("input", () => {
      counter.textContent = `${textarea.value.length} / ${MIN_LENGTH}`;
    });
    box.appendChild(textarea);
    box.appendChild(counter);

    const submitBtn = Utils.el("button", {
      class: "btn btn-primary btn-block",
      onclick: () => {
        if (textarea.value.trim().length < MIN_LENGTH) {
          Utils.showToast(`あと${MIN_LENGTH - textarea.value.trim().length}文字必要です`, "error");
          return;
        }
        renderSelfGrade();
      },
    }, "書き終えた（自己採点へ）");
    box.appendChild(submitBtn);

    function renderSelfGrade() {
      box.innerHTML = "";
      box.appendChild(Utils.el("p", {}, "自己採点してください（後から変更できます）"));
      const gradeRow = Utils.el("div", { class: "quiz-choice-row" }, [
        Utils.el("button", { class: "btn btn-moss", onclick: () => completeReview(entry.id, true) }, "正答"),
        Utils.el("button", { class: "btn btn-secondary", onclick: () => completeReview(entry.id, false) }, "誤答"),
      ]);
      box.appendChild(gradeRow);
    }

    return box;
  }

  function showReviewFeedbackThenComplete(entry, wasSuccessful, resultRows) {
    const root = document.getElementById("screen-container");
    root.innerHTML = "";
    const wrap = Utils.el("div", { class: "screen screen-inner" });
    wrap.appendChild(Utils.el("h2", {}, wasSuccessful ? "正解！" : "答え合わせ"));
    resultRows.forEach((r) => {
      const row = Utils.el("div", { class: "answer-review-row " + (r.isCorrect ? "is-correct" : "is-wrong") }, [
        Utils.el("span", {}, r.prompt),
        Utils.el("span", { class: "answer-correct-value" }, `正解: ${Utils.formatAnswerValue(r.correctAnswer)}`),
      ]);
      row.addEventListener("click", () => Utils.showAnswerDetailPopup({
        questionId: r.questionId,
        prompt: r.prompt,
        isCorrect: r.isCorrect,
        userAnswer: r.userAnswer,
        correctAnswer: r.correctAnswer,
        note: r.note,
      }));
      wrap.appendChild(row);
    });
    wrap.appendChild(Utils.el("button", {
      class: "btn btn-primary btn-block",
      onclick: () => completeReview(entry.id, wasSuccessful),
    }, "次へ"));
    root.appendChild(wrap);
  }

  function completeReview(entryId, wasSuccessful) {
    const entry = findEntry(entryId);
    if (!entry) return;

    const finalProb = RewardSystem.calcFragmentProbability(entry.genreId, entry.reviewStage, {
      skippedCarry: entry.skippedProbabilityCarry,
      perfectBonus: entry.perfectBonusNext,
    });
    const wonFragment = RewardSystem.rollFragment(entry.genreId, finalProb);
    RewardSystem.grantCompass(REVIEW_COMPLETION_COMPASS);
    // 【追加要望対応】「今日の目標」のカウントを進める（復習クエストも1クエストとして数える）。
    GameState.recordQuestCompletionForDailyGoal();

    GameState.update((state) => {
      const e = state.reviewSchedules.find((x) => x.id === entryId);
      e.status = "done";
      state.reviewHistory.push({
        id: Utils.generateId("hist"), stageId: entry.stageId, genreId: entry.genreId,
        reviewStage: entry.reviewStage, wasSuccessful, wonFragment, date: Utils.todayStr(),
      });

      propagateSkipOrBonus(state, entry, wasSuccessful);
    });

    // 【Phase9】復習カテゴリの称号判定（仕様63章）。
    if (typeof TitleSystem !== "undefined") TitleSystem.checkAndAward({ trigger: "reviewComplete" });

    renderReviewResultScreen(wonFragment, finalProb);
  }

  function propagateSkipOrBonus(state, entry, wasSuccessful) {
    if (!wasSuccessful) return;
    const idx = REVIEW_STAGE_ORDER.indexOf(entry.reviewStage);
    const nextStage = REVIEW_STAGE_ORDER[idx + 1];
    if (!nextStage) return;

    const nextEntry = state.reviewSchedules.find((e) => e.stageId === entry.stageId && e.reviewStage === nextStage);
    if (!nextEntry || nextEntry.status !== "pending") return;

    if (entry.reviewStage === "1day" || entry.reviewStage === "3day") {
      const afterNextStage = REVIEW_STAGE_ORDER[idx + 2];
      const afterNextEntry = afterNextStage
        ? state.reviewSchedules.find((e) => e.stageId === entry.stageId && e.reviewStage === afterNextStage)
        : null;
      if (afterNextEntry) {
        nextEntry.status = "skipped";
        afterNextEntry.skippedProbabilityCarry += RewardSystem.BASE_FRAGMENT_PROB[nextStage];
      }
    } else {
      nextEntry.perfectBonusNext = 10;
    }
  }

  function renderReviewResultScreen(wonFragment, finalProb) {
    const root = document.getElementById("screen-container");
    root.innerHTML = "";
    const wrap = Utils.el("div", { class: "screen screen-inner result-screen" });
    wrap.appendChild(Utils.el("h2", {}, "復習完了"));
    wrap.appendChild(Utils.el("div", { class: "panel reward-panel" + (wonFragment ? " fragment-pop" : "") }, [
      Utils.el("div", { class: "reward-line" }, `🧭 コンパス +${REVIEW_COMPLETION_COMPASS}`),
      Utils.el("div", { class: "reward-line" }, wonFragment
        ? "🧩 設計図の欠片を手に入れた！"
        : `探索したが、今回は欠片は見つからなかった（確率${finalProb.toFixed(1)}%）`),
    ]));
    wrap.appendChild(Utils.el("button", {
      class: "btn btn-moss btn-block",
      onclick: () => Router.navigate("review"),
    }, "知の探究へ戻る"));
    root.appendChild(wrap);
  }

  /* ============================================================
     【追加要望対応】☆フォルダ：3回以上間違えた問題の翌日単問再出題
     ============================================================ */

  function findStarEntry(entryId) {
    return (GameState.getState().starQuestions || []).find((e) => e.id === entryId);
  }

  function renderStarReviewPlayScreen(root, params) {
    const entry = findStarEntry(params.entryId);
    if (!entry) { root.appendChild(Utils.el("p", { class: "empty-state" }, "データが見つかりません")); return; }
    const question = GameState.findQuestionById(entry.questionId);
    if (!question) { root.appendChild(Utils.el("p", { class: "empty-state" }, "問題データが見つかりません")); return; }

    const wrap = Utils.el("div", { class: "screen-inner" });
    wrap.appendChild(Utils.el("h2", {}, "☆ 3回以上間違えた問題"));
    wrap.appendChild(Utils.el("p", { class: "explore-desc" }, "前回までと同じ形式で出題します。正答すると通常の復習の半分の報酬がもらえます。"));

    if (entry.format === "lv1" || entry.format === "lv2" || entry.format === "lv3") {
      const item = QuestionSystem.buildQuestionsForLevel(entry.format, [question])[0];
      wrap.appendChild(QuizSystem.renderQuestionItem(item, (rawAnswer) => {
        const isCorrect = QuizSystem.checkAnswer(item, rawAnswer);
        // 【追加要望対応】Lv1（正誤）はcorrectAnswerが真偽値のため、そのまま渡すと
        // 結果画面で「正答」「誤答」という文言になってしまう。実際の選択肢（answerText）を
        // 優先して渡す（Lv2/Lv3はcorrectAnswerが既に実際の文字列なので値は変わらない）。
        const correctDisplay = item.answerText != null ? item.answerText : item.correctAnswer;
        completeStarReview(entry, isCorrect, item.prompt, correctDisplay, rawAnswer, question.note);
      }));
    } else {
      // "typing"：復習のタイピング形式と同じ、完全一致判定
      const box = Utils.el("div", { class: "panel" }, [
        Utils.el("p", { class: "quiz-prompt" }, question.question),
      ]);
      const input = Utils.el("input", { type: "text", class: "review-typing-input", placeholder: "答えを入力" });
      box.appendChild(input);
      box.appendChild(Utils.el("button", {
        class: "btn btn-primary btn-block",
        onclick: () => {
          // 【追加要望対応】並び替え問題用のグループ化記号"*"はここでも除去して照合する。
          const correctAnswer = QuestionSystem.stripReorderMarkers(question.answer);
          const isCorrect = input.value.trim() === correctAnswer;
          completeStarReview(entry, isCorrect, question.question, correctAnswer, input.value.trim(), question.note);
        },
      }, "採点する"));
      wrap.appendChild(box);
    }

    root.appendChild(wrap);
  }

  function completeStarReview(entry, wasCorrect, prompt, correctAnswer, userAnswer, note) {
    // 【追加要望対応】「今日の目標」のカウントを進める（☆フォルダ復習も1クエストとして数える）。
    GameState.recordQuestCompletionForDailyGoal();
    const root = document.getElementById("screen-container");
    root.innerHTML = "";
    const wrap = Utils.el("div", { class: "screen screen-inner result-screen" });
    wrap.appendChild(Utils.el("h2", {}, wasCorrect ? "正解！" : "不正解…"));

    const row = Utils.el("div", { class: "answer-review-row " + (wasCorrect ? "is-correct" : "is-wrong") }, [
      Utils.el("span", {}, prompt),
      Utils.el("span", { class: "answer-correct-value" }, `正解: ${Utils.formatAnswerValue(correctAnswer)}`),
    ]);
    row.addEventListener("click", () => Utils.showAnswerDetailPopup({
      questionId: entry.questionId, prompt, isCorrect: wasCorrect, userAnswer, correctAnswer, note,
    }));
    wrap.appendChild(row);

    if (wasCorrect) {
      // 【追加要望対応】正答時のみ☆フォルダから外し、誤答回数をリセット。報酬は半分。
      RewardSystem.grantCompass(STAR_REVIEW_COMPASS);
      const halfProb = RewardSystem.BASE_FRAGMENT_PROB["1day"] / 2;
      const wonFragment = RewardSystem.rollFragment(entry.genreId, halfProb);

      GameState.update((state) => {
        const e = state.starQuestions.find((x) => x.id === entry.id);
        if (e) e.status = "done";
        state.questionMistakes[entry.questionId] = 0;
      });

      wrap.appendChild(Utils.el("div", { class: "panel reward-panel" + (wonFragment ? " fragment-pop" : "") }, [
        Utils.el("div", { class: "reward-line" }, `🧭 コンパス +${STAR_REVIEW_COMPASS}（通常の復習の半分）`),
        Utils.el("div", { class: "reward-line" }, wonFragment
          ? "🧩 設計図の欠片を手に入れた！"
          : `探索したが、今回は欠片は見つからなかった（確率${halfProb.toFixed(1)}%）`),
      ]));
    } else {
      // 誤答時：☆フォルダには残したまま、翌日また出題する。
      GameState.update((state) => {
        const e = state.starQuestions.find((x) => x.id === entry.id);
        if (e) e.scheduledDate = Utils.addDays(Utils.todayStr(), 1);
      });
      wrap.appendChild(Utils.el("p", {}, "この問題は☆フォルダに残り、明日また出題されます。"));
    }

    wrap.appendChild(Utils.el("button", {
      class: "btn btn-moss btn-block",
      onclick: () => Router.navigate("review"),
    }, "知の探究へ戻る"));
    root.appendChild(wrap);
  }

  Router.registerScreen("review", renderReviewListScreen);
  Router.registerScreen("reviewPlay", renderReviewPlayScreen);
  Router.registerScreen("starReviewPlay", renderStarReviewPlayScreen);

  return { scheduleInitialReviews, scheduleInitialReviewsFromDate, getCategorizedReviews, getStarQuestionsDue };
})();
