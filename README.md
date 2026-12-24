# sodatsu（育つ）

GitHub のリポジトリの育ち方を分析して、レポートを書き出すツール。PR・CI・リリースを読み、数字と「変わった所」を、開けばすぐ見られる HTML にする。

- 1 つのリポジトリでも、複数をまとめてでも使える。
- 自分の計測やパネルを、プラグインとして同じ画面に埋め込める。
- 書き出すところまでを受け持つ。どこで配るかは、使う人が決める。

_sodatsu analyses how your GitHub repositories are developed and writes the report as static files. The report is in Japanese only for now._

> まだ npm に出していない。npm に `sodatsu` という名前のものがあっても、このツールではない。入れ方は下のとおり、手元で固めて入れる。

## 使い方

Node 22.18 以上か Bun で動く。GitHub は `gh` で読む。`gh` が無ければ、`GH_TOKEN` か `GITHUB_TOKEN` を使う。

このリポジトリで固めて、使う側のプロジェクトに入れる。

```sh
bun install && npm pack   # このリポジトリで。sodatsu-0.0.0.tgz ができる
npm install -D ./sodatsu-0.0.0.tgz   # 使う側のプロジェクトに置いて
npx --no-install sodatsu build --repo acme/web
```

`--no-install` は、入れ忘れていたときに、npm の同じ名前のものを取りに行かないように付ける。

`sodatsu-report/` に次のものができる。

| ファイル | 中身 |
| --- | --- |
| `index.html` | レポート。サーバーは要らない。JavaScript を切っていても、指標の一覧は読める。複数のリポジトリなら、まとめのページ |
| `<owner>--<name>.html` | リポジトリごとのページ（複数のとき） |
| `report.md` | 同じ数字の文章。CI の Summary やチャットに貼る |
| `digest.txt` | 変わった所だけの、短い知らせの文面。[知らせる](#知らせる) |
| `summary.json` | 同じ数字の JSON |

閉じた PR、終わった CI のジョブ、コミットが変えたファイルの名前は `.sodatsu-cache/` に控えて、次からは読み直さない。このフォルダと `sodatsu-report/`・`sodatsu-data/` は `.gitignore` に入れる。

## 知らせる

sodatsu は、知らせの文面を `digest.txt` に書くところまでをする。どこへも送らない。中身は、悪くなった数字、目立つ数字、良くなった数字の順で、比べるだけの数が無いものは載せない。目標（`goals`）を書いていれば、越えている PR の番号も載る。

```js
digest: { url: 'https://example.com/report/', most: 5 }, // レポートの場所と、載せる数の上限（省くと 8）
```

送るところは、使う側のワークフローに書く。Slack の Incoming Webhook なら、たとえば次のようになる（この例は Slack へ送って試していない）。`&`・`<`・`>` を置き換えるのは、文面から全員への呼びかけやリンクが作られないようにするため。

```yaml
- run: |
    jq -Rs '{text: (gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;"))}' sodatsu-report/digest.txt |
      curl --fail --silent --show-error -H 'Content-Type: application/json' -d @- "$SLACK_WEBHOOK_URL"
  env:
    SLACK_WEBHOOK_URL: ${{ secrets.SLACK_WEBHOOK_URL }}
```

`internal` のレポートの文面には、非公開リポジトリの名前や数字が入る。送り先は、それを見てよい所にする。

## データだけを取る

レポートを作らずに、GitHub から取ったものをそのまま書き出せる。表計算やほかのツールで、自分の見方で数えるときに使う。

```sh
npx --no-install sodatsu data --repo acme/web
```

`sodatsu-data/<owner>--<name>/` に、種類ごとの JSON Lines（1 行に 1 件）と `manifest.json` ができる。時刻は ISO 8601 の UTC。

| ファイル | 中身 |
| --- | --- |
| `pulls.jsonl` | PR。題名、本文、出した人、ラベル、マイルストーン、担当、頼んだレビュアー、ブランチ、フォークからか、変更した行、コミット、ファイル、マージした人、AI の作業の記録 |
| `runs.jsonl` | CI の実行。きっかけの種類は問わない。`pull` は、結び付いた PR の番号。決まらなければ `null`。`pullBy` は、結んだ手がかりで、コミットなら `sha`、ブランチなら `branch` |
| `attempts.jsonl` | CI をやり直す前の回の結果 |
| `jobs.jsonl` | CI のジョブ。待ち、時間、落ちた手順、ランナーのラベル |
| `commits.jsonl` | 既定ブランチのコミット |
| `commitFiles.jsonl` | そのコミットごとの、変えたファイルと行数 |
| `issues.jsonl`・`milestones.jsonl`・`labels.jsonl` | Issue、マイルストーン、ラベル |
| `events.jsonl` | Issue と PR に起きたこと。ラベルを付けた、レビューできる状態にした、担当を変えたなどを、誰がいつしたか |
| `comments.jsonl` | コメントの、書いた人と時刻。本文は入らない |
| `reviews.jsonl` | レビューの、書いた人、結果、見たコミット |
| `releases.jsonl` | 出したリリース |
| `deployments.jsonl` | GitHub のデプロイの、環境と結果 |

- **省くと読まないもの**: `jobs` と `commitFiles` は、CI の 1 回、コミット 1 つごとに API を呼ぶ。`--with jobs,commitFiles` で読む。要らないものは `--without events,comments` のように外す。
- **欠けたとき**: 取れなかったものと訳を、`manifest.json` の `gaps` に書く。`kind` は、`setting`（設定で絞った）、`limit`（GitHub か設定の上限で切れた）、`failed`（読めなかった）の 3 つ。`rows` が 0 なら、読んだうえで 1 件も無い。`null` なら読めていないので、ファイルも無い。`limit` か `failed` があれば `complete` は `false` になり、終了コードは 1。
- **API の回数が尽きたとき**: そこまでに書けたものを残して止まり、いつ戻るかを伝える。同じコマンドをもう一度動かすと、控えたものは読み直さずに続ける。`--wait` を付けると、戻るまで待って続ける。`build` でも使える。
- **公開しない**: 人の名前、PR の題名と本文、コミットの文が入る。非公開リポジトリは `--internal` を付けないと書き出さない。

GitHub の REST から取れないものもある。

- 大きなリポジトリの、古いコメントと、古い「起きたこと」。GitHub は、新しい方から 3 万件までしか返さない。CI の実行などは、これより先も読める。
- 250 個を超える PR のコミットと、3,000 個を超えるファイル。切れた PR の数を `gaps` に書く。
- 画面だけで Issue に結んだ PR の、相手の番号。結んだことは `events` の `connected` で分かる。本文に `Closes #12` と書いたものは、本文から分かる。
- マージに要る検査の一覧。読むには管理者の権限が要るので、取っていない。
- 保存の期限が過ぎて消えた CI の実行と、消された PR のブランチの古いコミット。

## 設定

`sodatsu.config.ts`（`.mjs`、`.js` でもよい）を置く。

```ts
import { defineConfig, standard } from 'sodatsu';

export default defineConfig({
  audience: 'internal',
  tz: 9,
  repos: [
    { repo: 'acme/web', ci: 'ci.yml', humanMergeLabel: 'release' },
    'acme/api',
  ],
  plugins: standard({ without: ['outcome'] }),
});
```

| 名前 | 中身 |
| --- | --- |
| `audience` | 誰に見せるか。`'public'`（省いたとき）か `'internal'`。下の「公開するとき」 |
| `repos` | 見るリポジトリ。`owner/name` か、下の表の設定 |
| `plugins` | 出す指標。省くと `standard()`。下の「指標を選ぶ」 |
| `publish` | 公開のレポートに出してよい、自作のプラグインの名前 |
| `tz` | 時刻を書くときの、UTC からのずれ（時間）。省くと 0 |
| `since` | この日（`YYYY-MM-DD`）より後だけを見る |
| `maxPulls` | 読む PR の上限。リポジトリごとに、新しい方から。省くと 5000 |
| `maxRows` | PR 以外の一覧（CI の実行、コメントなど）の、種類ごとの上限。新しい方から。省くと 20000 |
| `bucket` | グラフの区切り。`'hour'`・`'day'`・`'week'`。省くと、期間が 7 日までは時間、120 日までは日、その先は週 |
| `digest` | `digest.txt` に書くレポートの場所と、載せる数の上限。[知らせる](#知らせる) |

リポジトリごとの設定:

| 名前 | 中身 |
| --- | --- |
| `repo` | `owner/name` |
| `ci` | 検査のワークフローのファイル名。省くと、全部のワークフローを数える |
| `humanMergeLabel` | 人がマージすると決めている PR のラベル。省くと、マージしたのがボットかどうかで分ける。AI が人のアカウントでマージしているなら、ラベルを決めないと人に数えられる |
| `clone` | 手元のクローン。チェックアウトしている版の行数と、すぐ書き直された行を数える。後のほうは履歴が全部要り、履歴が長いと時間がかかる |
| `npm` | ダウンロード数を足すパッケージ |
| `categories` | ファイルの分け方。上から順に当てる。既定は `defaultCategories` |
| `deploys` | 何をデプロイとみなすか。`'releases'`（省いたとき）、`{ environment: 'production' }`（GitHub のデプロイ）、`{ workflow: 'deploy.yml' }`（ワークフローが通った回） |
| `incident` | 本番の障害に付けるラベル。Issue でも、直した PR でもよい。省くと、失敗率と復旧は CI で代わりにする |
| `workHours` | 働く時間。`{ from: 9, to: 18 }` と書くと、サイクルタイム、レビュー、目標の時間を、月曜から金曜のその間だけで数える。`days: [0, 6]` のように曜日を選べる（0 が日曜）。時刻は `tz` に合わせ、祝日は除かない。人が働いた時間は測らない。公開のレポートには、何時から何時かを書かない |
| `goals` | チームで決めた目標。`{ reviewHours: 4, cycleHours: 24, lines: 400, reviewed: true, openPulls: 10 }` のうち、書いたものだけを、どれだけ守れたか出す。省くと出ない |
| `investments` | 何のための PR かの分け方。`[{ name: '新機能', labels: ['feature'] }, { name: '障害対応', title: /hotfix/i }]` のように書き、上から順に当てる。7 つまで。当たらないものは「その他」。省くと、題名の観点で分ける |
| `points` | 見積もりのラベルを読む正規表現。1 つ目の括弧が数。省くと `points: 3`・`SP 3`・`estimate/3` などを読む |
| `requests` | Issue でないもの（チャットなど）が頼みごとのとき、PR の本文から id を取る正規表現と、id ごとの始まりの時刻 |

## 指標を選ぶ

```ts
plugins: standard({
  with: ['collisions', 'ai-models'], // 最初は出さないものを足す。'all' なら全部
  without: ['outcome'],              // 外す
  labels: { 種類: { bug: '直し', enhancement: '機能' } }, // ラベルごとの表の分け方
}),
```

設定が無くても、`sodatsu build --repo acme/web --with collisions --without outcome` で選べる。

| 名前 | 見るもの | 最初から |
| --- | --- | --- |
| `goals` | 設定の `goals` に書いた目標を、どれだけ守れたか | 目標を書けば出す |
| `output` | マージした PR、行数、リリースの数 | 出す |
| `velocity` | 速さの推移と、何に力を配っているか | 出す |
| `cycle-time` | 最初のコミットから入るまでの時間と、その段階 | 出す |
| `review` | レビューの回り方 | 出す |
| `delivery` | デリバリーの 5 指標（DORA） | 出す |
| `release-contents` | リリースごとの中身と間隔、直後の直し | 出す |
| `rework` | 直しの割合、CI が落ちた割合、赤かった区間 | 出す |
| `ci-falls` | CI がどこで落ちて、何をして通ったか | 出す |
| `ci-time` | CI とジョブの時間 | 出す |
| `agent-pulls` | 一発で通った割合、マージされた割合 | 出す |
| `open-pulls` | 溜まっている PR の推移と、積み重なり | 出す |
| `stalls` | 入るまでに何に時間を使ったか、マージが止まっていた所 | 出す |
| `branches` | 入ったのに残っているブランチと、止まっているブランチの数 | 足すと出る |
| `code-changes` | コミットの数、種類ごとの行、すぐ書き直された行と、古い行の書き直し | 出す |
| `size` | リポジトリの行数と、PR の重さ | 出す |
| `requests` | 頼まれてから入るまで | 出す |
| `issues` | Issue が直るまで、開き直し、マイルストーンの進みと見込み | 出す |
| `people` | 人と AI の、マージとコミットの数 | 出す |
| `ai-work` | AI の作業時間とツール | 出す |
| `outcome` | スター、ダウンロード、外からの Issue | 出す |
| `collisions` | 同時に開いている PR の数と一発の割合、一緒に触られやすいファイル | 出さない。混んだせいで落ちた、と読まれやすい |
| `labels` | ラベルごとの行数、待ち、一発の割合 | 出さない。ラベルを付ける決まりがあるときだけ役に立つ |
| `authors` | PR を出した人ごとの待ち | 出さない。人の名前が出る |
| `ai-models` | AI のモデルごとの一発の割合と時間 | 出さない。任せた仕事が違うのに、モデルの良し悪しと読まれやすい |

「出す」ものも、使っていないもの（Issue、リリースなど）は、節ごと出ない。`narrowed(output, '直し', (pr) => pr.labels.includes('bug'))` のように書くと、条件に合う PR だけで動かした指標を足せる。全部を出した設定の例は [`examples/all.config.ts`](examples/all.config.ts)。

## 見せ方

リポジトリのページは、同じ数字を 5 つの見せ方で開ける。

| 名前 | 見せ方 | 公開のレポート |
| --- | --- | --- |
| `digest` | めくる。変わったことを、分類ごとに 1 枚ずつ | 出る |
| `board` | 組む。見たい数字だけを自分で並べる | 出る |
| `timeline` | たどる。いつ何が入り、いつ壊れていたか | 出ない |
| `explore` | さがす。PR を絞り込む、散らばりを見る | 出ない |
| `report` | 全部。指標を上から順に並べた、1 枚のレポート | 出る |

「たどる」と「さがす」は PR の題名と時刻を使うので、`audience: 'internal'` のときだけ出る。公開のレポートのファイルには、期間ごとに数え終えた数字だけを入れる。

`view` で変えられる。

```ts
export default defineConfig({
  repos: ['acme/web'],
  view: {
    pages: ['board', 'report'],   // 出す見せ方と順番。最初のものが最初の画面
    goals: { ciTime: 5 },          // PR の CI が 5 分を越えたら印を付ける
    panels: ['firstPass', { id: 'ciTime:chart', width: 2 }, { id: 'report:ci-falls', width: 4 }],
  },
});
```

| 名前 | 中身 |
| --- | --- |
| `pages` | 出す見せ方と、その順番。省くと出せるもの全部 |
| `role` | 見る人の立場。`'solo'`（1 人で AI と作る）・`'team'`（小さなチーム）・`'oss'`（オープンソースを保守する）・`'ci'`（品質と CI を見る）。「めくる」で先に出る分類と、「組む」の最初の形が変わる。数字は変わらない。省くと、どこにも寄せない。画面の「見る人に合わせる」でも選べる |
| `hours` | 開いたときの「直近」の長さ（時間）。同じ長さの、その前と比べる |
| `limits` | どれだけ動いたら「変わった」とするか。`points`（割合の差）、`ratio`（何倍か）、`count`（比べるのに要る数） |
| `goals` | 「組む」の数字に引く線。越えたら（割合は下回ったら）印を付ける。例: `{ firstPass: 80, ciTime: 5 }`。PR ごとに守れたかを数える、リポジトリの設定の `goals` とは別 |
| `panels` | 「組む」に並べるもの。数字は `firstPass` のように、その動きは `firstPass:chart` のように書く。`report:<プラグインの名前>` で、自作も含めてプラグインの節をそのまま置ける。`width` と `height` は 1〜4 |

`view: { pages: ['report'] }` にすると、指標の一覧だけの、切り替えの無いページになる。

「組む」で変えた並びは、開いている端末にだけ残る。ほかの人にも同じ形で見せるときは、画面の「設定ファイル」から書き出して `view` に貼る。

## プラグイン

標準の指標も、同じ形で書いてある（`src/plugins/`）。

```ts
import { definePlugin, median } from 'sodatsu';
import { ZapIcon } from 'sodatsu/icons';

const HOUR = 3_600_000;

export const urgentFixes = definePlugin({
  name: 'urgent-fixes',
  title: '急ぎの直し',
  icon: ZapIcon,           // 見出しと、パネルを選ぶ一覧に付く。省ける
  group: 'CI と品質',      // パネルを選ぶときの分類。自分の言葉でもよい。省ける

  // リポジトリごとに 1 回呼ばれる。返した値が、下に渡る
  async collect({ repo }) {
    const pulls = await repo.pulls();
    return pulls
      .filter((pr) => pr.labels.includes('urgent'))
      .flatMap((pr) => (pr.merged === null ? [] : [(pr.merged - pr.created) / HOUR]));
  },

  // リポジトリのページ
  panels: (hours) => [
    { type: 'stat', label: '入るまで', value: median(hours), unit: '時間' },
  ],

  // まとめのページ（リポジトリが 2 つ以上のとき）。省ける
  overview: (all) => [
    {
      type: 'table',
      title: '入るまで',
      head: ['リポジトリ', '中央値（時間）', 'PR'],
      rows: all.map(({ repo, data }) => [repo, median(data), data.length]),
    },
  ],
});
```

設定の `plugins: [...standard(), urgentFixes]` に足すと出る。

- **読めるもの**: `repo.pulls()`・`mainRuns()`・`pullRuns()`・`runsByPull()`・`jobs(runs)`・`firstTries(runs)`・`commitFiles(shas)`・`checks()`・`releases()`・`issues()`・`commits()` など。何度呼んでも、同じものは 1 回しか GitHub から読まない。人の名前やレビュー、コメント、デプロイなど、「データだけを取る」の表にあるものは、`repo.data.reviews()` のように同じ名前で読める。取れなかったものは `repo.data.coverage()` で分かる。ほかの REST は `repo.api('contributors')` のように読む。`collect` は普通の関数なので、ほかのサービスや手元のファイルを読んでもよい。
- **パネル**: `stat`（数字）、`line`（折れ線）、`bars`（棒）、`stacked`（積み上げの棒）、`table`（表）、`text`（文）、`html`（Preact の部品）。`html` は作るときに HTML になり、ブラウザーでは動かない。`summary.json` には題名だけ、`report.md` には何も出ない。
- **見た目をそろえる**: アイコンは `sodatsu/icons`、`html` のパネルを組む部品と `h` は `sodatsu/ui` から読む。中身は [Soroe](https://github.com/aozame-io/soroe) の `@soroe/icons` と `@soroe/ui` で、レポートと同じ版になる。
- **変わった所**: `findings` で文を足せる。`changes()` を使うと、標準と同じ規則で比べる。
- **落ちたとき**: その節に「取れなかった」と出し、残りは作る。訳はログに書き、終了コードを 1 にする。

## 公開するとき

`audience` を省くと、公開してよいものだけのレポートになる。

- **非公開リポジトリが 1 つでもあると、書き出さずに止まる。** 公開リポジトリでは CI のログも見えるので、名前は書かず「`repos` の 2 番目」と伝える。
- **自作のプラグインは、`publish` に名前を書いたものだけを出す。** 出さなかったものの名前はログに書く。
- **標準の指標は、PR の題名、ブランチの名前、人の名前を書かない。** `requests` で渡した時刻も書かない。人の名前が出る `authors` は、付いてくるものでも、`publish` に書かないと出ない。ファイルの名前（`collisions`）、ラベル、マイルストーンとリリースの名前は書く。

`'internal'` は、内側の人だけが見る場所に置くレポート用。上の 2 つの止めが外れる。

防げないこともある。`publish` に書いたプラグインが内側の情報をパネルに書けば、そのまま出る。プラグインは普通のプログラムとして動き、環境変数のトークンも読める。よその人のプラグインは中身を見てから入れ、トークンは読み取りだけにする。非公開リポジトリの名前を書いた設定ファイルも、公開リポジトリに置かない。

## CI で作る

```yaml
permissions:
  contents: read
  pull-requests: read
  actions: read
  issues: read
  deployments: read # `sodatsu data`、設定の deploys の environment、repo.data.deployments() を使うとき
steps:
  - uses: actions/checkout@v7
  - uses: actions/setup-node@v6
    with:
      node-version: 24
  - run: npm ci # sodatsu-0.0.0.tgz をリポジトリに置き、devDependencies に入れておく
  - uses: actions/cache/restore@v6
    with:
      path: .sodatsu-cache
      key: sodatsu-${{ github.run_id }}
      restore-keys: sodatsu-
  - run: npx --no-install sodatsu build --clone . --out sodatsu-report
    env:
      GH_TOKEN: ${{ github.token }}
  - uses: actions/cache/save@v6
    if: always()
    with:
      path: .sodatsu-cache
      key: sodatsu-${{ github.run_id }}
```

- できたフォルダの配り方は自由。GitHub Pages に出すなら `actions/upload-pages-artifact` に渡す。Pages は、GitHub Enterprise Cloud の組織で限っているのでなければ、誰でも見られる。
- 閉じた PR 1 本につき、最初の 1 回だけ API を 4 回呼ぶ。うち 1 回はレビューで、`standard({ without: ['cycle-time', 'review'] })` で外せる。CI のジョブは、1 つのリポジトリで初回に 100 回まで呼ぶ。Issue を使っていれば、起きたことの一覧を 100 件につき 1 回、`maxRows` まで読む（`without: ['issues']` で外せる）。そのほかに、落ちた回を 150 回まで調べ、1 回につき 1〜2 回と、直したコミット 1 つにつき 1 回呼ぶ（`standard({ without: ['ci-falls'] })` で外せる）。`github.token` は 1 時間に 1,000 回までなので、PR が多いと初回は途中で止まることがある。控えが残っていれば、次の回は続きから読む。
- `github.token` では、ほかの非公開リポジトリを読めない。まとめて見るときは、対象の Contents・Pull requests・Actions・Issues を読める GitHub App のトークンか、fine-grained PAT を `GH_TOKEN` に渡す。

## 数え方

- **直近とその前**: グラフの区切りが時間なら 24 時間、日なら 7 日、週なら 28 日。同じ長さの、その前と比べる。
- **変わった所**: 割合は 10 ポイント以上、時間や行数は 1.5 倍以上（CI の時間は 1.25 倍以上）変わったものだけを文にする。どちらかの数が 10 に届かなければ「数が足りない」と書く。言うのは変化までで、原因は書かない。
- **まとめのページの「全体」**: 元の PR や CI を合わせて計算し直す。リポジトリごとの中央値の平均ではない。PR の 8 割以上が 1 つのリポジトリに寄っていれば、そう書く。
- **少ない数**: まとめの表では、数えた数が 10 に届かない割合や中央値に、「33.3（3）」のように数を添える。
- **PR の観点**: 題名の先頭の絵文字（gitmoji）か、`feat:`・`fix(ui):` などの接頭辞。決まらなければラベル（bug、enhancement）で、機能か直しかだけを決める。
- **何のための PR か**: 題名の観点を、新しい機能（機能、見た目、アクセシビリティ、多言語）、直し（不具合、セキュリティ）、保守と改善（速さ、テスト、設定、整理、依存関係など）、ドキュメントにまとめる。分け方は `investments` で変えられる。数えるのは PR の本数で、かかった手間ではない。
- **次の期間の見込み**: 直近と同じ長さで、最大 8 回分さかのぼり、25%点から 75%点までを幅にする。4 回分に届かなければ出さない。大きな休みや人の増減は入らない。
- **ポイント**: 見積もりのラベルが付いた、入った PR と閉じた Issue の合計。同じ仕事の PR と Issue の両方にラベルを付けると、2 回数える。
- **重さ**: 生成物など、数えない種類を除いた行とファイルで決める。大は 1,000 行以上か 30 ファイル以上、小は 200 行未満で 5 ファイル以下、あとは中。
- **改善項目**: PR 本文の「変更内容 / Changes / What」の節にある、外側の箇条書きの数。節が無ければ 1。
- **デリバリーの 5 指標**: DORA の 5 つ。何をデプロイと数えるかは `deploys`、何を障害と数えるかは `incident` で決める。
  - **デプロイの頻度**: 出せた回数。
  - **変更のリードタイム**: PR の最初のコミットから、マージの後で最初に出たデプロイまで。
  - **変更の失敗率**: 出した後に障害が立ったデプロイの割合。障害は、その前に最後に出たデプロイのせいとみなす。`incident` が無ければ、既定ブランチの CI が落ちた割合で代わりにする。
  - **復旧までの時間**: 障害の Issue が立ってから閉じるまで。Issue の無い障害の PR なら、開いてから入るまで。`incident` が無ければ、既定ブランチが赤くなってから緑に戻るまで。
  - **やり直しのデプロイ**: 障害の直し（ラベルの付いた PR か、障害の Issue を閉じる PR）が入ったデプロイの割合。`incident` が無ければ、直しの PR だけのデプロイの割合で代わりにする。前から決めていた直しも混ざるので、多めに出る。
  - **出せなかったデプロイ**: 途中で落ちたデプロイの割合。DORA の指標ではない。本番には出ていないので、失敗率には入れない。
- **サイクルタイム**: PR の最初のコミットから、PR が入るまで。次の段階に分け、足すと全体になる。`workHours` を書かなければ、夜や休みの日も時間に入る。
  - **作業**: PR を開くまで。下書きで開いた PR は、下書きをやめるまで。
  - **最初のレビュー待ち**: そこから、ほかの人が最初にレビューするまで。
  - **レビュー**: 最後の承認まで。承認が無ければ、最後のレビューまで。
  - **マージ待ち**: そこから入るまで。
  - **レビューなしで入るまで**: ほかの人のレビューが無かった PR の、作業の後の時間。上の待ちとは混ぜない。
- **レビュー**: 出した人でない、ボットでもない人が、PR が入る前に付けたもの。AI が人のアカウントでレビューしていれば、人に数えられる。
  - **往復**: レビューしたコミットの種類の数。同じコミットを 2 回見ても 1 回。
  - **レビューに返すまで**: 最初のレビューから、出した人が次にコミットするか、コメントするまで。最初のレビューが承認なら数えない。
  - **いちばん多く見た人に集まった割合**: 1 人に偏っていないかを見る。名前は出さない。
- **ブランチ**: 先頭のコミットが、入った PR の最後のコミットと同じなら「残っている」。PR が無く、7 日より長くコミットの無いものを「止まっている」。コミットの日付は、PR の無いブランチ 100 本まで読む。
- **決めた目標**: 入った PR のうち、目標を守れたものの割合。レビューの無かった PR は、レビューまでの時間の目標には数えない。開いている PR は下書きを除いて見る。
- **DORA の群の目安**: 全期間の数字を、DORA の 2024 年の群の境目に当てる。頻度は毎日・毎週・毎月、リードタイムは 1 日・1 週間・1 か月、失敗率は 5%・20%、復旧は 1 時間・1 日・1 週間。数えた数が 10 に届かなければ、群は書かない。`incident` が無いときの失敗率と復旧は CI の数字なので、本番の障害で測った他所の数字とは、そのまま比べられない。
- **データが欠けたとき**: 上限で切れたか、読めなかったものがあれば、そのリポジトリのページの注意に書く。
- **CI が落ちた割合**: 落ちた回 ÷（通った回＋落ちた回）。時間切れと、始められなかった回も、落ちた回に入れる。取り消しと実行中は数えない。
- **CI の時間**: CI が始まってから終わるまで。一度で通った回だけで測る。落ちた回は途中で終わり、やり直した回は間が空くため。`ci` を省くと、ワークフローごとに 1 回と数える。
- **ジョブの時間**: 直近とその前から、それぞれ 50 回までを同じ間隔で選んで読む。「待ち」はジョブが始められるようになってから始まるまでで、`needs` で前のジョブを待った分は入らない。「最後に終わった割合」は、そのジョブが CI の終わりを決めた回の割合。
- **一発で通った PR**: PR の CI が一度も落ちず、マージした後の既定ブランチの CI も落とさなかった PR。CI の回は、コミットの sha で PR に結ぶ。同じコミットが 2 つ以上の PR に入っているときは、走ったときに同じブランチから開いていた PR にする。force-push で消えたコミットの回は、走ったときに同じリポジトリの同じブランチから開いていた PR が 1 本だけなら、それに結ぶ。ブランチで結んだ回と、どの PR のものか決まらない回があれば、それぞれの割合をページの注意に書く。CI が走らなかった PR は数えない。
- **CI が落ちてから通るまで**: PR の CI を、やり直す前の 1 回目の結果で数える。新しい方から 150 回まで。PR への結び方は「一発で通った PR」と同じ。
  - **どこで落ちたか**: 最初に落ちたジョブの、落ちた手順。
  - **何をして通ったか**: 落ちた回から、同じワークフローが次に通った回までに足したコミットで決める。足していなければ「やり直しただけ」、マージのコミットだけなら「取りこんだだけ」。落ちたコミットか通ったコミットが force-push で消えていれば、何を直したかは分からないので「コミットを作り直した」。あとは変えたファイルで、製品コード、テスト、ほかの順に見る。マージの中で一緒に直した分は見えない。
  - **やり直しも数えた、一発で通った PR**: 「一発で通った PR」から、1 回目が落ちて、やり直して通ったものを引いた割合。
- **マージの停滞**: PR が開いている間を、CI の記録から分かる状態に切る。重なったら、CI を待っている、CI が落ちたまま、既定ブランチが赤い、の順に取る。レビュー待ちとマージ待ちは「通った後の待ち」に入る。リポジトリ全体の停滞は、開いている PR があるのに、何かが動いていた区切り（1 時間か 1 日）が 2 つ以上、マージの無いまま過ぎた所。夜や休みのように、何も起きていない区切りは数えない。
- **すぐ書き直された行**: 既定ブランチの履歴を順に当てて、入ってから 14 日（グラフの区切りが時間なら 24 時間）の間に消えたか書き換わった行の割合。期間がまだ終わっていない行は、分母にも入れない。PR の途中の書き直しは入らず、ファイルの中で動かした行は入る。
- **変えた行の内訳**: 既定ブランチの変更を、新しく増えた行、入って 14 日（区切りが時間なら 24 時間）以内の行の書き直し、それより古い行の書き直しに分ける。10 行を 12 行に書き換えたら、書き直しが 10 行、増えた行が 2 行。最初に全部を入れたコミットも「増えた行」になる。`clone` が要る。
- **リリースの中身**: PR を、マージの後で最初に出たリリースに入れる。版の系列が 2 つ以上あっても、時刻だけで分ける。GitHub の Releases が 1 つも無ければ、タグで数える。
- **マイルストーンの見込み**: 残りを、直近 6 週の週ごとに閉じた数（少なめの週と多めの週）で割っただけの予測。3 週間と 5 件に届かなければ書かない。
- **AI の作業時間**: コミットの `AI-Work` の行に記録したものだけ。記録の無い PR を推定で埋めない。
- **AI のツールとモデル**: `AI-Work` の行、`Co-authored-by` などの署名、`standard({ ai: { tools, models } })` で決めたラベルの順に見て、最初に分かったものにする。ツールは、どれも無ければブランチの名前（`claude/`、`codex/` など）で決める。
- **モデルの差**: 同じ日に開いた、同じ重さの PR の中だけで比べる。偶然でも動く幅（95% ほど）より小さければ「差があるとは言えない」と書く。差があっても、任せた仕事の違いは残る。
- **テストも一緒に変えた PR**: 機能と直しの PR のうち、「テスト・計測」のファイルも変えたもの。
- **AI が関わった PR**: ボットが出したか、コミットの `Co-authored-by` に AI の名前がある PR。使われ方の数字で、良し悪しではない。
- **頼みごと**: PR 本文の `Closes #12` などから Issue を辿り、Issue ができた時刻を始まりにする。

## AI の作業時間を記録する

AI がコミットの末尾に 1 行書き、`ai-work` が PR ごとにまとめる。

```
AI-Work: tool=claude-code; model=claude-opus-5-6; active=754s
```

- `tool` だけが必須。どのツールからでも書ける。モデルを途中で替えたら、モデルごとに 1 行。コミットに書けないツールは、同じ行を PR の本文に書く。コミットにあれば、本文は見ない。
- `active` は、ツールが動いていた長さ（秒）。AI の自己申告ではなく、フックで測る。考える、道具を動かす、CI を待つ間も番が続いていれば入る。番と番の間、人の許可を待っていた間、最後のコミットの後は入らない。
- 始まりと終わりの時刻は書かない。動き始めは、人が頼んだ時刻とほぼ同じになるため。

書くのは、一緒に入る `sodatsu-ai-work` コマンド。このリポジトリの [`.claude/settings.json`](.claude/settings.json) と [`.githooks/`](.githooks) が、そのまま例になる（中の `node src/record.ts` を `npx --no-install sodatsu-ai-work` に読みかえる）。

| コマンド | 呼ぶ所 |
| --- | --- |
| `sodatsu-ai-work hook --tool claude-code` | Claude Code のフック（`UserPromptSubmit`・`PreToolUse`・`PostToolUse`・`PostToolUseFailure`・`PermissionRequest`・`Stop`・`StopFailure`・`Interrupt`・`SessionEnd`） |
| `sodatsu-ai-work prepare "$1"` | git の `prepare-commit-msg` |
| `sodatsu-ai-work committed` | git の `post-commit` |

- Codex のフックも、入力が同じ形なので `hook --tool codex` で受けられるはず。まだ動かしていない。コミットの側には、環境変数 `AI_WORK_SESSION=codex:<セッションの id>` を渡す。
- フックが動いていないと、時間の無い `AI-Work: tool=claude-code` だけを書く。途中で届かなくなったら、それまでに測った分だけを書く。

フックが動くかは、Claude Code の始め方で決まる（[設定の決まり](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions)）。手元でこのフォルダから始めたときと、クラウドでこのリポジトリだけを選んだときは動く。クラウドで複数のリポジトリを選んだときと、プロジェクトのクラウドのスレッドでは動かない。「動く」はドキュメントの記述で、時間がコミットに載る所までは、まだ本物のセッションで見ていない。

## 出していない数字

- 1 つにまとめた総合点。何が悪いのか分からなくなり、点を上げることが目的になる。
- AI が書いたコードの割合や行数。動かすほど増える数字で、価値とは別。
- 節約できた時間。同じ仕事を人がやった場合の時間は測れない。
- 人の順位や、人ごとの仕事の量。人を比べる使い方をさせないため。出した人ごとの待ち（`authors`）は、足したときだけ、名前の順で出る。
- トークンや費用。GitHub に無い。要るなら、プラグインで足す。

## 参考にしたもの

- [DX の AI Measurement Framework](https://getdx.com/blog/ai-measurement-framework-guide/): 使われ方、効き目、費用の 3 つで見る。使われ方だけでは、効き目は分からない。
- [DORA の 2024 年の群](https://octopus.com/blog/2024-devops-performance-clusters): 指標ごとの境目。
- [エージェントが出した PR の研究](https://arxiv.org/html/2602.08915): マージされた割合は、仕事の種類で大きく違う。だから観点ごとに出す。
- [エージェントの PR とテストの研究](https://arxiv.org/pdf/2601.03556): PR がテストを伴っているかを見る。

- [DORA の指標](https://dora.dev/guides/dora-metrics/)、[Swarmia の PR の段階](https://help.swarmia.com/features/metrics/pull-request-cycle-time)、[Flow の用語集](https://support.appfire.com/space/FD/1802207453.md): 開発の速さを測るツールが、何をどこからどこまで数えるか。

## 開発

```sh
bun install
bun run check          # 型と試験
bun run test:package   # 公開する形で空のプロジェクトに入れ、Node で動かす
bun src/cli.ts build --repo acme/web
```

[MIT](LICENSE)
