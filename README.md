# 霧晴れの開拓譚（StudyGame）

行動経済学・心理学の知見を取り入れた、ブラウザだけで完結する学習Webゲームです。
Vanilla JavaScript / HTML / CSS のみで実装されており、外部フレームワーク・サーバー・AI APIは使用していません。
データはブラウザ内（IndexedDB。使えない場合はLocalStorage）に保存されます。

## 目次

1. [使い方](#使い方)
2. [ファイル構成](#ファイル構成)
3. [機能とプログラム（ファイル）の対応表](#機能とプログラムファイルの対応表)
4. [画面名（Router）一覧](#画面名router一覧)
5. [スクリプトの読み込み順](#スクリプトの読み込み順)
6. [データの保存場所と主なstateキー](#データの保存場所と主なstateキー)
7. [開発時のルール](#開発時のルール)
8. [音声（BGM）について](#音声bgmについて)
9. [追加判断（今日の目標）](#追加判断)

---

## 使い方

1. `index.html` をブラウザで開く（ローカルサーバー経由推奨。`file://` だと一部ブラウザでIndexedDB等が制限される場合があります）。
2. 初回はバックアップJSONの読み込み、またはそのまま「この端末の保存データで続ける」で開始できます。
3. 1日1回ログインすれば、日付が変わるまで再ログインは不要です。
4. 使い方に迷ったら、待ち受け画面または設定画面いちばん下の「チュートリアル」を押してください（説明する部分以外が暗くなり、ポップアップの案内に沿って、その部分をタップするか「次へ」を押して進めます）。

## ファイル構成

```text
StudyGame/
├ index.html            エントリーポイント（全スクリプト・CSSの読み込み）
├ README.md             このファイル
├ HANDOFF.md            セッションをまたいだ引き継ぎ資料（毎セッション追記。実装の判断・要確認事項はここ）
├ css/                  スタイル（機能ごとに分割）
├ js/                   ロジック（役割ごとにモジュール分割。グローバルのIIFEモジュール）
├ data/                 initialData.json（初期ジャンル・問題）、serihu.json（キャラクターのセリフ。別途配置）
└ assets/               画像・動画・音声（利用者が用意。無くてもアプリは動作）
    ├ img/              ジャンル／キャラクター／建築物／霧などの画像
    ├ video/            open / close / blueprint / gacha 等の演出動画（無ければCSS演出にフォールバック）
    └ audio/            BGM（home / explore / settings / stage の mp3 または m4a）
```

## 機能とプログラムファイルの対応表

### 基盤

| 機能 | ファイル | 内容 |
|---|---|---|
| 起動・ログイン・演出動画 | `js/app.js` | エントリーポイント。1日1回ログイン、`playCutscene`（open/close等の動画再生。動画が無ければCSS演出） |
| 画面遷移・ホーム・探索・設定 | `js/router.js` | `Router.navigate(画面名, params)`。待ち受け／ホーム／探索／設定／過去ステージ再挑戦の各画面もここ。他モジュールは `Router.registerScreen` で自分の画面を登録 |
| 状態管理 | `js/gameState.js` | アプリ全体の状態（state）の唯一の保持場所。保存・読み込み・旧データの補完（`migrateIfNeeded`）・整理／指定削除・☆フォルダ・今日の目標など |
| 保存（IndexedDB／LocalStorage） | `js/storage.js` | IndexedDB優先、使えなければLocalStorageへ自動フォールバック |
| バックアップJSON | `js/importExport.js` | 全データのJSON書き出し・読み込み |
| 汎用関数 | `js/utils.js` | DOM生成 `Utils.el`、日付、ID生成、トースト、正答の詳細ポップアップなど |
| 画像アップロード | `js/assetManager.js` | ジャンル背景・キャラクター・建築物画像の保存（GitHub Contents API連携 or ブラウザ内保存） |
| BGM | `js/bgmSystem.js` | 画面ごとのBGM（home／explore／settings／stage）。ディクテーション音源の再生中はstageを停止 |

### 学習（未知の霧）

| 機能 | ファイル | 内容 |
|---|---|---|
| 問題の組み立て | `js/questionSystem.js` | 生の問題データから Lv1（正誤）・Lv2（四択）・Lv3（並び替え）の出題形式を作る |
| 出題・採点 | `js/quizSystem.js` | 1クエスト（1ステージ内の1レベル）の出題〜採点。画面 `quiz` |
| Perfect／Clear／Fail・報酬 | `js/resultSystem.js` | 結果判定、コンパス・設計図欠片・復習スケジュール生成の呼び出し |
| チャレンジステージ | `js/challengeSystem.js` | 5ステージ／10ステージごとの特別ステージ（下記参照） |
| CSV入出力 | `js/csvManager.js` | 問題データのCSVインポート（検証つき）・エクスポート。列: `id,genre,question_set,stage,question,answer,antonym,synonyms,unrelated,note,generate_question` |

#### チャレンジステージ（`js/challengeSystem.js`）

- 道（問題セット）の中で5ステージ（および10ステージ）をすべてクリアすると解放され、その範囲の全問題が一気に出題されます。
- Lv1／Lv2／Lv3の3種類。報酬は通常クエストの 5倍／7倍／10倍（各レベル初回クリアのみ）。
- 連続3問、または合計10問まちがえると中断し、「まちがえた問題だけを Lv1→Lv2→Lv3 で解き直して再挑戦」か「今回は諦める」を選べます。諦めると翌日、「知の探究」の🏆欄から再挑戦できます。
- 入口：ステージ地図（`areaMap`）ヘッダーの「🏆 チャレンジ」ボタン、および該当ステージ図形の🏆バッジ。
- 保存先：`state.challengeProgress`（クリア状況）、`state.challengeRetries`（翌日再挑戦の予約）。

### 復習（知の探究）— `js/reviewSystem.js`

復習は新規学習の1日後・3日後・1週間後・2週間後・1か月後の5回です。

| 回 | タイミング | 形式 |
|---|---|---|
| 1回目 | 1日後 | タイピング（答えの頭文字がヒントとして表示される） |
| 2回目 | 3日後 | 四択（学習のLv2と同じ） |
| 3回目 | 1週間後 | 用語ごとに説明文を書き、解説（補足）を見て自己採点 |
| 4回目 | 2週間後 | 並び替え（学習のLv3と同じ） |
| 5回目 | 1か月後 | この範囲の学習を通して学んだことの振り返り（文字数入力→自己採点） |

- 復習の期限切れは「未復習」に移動（アコーディオン表示、残りクエスト数で表示）。
- 3回以上まちがえた問題は☆フォルダに入り、翌日に単問で再出題されます（`starQuestions`）。
- Perfectによる復習スキップ・確率統合・+10%補正は `reviewSystem.js` の `propagateSkipOrBonus` と `rewardSystem.js`。

### 報酬・世界

| 機能 | ファイル | 内容 |
|---|---|---|
| コンパス・設計図欠片の確率 | `js/rewardSystem.js` | 固定報酬、連続ログインボーナス、欠片確率（基本＋スキップ統合＋Perfect＋ハズレ救済） |
| ガチャ・キャラクター一覧 | `js/gachaSystem.js` | 月内ログイン回数による当たり確率、当たり／外れ、画面 `gacha`・`characters`。css: `css/gacha.css` |
| キャラクター | `js/characterSystem.js` | 欠片（10個で完成）、復元率、建築物への配置、仲間の誘致 |
| キャラクターのセリフ | `js/characterVoiceSystem.js` | 問題画面下部のキャラクター表示。セリフは `data/serihu.json`（事前登録のみ） |
| 建築 | `js/buildingSystem.js` | 設計図9分割→完成、グリッド配置、名前変更、拡張（Lv1〜5） |
| 地図・霧 | `js/mapSystem.js` | 画面 `fogStageSelect`（エリア）／`questionSetSelect`（道）／`areaMap`（ステージ地図）。パン・ズーム、ステージ図形（○△□☆）、🏆チャレンジ入口 |
| 霧の濃さ計算 | `js/fogSystem.js` | エリア霧・ステージ霧の不透明度（計算のみ） |
| 称号 | `js/titleSystem.js` | 称号の判定・付与、独自称号の条件設定。画面 `titles`。css: `css/title.css` |
| 熱狂／習慣段階 | `js/worldPhaseSystem.js` | 熱狂段階の終了判定と、ホーム画面の重点切り替え |

### 霧晴れの開拓日誌（任意機能）

| 機能 | ファイル | 内容 |
|---|---|---|
| 日記・ハブ画面 | `js/diarySystem.js` | 画面 `journal`（日誌ハブ。ガチャ解放カードは一番下）／`diaryEntry`／`diaryHistory`。前日分の記録でガチャ解放、過去日記（🧭5個または🎫） |
| 読書記録 | `js/readingSystem.js` | 画面 `books`／`bookDetail`。要約・抽象⇄具体・批判的読書・検索。一冊分でチケット獲得 |
| 音読ディクテーション | `js/dictationSystem.js` | 下記参照 |
| フォルダ（共通） | `js/folderList.js` | 音読ディクテーション・読書記録で共通のフォルダ（アコーディオン、ドラッグ移動）。css: `css/folders.css` |
| ZIP読み書き | `js/zipUtil.js` | ディクテーション音源のZIPバックアップ用（依存ライブラリなし） |

#### 音読ディクテーション（`js/dictationSystem.js`）

画面の流れ：**音ディクTop**（`dictationList`）＞ **教材の編集**（`dictationDetail`）＞ **音読**（`dictationListen`）／**ディクテーション**（`dictationPractice`）

- どの画面も、左上「← 戻る」＝一つ前の画面、右上「閉じる」＝霧晴れの開拓日誌、中央＝パンくずリスト（リンクとして押せます）。
- 「＋ 新しい教材を追加」：教材名・音読用テキスト・音源のアップロードを1つのポップアップで入力。
- 教材の編集画面のヘッダー2行目：教材名（タップで、教材名・テキスト・音源を編集するポップアップ）／「音読」／「dictation」／「保存」（全文の開始・終了時間を一括保存）。
- 各文の「編集」ボタン：文章の直接編集・文の削除のポップアップ。
- 報酬：「音読」を最後まで聞く＝🧭5個、「ディクテーション」を最後まで解く＝🧭5個（全問正解で🧭20個）。同じ教材・同じ種類は1日1回まで（`REWARD_ONCE_PER_DAY`）。

### チュートリアル — `js/tutorialSystem.js`

説明する部分以外を暗転（上下左右の暗幕）し、ポップアップで説明します。説明中の部分をタップするか、ポップアップの「次へ」で進みます。いつでも「スキップ」できます。

## 画面名（Router）一覧

| 画面名 | 定義ファイル | 内容 |
|---|---|---|
| `title` / `home` / `explore` / `settings` / `retryStage` | `router.js` | 待ち受け／ホーム／探索／設定／過去ステージ再挑戦 |
| `fogStageSelect` / `questionSetSelect` / `areaMap` | `mapSystem.js` | エリア／道／ステージ地図 |
| `quiz` | `quizSystem.js` | 新規学習の出題 |
| `challengeQuiz` / `challengeInterrupt` / `challengeRemedial` / `challengeResult` | `challengeSystem.js` | チャレンジの出題／中断／解き直し／結果 |
| `review` / `reviewPlay` / `starReviewPlay` | `reviewSystem.js` | 知の探究（一覧）／復習の出題／☆フォルダの出題 |
| `gacha` / `characters` | `gachaSystem.js` | ガチャ／キャラクター一覧 |
| `titles` | `titleSystem.js` | 称号一覧 |
| `journal` / `diaryEntry` / `diaryHistory` | `diarySystem.js` | 日誌ハブ／日記入力／日記履歴 |
| `books` / `bookDetail` | `readingSystem.js` | 読書記録一覧／詳細 |
| `dictationList` / `dictationDetail` / `dictationListen` / `dictationPractice` | `dictationSystem.js` | 音ディクTop／教材の編集／音読／ディクテーション |

## スクリプトの読み込み順

`index.html` の `<script>` の順序が依存関係です（詳細はindex.html内のコメント）。
基盤（utils → storage → gameState）→ 報酬・問題 → importExport/csvManager/tutorialSystem → **router** → bgm → quiz → fog/building/character/title → map → gacha → zip/folder → diary/reading/dictation → result/review/**challenge** → worldPhase → **app（必ず最後）**。
新しい機能は、新規ファイルとして作り、`index.html` に追加して `Router.registerScreen` で画面を登録します。

## データの保存場所と主なstateキー

保存は `storage.js`（IndexedDB優先）。1つの `state` オブジェクトに全データが入り、`GameState.update(fn)` で変更すると自動保存されます。
バックアップJSONは `state` 全体です（音源・画像はdataURLとして含まれるため、大きくなる場合はZIPバックアップを併用）。

| キー | 内容 |
|---|---|
| `genres`（→ `questionSets`／`quests`＝ステージ → `questions`） | エリア→道→ステージ→問題 |
| `stageProgress` | ステージごとのLv1〜3の進捗・結果 |
| `reviewSchedules` / `reviewHistory` | 復習の予定・履歴 |
| `starQuestions` / `questionMistakes` | ☆フォルダ・問題ごとの誤答回数 |
| `challengeProgress` / `challengeRetries` | チャレンジのクリア状況／翌日再挑戦の予約 |
| `user`（コンパス等）／`blueprints`／`buildings`／`characters` | 報酬・世界 |
| `gacha` | 月内ログイン回数など |
| `diary` / `diaryTickets` / `books` | 日記・過去日記チケット・読書記録 |
| `dictationSets` / `dictationFolders` / `dictationRewards` | 音読ディクテーションの教材（音源はdataURL）・フォルダ・報酬受取記録 |
| `dailyGoal` | 今日の目標 |
| `map` | 道（問題セット）ごとのステージ配置 |

## 開発時のルール

- 巨大な1ファイルにしない。機能ごとにファイルを分ける。
- UI上の名称を変えても、内部の変数名・関数名・CSV列名は変えない（例：「問題セット」→画面上は「道」）。
- JSファイルは `node --check js/ファイル名.js` で構文確認、CSSは波括弧の対応を確認する。
- ブラウザでの動作確認はサンドボックスでは行えないため、実機での確認事項は `HANDOFF.md` に毎回記載する。
- 仕様の判断を行った場合は `HANDOFF.md` の該当セッションの節に「判断が必要な点」として書く。

---

## 音声（BGM）について

`assets/audio/` フォルダに以下のファイルを置くと、画面ごとにBGMが流れます（無くても動作します）。

```
assets/audio/home.mp3      … ホーム画面
assets/audio/explore.mp3   … 探索画面
assets/audio/settings.mp3  … 設定画面
assets/audio/stage.mp3     … ステージ画面（地図）＋ 問題を解いている間
```

---

## 追加判断

マスター仕様書80〜81章「現状のサイトでより行動経済学と心理学を考慮した学習を行うために追加で必要だと考えられる機能」への対応として、以下の機能をClaudeの判断で追加しました。仕様に明示されていない部分のため、ここに明記します。

### 「今日の目標」機能（コミットメント・デバイス／実行意図）

**追加した機能**

ホーム画面に「今日の目標」ボックスを追加しました。

- その日まだ目標を決めていない場合、「1問」「3問」「5問」のいずれかをワンタップで選ぶだけの簡単な宣言UIを表示します。
- 選んだ後は、新規学習・復習を問わずクエストを1つ完了するたびに進捗（`◯ / 目標`）が進みます。
- 目標に達すると「達成しました！」という肯定的な表示に変わります。
- 日付が変わると自動的に未設定へ戻り、また新しく決め直します。

**採用した行動経済学・心理学的根拠**

- **コミットメント・デバイス**：小さくても「自分で決めて宣言する」行為自体が、後の行動を後押しする（行動経済学における実行のハードルを下げる代表的な手法）。
- **実行意図（if-thenプランニング）の簡易版**：「今日は何問やるか」を先に決めておくことで、迷いなく行動に移しやすくする。
- **ゴール勾配効果との併用**：「あと◯クエスト」という表示は、既存の設計図・ステージ進捗の表示パターンと統一し、認知負荷を増やさないようにした。
- **損失回避への配慮**：目標未達成でも、コンパスや設計図・建築物・キャラクター等、何かを失うことは一切ない設計にした。目標はあくまで前向きな目安であり、罰にはしていない（仕様81章「休んだユーザーを強く罰しない」「報酬ゼロで失敗を強調しない」との整合を優先した）。

**実装箇所**

- `js/gameState.js`：`state.dailyGoal { date, target, completed }` を追加。`setDailyGoal` / `getDailyGoal` / `recordQuestCompletionForDailyGoal` を実装。
- `js/resultSystem.js`（新規学習クエスト成功時）、`js/reviewSystem.js`の`completeReview` / `completeStarReview`（復習クエスト完了時）から、クエスト完了のたびに`recordQuestCompletionForDailyGoal()`を呼び出す。
- `js/router.js`の`renderHomeScreen`に`renderDailyGoalBox()`を追加。

**Saito様にご確認いただきたい点**

- 目標の選択肢を「1 / 3 / 5問」の3択で固定しました。人数やペースに応じて選択肢を増やす／数値を変えることは容易ですが、まずは選択肢を絞って認知負荷を下げる方針（仕様70章）を優先しました。
- 「1クエスト」の単位は、新規学習のLv1〜3各1回、復習の各形式1回、☆フォルダ復習1回をすべて等しく「1」としてカウントしています。難易度差の重み付けは行っていません。
