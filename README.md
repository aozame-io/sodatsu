# sodatsu（育つ）

GitHub のリポジトリの育ち方を分析して、レポートを書き出すツール。PR・CI・リリースを読み、数字と「変わった所」を、開けばすぐ見られる HTML にする。

- 1 つのリポジトリでも、複数をまとめてでも使える。
- 自分の計測やパネルを、プラグインとして同じ画面に埋め込める。
- 書き出すところまでを受け持つ。どこで配るかは、使う人が決める。静的なファイルとしても、[Cloudflare Workers](#配信するcloudflare-workers) でも配れる。

_sodatsu analyses how your GitHub repositories are developed and writes the report as static files. The report is in Japanese only for now._

> まだ npm に出していない。npm に `sodatsu` という名前のものがあっても、このツールではない。入れ方は下のとおり、手元で固めて入れる。

## 使い方

初めてなら、[はじめての sodatsu](docs/guide.md) を上から順に。入れて、レポートを読み、自分用に変えるまでを案内する。

Bun 1.5.0 以上か Node 22.18 以上で動く。コマンドの例は Bun で書く。GitHub は、`GH_TOKEN` か `GITHUB_TOKEN` があればそれで、無ければ `gh` で読む。

このリポジトリで固めて、使う側のプロジェクトに入れる。

```sh
bun install && bun pm pack   # このリポジトリで。sodatsu-0.0.0.tgz ができる
bun add -d ./sodatsu-0.0.0.tgz   # 使う側のプロジェクトに置いて
bun run --bun sodatsu build --repo acme/web
```

`bun run` は、入れ忘れていたら `Script not found` で止まり、npm の同じ名前のものを取りに行かない。`bunx sodatsu` は取りに行くので使わない。`--bun` は、手元の Node の版に関係なく Bun で動かすために付ける。

`sodatsu-report/` に次のものができる。

| ファイル               | 中身                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `index.html`           | レポート。サーバーは要らない。JavaScript を切っていても、指標の一覧は読める。複数のリポジトリなら、まとめのページ |
| `<owner>--<name>.html` | リポジトリごとのページ（複数のとき）                                                                              |
| `report.md`            | 同じ数字の文章。CI の Summary やチャットに貼る                                                                    |
| `digest.txt`           | 変わった所だけの、短い知らせの文面。[知らせる](#知らせる)                                                         |
| `summary.json`         | 同じ数字の JSON                                                                                                   |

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
bun run --bun sodatsu data --repo acme/web
```

`sodatsu-data/<owner>--<name>/` に、種類ごとの JSON Lines（1 行に 1 件）と `manifest.json` ができる。時刻は ISO 8601 の UTC。

| ファイル                                           | 中身                                                                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pulls.jsonl`                                      | PR。題名、本文、出した人、ラベル、マイルストーン、担当、頼んだレビュアー、ブランチ、フォークからか、変更した行、コミット、ファイル、マージした人、AI の作業の記録     |
| `runs.jsonl`                                       | CI の実行。きっかけの種類は問わない。`pull` は、結び付いた PR の番号。決まらなければ `null`。`pullBy` は、結んだ手がかりで、コミットなら `sha`、ブランチなら `branch` |
| `attempts.jsonl`                                   | CI をやり直す前の回の結果                                                                                                                                             |
| `jobs.jsonl`                                       | CI のジョブ。待ち、時間、落ちた手順、ランナーのラベル                                                                                                                 |
| `failures.jsonl`                                   | 落ちた回の、最初に落ちたジョブと手順、ログから拾って伏せた行。新しい方から 60 回まで                                                                                  |
| `commits.jsonl`                                    | 既定ブランチのコミット                                                                                                                                                |
| `commitFiles.jsonl`                                | そのコミットごとの、変えたファイルと行数                                                                                                                              |
| `issues.jsonl`・`milestones.jsonl`・`labels.jsonl` | Issue、マイルストーン、ラベル                                                                                                                                         |
| `events.jsonl`                                     | Issue と PR に起きたこと。ラベルを付けた、レビューできる状態にした、担当を変えたなどを、誰がいつしたか                                                                |
| `comments.jsonl`                                   | コメントの、書いた人と時刻。本文は入らない                                                                                                                            |
| `reviews.jsonl`                                    | レビューの、書いた人、結果、見たコミット                                                                                                                              |
| `releases.jsonl`                                   | 出したリリース                                                                                                                                                        |
| `deployments.jsonl`                                | GitHub のデプロイの、環境と結果                                                                                                                                       |
| `results.jsonl`                                    | CI が残したテスト結果とカバレッジ。設定の `results` に書いた場所から読む。[テスト結果とカバレッジ](#テスト結果とカバレッジ)                                           |
| `files.jsonl`・`artifacts.jsonl`                   | 既定ブランチのファイルの大きさと行数（行数は `clone` があるときだけ）、CI の成果物の大きさ                                                                            |
| `uptime.jsonl`                                     | 設定の `files` に書いた、サイトの稼働確認の記録。[サイトの稼働](#サイトの稼働)                                                                                        |
| `tickets.jsonl`・`incidents.jsonl`                 | 設定の `files` に書いた、GitHub の外の課題と障害。[外のデータ](#外のデータ)                                                                                           |

- **省くと読まないもの**: `jobs`・`failures`・`commitFiles` は、CI の 1 回、コミット 1 つごとに API を呼ぶ。`--with jobs,commitFiles` のように書くと読む。要らないものは `--without events,comments` のように外す。
- **欠けたとき**: 取れなかったものと訳を、`manifest.json` の `gaps` に書く。`kind` は、`setting`（設定で絞った）、`limit`（GitHub か設定の上限で切れた）、`failed`（読めなかった）の 3 つ。`rows` が 0 なら、読んだうえで 1 件も無い。`null` なら読めていないので、ファイルも無い。`limit` か `failed` があれば `complete` は `false` になり、終了コードは 1。
- **API の回数が尽きたとき**: そこまでに書けたものを残して止まり、いつ戻るかを伝える。同じコマンドを 24 時間のうちにもう一度動かすと、長い一覧も、止まったところから続ける。止まっている間に変わったものは読み直す。`--wait` を付けると、戻るまで待って続ける。`build` でも使える。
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
  repos: [{ repo: 'acme/web', ci: 'ci.yml', humanMergeLabel: 'release' }, 'acme/api'],
  plugins: standard({ without: ['outcome'] }),
});
```

| 名前       | 中身                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `audience` | 誰に見せるか。`'public'`（省いたとき）か `'internal'`。下の「公開するとき」                            |
| `repos`    | 見るリポジトリ。`owner/name` か、下の表の設定                                                          |
| `plugins`  | 出す指標。省くと `standard()`。下の「指標を選ぶ」                                                      |
| `publish`  | 公開のレポートに出してよい、自作のプラグインの名前                                                     |
| `tz`       | 時刻を書くときの、UTC からのずれ（時間）。省くと 0                                                     |
| `since`    | この日（`YYYY-MM-DD`）より後だけを見る                                                                 |
| `maxPulls` | 読む PR の上限。リポジトリごとに、新しい方から。省くと 5000                                            |
| `maxRows`  | PR 以外の一覧（CI の実行、コメントなど）の、種類ごとの上限。新しい方から。省くと 20000                 |
| `bucket`   | グラフの区切り。`'hour'`・`'day'`・`'week'`。省くと、期間が 7 日までは時間、120 日までは日、その先は週 |
| `live`     | Cloudflare Workers に出すときの設定。[配信する](#配信するcloudflare-workers)                           |
| `digest`   | `digest.txt` に書くレポートの場所と、載せる数の上限。[知らせる](#知らせる)                             |

リポジトリごとの設定:

| 名前              | 中身                                                                                                                                                                                                                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repo`            | `owner/name`                                                                                                                                                                                                                                                                                                                                                      |
| `ci`              | 検査のワークフローのファイル名。省くと、全部のワークフローを数える                                                                                                                                                                                                                                                                                                |
| `humanMergeLabel` | 人がマージすると決めている PR のラベル。省くと、人のアカウントとボットに分けるだけで、人がマージしたとは書かない。AI も人のアカウントでマージできるため                                                                                                                                                                                                           |
| `clone`           | 手元のクローン。チェックアウトしている版の行数、すぐ書き直された行、ファイルごとの変更と増え方を数える。行数のほかは履歴が全部要り、履歴が長いと時間がかかる                                                                                                                                                                                                      |
| `fileLimits`      | 長いファイル、重いファイルとみなす境目。`{ lines: 500, bytes: 1_000_000 }` が省いたとき                                                                                                                                                                                                                                                                           |
| `builds`          | ビルドした物の場所。`artifacts` は見る GitHub Actions の成果物の名前（正規表現でもよい。省くと全部）、`folder` はレポートを作る前にビルドしておいたフォルダ                                                                                                                                                                                                       |
| `npm`             | ダウンロード数と、版ごとの大きさを足すパッケージ                                                                                                                                                                                                                                                                                                                  |
| `categories`      | ファイルの分け方。上から順に当てる。既定は `defaultCategories`                                                                                                                                                                                                                                                                                                    |
| `deploys`         | 何をデプロイとみなすか。`'releases'`（省いたとき）、`{ environment: 'production' }`（GitHub のデプロイ）、`{ workflow: 'deploy.yml' }`（ワークフローが通った回）                                                                                                                                                                                                  |
| `incident`        | 本番の障害に付けるラベル。Issue でも、直した PR でもよい。省くと、失敗率と復旧は CI で代わりにする                                                                                                                                                                                                                                                                |
| `workHours`       | 働く時間。`{ from: 9, to: 18 }` と書くと、サイクルタイム、レビュー、目標の時間を、月曜から金曜のその間だけで数える。`days: [0, 6]` のように曜日を選べる（0 が日曜）。時刻は `tz` に合わせ、祝日は除かない。人が働いた時間は測らない。公開のレポートには、何時から何時かを書かない                                                                                 |
| `goals`           | チームで決めた目標。`{ reviewHours: 4, cycleHours: 24, lines: 400, reviewed: true, openPulls: 10 }` のうち、書いたものだけを、どれだけ守れたか出す。省くと出ない                                                                                                                                                                                                  |
| `investments`     | 何のための PR かの分け方。`[{ name: '新機能', labels: ['feature'] }, { name: '障害対応', title: /hotfix/i }]` のように書き、上から順に当てる。7 つまで。当たらないものは「その他」。`kind` に `'機能'`・`'直し'`・`'その他'` を書くと、機能の PR と直しの PR も、これで数える。省くと、題名、ラベル、ブランチの名前、閉じる Issue、変えたファイルなどから見分ける |
| `points`          | 見積もりのラベルを読む正規表現。1 つ目の括弧が数。省くと `points: 3`・`SP 3`・`estimate/3` などを読む                                                                                                                                                                                                                                                             |
| `results`         | CI が残したテスト結果とカバレッジの場所。省くと読まない。[テスト結果とカバレッジ](#テスト結果とカバレッジ)                                                                                                                                                                                                                                                        |
| `files`           | GitHub の外の課題と障害のファイルの場所。[外のデータ](#外のデータ)                                                                                                                                                                                                                                                                                                |
| `sites`           | `sodatsu ping` で確かめるサイト。[サイトの稼働](#サイトの稼働)                                                                                                                                                                                                                                                                                                    |
| `requests`        | Issue でないもの（チャットなど）が頼みごとのとき、PR の本文から id を取る正規表現と、id ごとの始まりの時刻                                                                                                                                                                                                                                                        |

## テスト結果とカバレッジ

CI が残したファイルを読み、テストの数と時間、不安定なテスト、カバレッジの推移を出す。sodatsu はテストを走らせない。

```ts
repos: [{ repo: 'acme/web', results: { artifacts: /^test-results/ } }],
```

| 名前        | 中身                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifacts` | GitHub Actions の成果物の名前。文字列ならちょうど同じもの、正規表現なら当たるもの。新しい方から 200 個まで、1 つ 50 MB まで                                               |
| `folder`    | 手元のフォルダ。中に 1 回ずつ、`2026-12-24T10-30-00Z` のような時刻か、既定ブランチのコミットの sha を名前にしたフォルダを置く。ほかの CI の結果や、長く残したい結果に使う |

読める形は次のとおり。ファイルの名前ではなく、中身で見分ける。

| 種類       | 形                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| テスト結果 | JUnit の XML。Bun、Vitest、Jest、Playwright、pytest、Maven、Gradle などが書き出せる                                                                                               |
| カバレッジ | LCOV、Cobertura の XML、Istanbul の `coverage-final.json`（Jest と Vitest が、設定しなくても書き出す）と `coverage-summary.json`。同じ成果物に 2 つ以上あれば、この順で最初のもの |

成果物を残すワークフローの例（Bun の場合）:

```yaml
- run: bun test --reporter=junit --reporter-outfile=results/junit.xml --coverage --coverage-reporter=lcov --coverage-dir=results
- uses: actions/upload-artifact@v7
  if: always() # 落ちた回も残す。残さないと、落ちたテストが分からない
  with:
    name: test-results
    path: results/
```

- 成果物は、GitHub が保存の期限（省くと 90 日）で消す。一度読んだものは `.sodatsu-cache/` に残るので、控えを持ち越せば、消えた後も推移に入る。
- 推移は既定ブランチの回で出す。既定ブランチの回が無ければ、全部の回で出し、そう書く。不安定なテストは、どのブランチの回からも探す。
- 分けて走らせたテスト（シャード）は、テストを足し合わせる。カバレッジは、行の情報が要るので、1 つの成果物の中でだけ合わせる。別々の成果物なら、CI で 1 つにまとめてから残す。

## 外のデータ

Jira や Linear の課題、PagerDuty などの障害は、決まった形のファイルにすれば読める。sodatsu は、その道具へはつなぎに行かない。

```ts
repos: [{ repo: 'acme/web', files: { tickets: 'data/tickets.jsonl', incidents: 'data/incidents.jsonl' } }],
```

ファイルは、JSON Lines（1 行に 1 件）か、JSON の配列。時刻は、`2026-12-24T10:30:00Z` や `2026-12-24T19:30:00+09:00` のように、UTC からのずれまで書く。日付だけなら、UTC の 0 時とみなす。

課題（`tickets`）:

```json
{
  "id": "WEB-12",
  "createdAt": "2026-12-01T01:00:00Z",
  "startedAt": "2026-12-02T01:00:00Z",
  "closedAt": "2026-12-04T09:00:00Z",
  "labels": ["bug"],
  "points": 3,
  "states": [
    { "name": "作業中", "at": "2026-12-02T01:00:00Z" },
    { "name": "確認待ち", "at": "2026-12-03T06:00:00Z" }
  ]
}
```

| 名前                    | 中身                                                                         |
| ----------------------- | ---------------------------------------------------------------------------- |
| `id`、`createdAt`       | 要る。ほかは、省くか `null` でよい                                           |
| `startedAt`、`closedAt` | 手を付けた時刻と、終わった時刻                                               |
| `canceled`              | やらないと決めて閉じたなら `true`。終わった数に入れない                      |
| `labels`                | ラベル。`Bug` のような種類もここに入れると、何のための PR かの手がかりになる |
| `points`                | 見積もりの数                                                                 |
| `states`                | 状態の名前（`name`）と、そこへ移った時刻（`at`）                             |

障害（`incidents`）:

```json
{
  "id": "P1",
  "startedAt": "2026-12-03T01:00:00Z",
  "resolvedAt": "2026-12-03T02:30:00Z",
  "fixedBy": [123]
}
```

`id` と `startedAt` が要る。`resolvedAt` を省くと、続いている障害になる。`fixedBy` は、直した PR の番号。

- **題名と人の名前は読まない**。上の表に無いものは、ファイルにあっても捨てる。レポートに出るのは、集計した件数と時間、状態の名前、手がかりになったラベル。`id` は出ない。公開のレポートにも同じものが出るので、見せたくなければ `files` を書かない。
- **PR と課題は、`id` で結ぶ**。PR の題名、ブランチの名前、本文に `WEB-12` と書いてあればつながる。数字だけの `id` は、ただの数と見分けられないので結ばない。
- **読めない行**は使わず、その数をレポートの注意に書く。同じ `id` が 2 つあれば、後ろの行を使う。

Jira の検索の答え（`issues` の配列）を直す例。状態の移り変わりは、検索の答えでは途中までしか返らないことがあるので、使うなら課題ごとの履歴から作る。この例は、Jira につないで試してはいない。

```sh
jq -c '.issues[] | { id: .key, createdAt: .fields.created, closedAt: .fields.resolutiondate,
  labels: (.fields.labels + [.fields.issuetype.name]) }' jira.json > data/tickets.jsonl
```

## サイトの稼働

`sites` に書いた URL を `sodatsu ping` で 1 回ずつ確かめ、結果をファイルに足していく。レポートは、そのファイルを読んで作る。常に動くサーバーは要らない。

```ts
repos: [
  {
    repo: 'acme/web',
    sites: [
      { name: 'トップ', url: 'https://example.com/' },
      { name: 'API', url: 'https://api.example.com/health', contains: 'ok' },
    ],
    files: { uptime: 'data/uptime.jsonl' },
  },
],
```

| 名前       | 中身                                                                              |
| ---------- | --------------------------------------------------------------------------------- |
| `name`     | レポートに出る名前。公開のレポートにも出る                                        |
| `url`      | 確かめる URL。レポートにも記録にも書かない                                        |
| `status`   | 正しい HTTP の番号。省くと 200 番台                                               |
| `contains` | 答えに入っているはずの文字。番号は 200 でも中身がエラーの画面、というのを見つける |

GitHub Actions で 15 分ごとに確かめる例。記録は Actions のキャッシュに持ち越す。

```yaml
on:
  schedule:
    - cron: '*/15 * * * *'
concurrency: sodatsu-ping # 同時に動くと、片方の記録が消える
steps:
  # チェックアウトと bun install は「CI で作る」と同じ
  - uses: actions/cache/restore@v6
    with:
      path: data/uptime.jsonl
      key: sodatsu-uptime-${{ github.run_id }}
      restore-keys: sodatsu-uptime-
  - run: bun run --bun sodatsu ping
  - uses: actions/cache/save@v6
    with:
      path: data/uptime.jsonl
      key: sodatsu-uptime-${{ github.run_id }}
```

レポートを作るワークフローでも、同じ `restore` を `sodatsu build` の前に置く。この例は、GitHub Actions で動かして試してはいない。

- **すぐには気づけない**: GitHub の定期の回は、遅れたり、抜けたりする。落ちたらすぐ知りたいサイトには、専用の監視の道具を使い、その結果を下の形で読ませる。
- **割合は、確かめた回のうちの数**: 確かめていない間に落ちて戻ったものは入らない。動いていた時間の割合（稼働率）ではない。
- **落ちた、の決め方**: 10 秒答えが無いか、番号か中身が違えば、3 秒待ってもう一度確かめる。2 回とも駄目なら落ちたと書く。落ちていた長さは、落ちた回から、次に通った回まで。
- **記録が途切れたら**: いつもの間隔の 3 倍（短くても 2 時間）より長く記録が無ければ、「動いている」ではなく「分からない」と出す。

ほかの監視の道具の結果も、1 行に 1 回分の JSON Lines にすれば読める。`site`、`at`、`ok` が要る。`status`、`ms`、`reason` は省ける。

```json
{
  "site": "トップ",
  "at": "2026-12-24T10:30:00Z",
  "ok": false,
  "status": 503,
  "ms": 120,
  "reason": "HTTP 503"
}
```

## 指標を選ぶ

```ts
plugins: standard({
  with: ['collisions', 'ai-models'], // 最初は出さないものを足す。'all' なら全部
  without: ['outcome'],              // 外す
  labels: { 種類: { bug: '直し', enhancement: '機能' } }, // ラベルごとの表の分け方
}),
```

設定が無くても、`sodatsu build --repo acme/web --with collisions --without outcome` で選べる。

| 名前               | 見るもの                                                             | 最初から                                                       |
| ------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| `goals`            | 設定の `goals` に書いた目標を、どれだけ守れたか                      | 目標を書けば出す                                               |
| `output`           | マージした PR、行数、リリースの数                                    | 出す                                                           |
| `direct`           | PR を使わずに、既定ブランチへ直接入れた変更                          | あれば出す                                                     |
| `velocity`         | 速さの推移と、何に力を配っているか                                   | 出す                                                           |
| `tickets`          | GitHub の外の課題。終わるまでの時間、状態ごとの時間、PR とのつながり | 設定の `files` に `tickets` を書けば出す                       |
| `cycle-time`       | 最初のコミットから入るまでの時間と、その段階                         | 出す                                                           |
| `review`           | レビューの回り方                                                     | 出す                                                           |
| `delivery`         | デリバリーの 5 指標（DORA）                                          | 出す                                                           |
| `release-contents` | リリースごとの中身と間隔、直後の直し                                 | 出す                                                           |
| `rework`           | 直しの割合、CI が落ちた割合、赤かった区間                            | 出す                                                           |
| `ci-falls`         | CI がどこで落ちて、何をして通ったか                                  | 出す                                                           |
| `ci-time`          | CI とジョブの時間                                                    | 出す                                                           |
| `ci-logs`          | CI が落ちた訳と、ログの要点、違うブランチでくり返し出る失敗          | 内側向けのレポートだけに出す                                   |
| `ci-workflows`     | ワークフローとジョブごとの通った割合と時間、不安定なジョブ           | 出す                                                           |
| `ci-status`        | 既定ブランチの CI がいま落ちていないか、いつから落ちたままか         | 出す                                                           |
| `deploy-status`    | 環境ごとの、いちばん新しいデプロイが出せたか                         | GitHub のデプロイを使っていれば出す                            |
| `uptime`           | サイトがいま動いているか、落ちていた所、答えが返るまでの時間         | 設定の `files` に `uptime` を書けば出す                        |
| `tests`            | テストの数と時間、不安定なテスト、カバレッジの推移                   | 設定の `results` を書けば出す                                  |
| `agent-pulls`      | 一発で通った割合、マージされた割合                                   | 出す                                                           |
| `pulls`            | 開いている PR が、いま何を待っていて、どれだけ止まっているか         | 出す                                                           |
| `open-pulls`       | 溜まっている PR の推移と、積み重なり                                 | 出す                                                           |
| `stalls`           | 入るまでに何に時間を使ったか、マージが止まっていた所                 | 出す                                                           |
| `branches`         | 入ったのに残っているブランチと、止まっているブランチの数             | 足すと出る                                                     |
| `code-changes`     | コミットの数、種類ごとの行、すぐ書き直された行と、古い行の書き直し   | 出す                                                           |
| `size`             | リポジトリの行数と、PR の重さ                                        | 出す                                                           |
| `files`            | ファイルの大きさ、行数、言語、フォルダ、増え方                       | 出す                                                           |
| `file-changes`     | よく変わるファイル、長く変わっていないファイル                       | 出す                                                           |
| `dependencies`     | 依存パッケージの数と推移、版の違い                                   | 出す                                                           |
| `build-size`       | ビルドした物、npm のパッケージ、CI の成果物の大きさ                  | あれば出す                                                     |
| `requests`         | 頼まれてから入るまで                                                 | 出す                                                           |
| `issue-states`     | 開いた Issue と閉じた Issue の推移、開いたままの長さ、返事の無いもの | 出す                                                           |
| `issues`           | Issue が直るまで、開き直し、マイルストーンの進みと見込み             | 出す                                                           |
| `people`           | 人と AI の、マージとコミットの数                                     | 出す                                                           |
| `ai-work`          | AI の作業時間とツール                                                | 出す                                                           |
| `outcome`          | スター、ダウンロード、外からの Issue                                 | 出す                                                           |
| `collisions`       | 同時に開いている PR の数と一発の割合、一緒に触られやすいファイル     | 出さない。混んだせいで落ちた、と読まれやすい                   |
| `labels`           | ラベルごとの行数、待ち、一発の割合                                   | 出さない。ラベルを付ける決まりがあるときだけ役に立つ           |
| `authors`          | PR を出した人ごとの待ち                                              | 出さない。人の名前が出る                                       |
| `ai-models`        | AI のモデルごとの一発の割合と時間                                    | 出さない。任せた仕事が違うのに、モデルの良し悪しと読まれやすい |

「出す」ものも、使っていないもの（Issue、リリースなど）は、節ごと出ない。`narrowed(output, '直し', (pr) => pr.labels.includes('bug'))` のように書くと、条件に合う PR だけで動かした指標を足せる。全部を出した設定の例は [`examples/all.config.ts`](examples/all.config.ts)。

## 見せ方

開くと、最初に「概要」が出る。直近が、その前より速くなったかを 1 文で言い、その時間を何に使ったかと、時間がかかった PR、ほかの数字の表が続く。表は悪くなったものが上で、行を開くと、動きと PR が見られる。

左の一覧から、ほかのページへ移れる。リポジトリのページも、リポジトリが 2 つ以上のときのまとめのページも、同じ並びになる。

| ページ | 中身                                                                     | `pages` に書く名前                              | 公開のレポート |
| ------ | ------------------------------------------------------------------------ | ----------------------------------------------- | -------------- |
| 概要   | 速くなったか、どこで時間がかかったか、ほかに何が変わったか               | `digest`                                        | 出る           |
| PR     | 選んだ期間の PR を 1 本ずつ。時間の順か、条件で絞るか                    | `timeline`（時間の順）、`explore`（条件で絞る） | 出ない         |
| 指標   | 指標を分類ごとに並べた、1 枚のレポート。数字は選んだ期間に合わせて変わる | `report`                                        | 出る           |
| ボード | 状況、生産性、品質、安定の 4 枚。自分でも作れる                          | `board`                                         | 出る           |

速くなったかは、マージまでの時間（PR を開いてからマージまでの中央値）だけで決める。変更のリードタイムはリリースの時刻に引っぱられて逆に出ることがあり、マージした PR の数は細かく分ければ増えるので、並べて見せるだけにしている。どこで時間がかかったかは、「マージの停滞」の節と同じ分け方で、選んだ期間とその前の、ふつうの PR を比べる。ふつうの PR は、マージまでの時間の順に並べた真ん中の半分で、その 1 本あたりの平均を出す（10 本に届かなければ全部で）。長く開いていた PR は、いちばん長い 1 割が合計のどれだけを占めるかを、下に 1 文で書く。速さは中央値なので、まれに逆に動く。そのときと、その前の期間を比べられないときは、長くなった所を言い切らず、いちばん長い所だけを出す。`stalls` を外すと出ない。

「指標」の節は、右の目次と同じ分類の順に並ぶ。同じ分類の中は、`plugins` に書いた順。節の見出しを押すと、中身をたためる。最初は、先頭の分類（標準では「速さ」）だけが開いていて、ほかは見出しに数字を 1 つと、大きく良くなったり悪くなったりした所の数を出す。見出しの数字は最初の `stat` で、自作の節では、`headline: true` を付けた `stat` に変えられる。`stat` の無い節は、たたむと何も分からないので開いておく。目次や「変わった所」から飛ぶと、その節が開く。印刷では全部が出る。数え方を確かめるための表は、題名だけを見せてたたんである。自作の表も、`folded: true` を付けるとたためる。

「PR」は PR とコミットの題名と時刻を使うので、`audience: 'internal'` のときだけ出る。公開のレポートのファイルには、期間ごとに数え終えた数字だけを入れる。

`view` で変えられる。

```ts
export default defineConfig({
  repos: ['acme/web'],
  view: {
    pages: ['board', 'report'], // 出すページと順番。最初のものが最初の画面
    goals: { ciTime: 5 }, // PR の CI が 5 分を越えたら印を付ける
    panels: ['firstPass', { id: 'ciTime:chart', width: 2 }, { id: 'report:ci-falls', width: 4 }],
  },
});
```

| 名前      | 中身                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages`   | 出すページと、その順番。省くと出せるもの全部                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `hours`   | 開いたときの「直近」の長さ（時間）。同じ長さの、その前と比べる。画面で選べる長さにも加わる                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `limits`  | どれだけ動いたら「変わった」とするか。`points`（割合の差）、`ratio`（何倍か）、`count`（比べるのに要る数）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `goals`   | 「ボード」の数字に引く線。越えたら（割合は下回ったら）印を付ける。例: `{ firstPass: 80, ciTime: 5 }`。PR ごとに守れたかを数える、リポジトリの設定の `goals` とは別                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `panels`  | 「ボード」に並べるもの。数字は `firstPass` のように、その動きは `firstPass:chart` のように書く。`report:<プラグインの名前>` で、自作も含めてプラグインの節をそのまま置ける。まとめのページでは、`firstPass:repos` でリポジトリを比べる棒も置ける。`width` と `height` は 1〜4。`title` で題名、`hours` でそのパネルだけの「直近」の長さ、まとめのページでは `repo` で 1 つのリポジトリに絞る。同じ数字を 2 つ以上置くときは、2 つ目から `key` に好きな名前を付ける。表から作るパネルは `{ id: 'data:<好きな名前>', title, query: { table: 'pulls', measure: { how: 'count' }, by: 'created' }, look: 'bar' }`（公開のレポートでは使えない）、文章は `{ id: 'text:<好きな名前>', text }` |
| `filters` | 「状況」のボードの、表から作ったパネル全部に効く絞り込み。`[{ column: 'ai', is: 'eq', value: true }]` のように書く                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

`view: { pages: ['report'] }` にすると、指標の一覧だけの、切り替えの無いページになる。

「ボード」では、見る人が自分のボードを何枚でも作れる。最初から「状況」「生産性」「品質」「安定」の 4 枚が入っていて、`panels` は「状況」の形になる。作ったボードと変えた並びは、見ているブラウザの中だけに残る。ほかの人にも同じ形で見せるときは、画面の「設定ファイル」から書き出して `view` に貼る。

### まとめのページ

「概要」はリポジトリごとの、マージまでの時間の表で、遅くなったものから並ぶ。「ボード」は同じ数字をリポジトリで比べる形から始まる。「PR」は全部のリポジトリを合わせて出し、1 つに絞れる。左の一覧（スマホでは左上のメニュー）からほかのリポジトリへ移っても、開いているページは変わらない。

見せ方の設定は `view` を引き継ぐ。変えたいものだけを、同じ形で `overview` に書く。`panels` は引き継がない。

```ts
export default defineConfig({
  repos: ['acme/web', 'acme/api'],
  view: { goals: { ciTime: 5 } },
  overview: { panels: ['changes', { id: 'wait:repos', width: 2 }] },
});
```

「全体」は、全部のリポジトリの PR と CI を合わせて数え直したもの。PR の多いリポジトリに寄る。

## プラグイン

標準の指標も、同じ形で書いてある（`src/plugins/`）。

```ts
import { definePlugin, median } from 'sodatsu';
import { ZapIcon } from 'sodatsu/icons';

const HOUR = 3_600_000;

export const urgentFixes = definePlugin({
  name: 'urgent-fixes',
  title: '急ぎの直し',
  icon: ZapIcon, // 見出しと、パネルを選ぶ一覧に付く。省ける
  group: 'CI と品質', // パネルを選ぶときの分類。自分の言葉でもよい。省ける

  // リポジトリごとに 1 回呼ばれる。返した値が、下に渡る
  async collect({ repo }) {
    const pulls = await repo.pulls();
    return pulls
      .filter((pr) => pr.labels.includes('urgent'))
      .flatMap((pr) => (pr.merged === null ? [] : [(pr.merged - pr.created) / HOUR]));
  },

  // リポジトリのページ
  panels: (hours) => [{ type: 'stat', label: '入るまで', value: median(hours), unit: '時間' }],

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
- **表**: `tables: (data, context) => [...]` で、1 件が 1 行の表を出すと、「ボード」の「パネルを足す」に出て、見る人が集計してグラフにできる。列は `{ id, title, type, unit }`（`type` は `text`、`number`、`time`、`flag`）で、`time` に時刻の列の id を書くと、選んだ期間で絞られる。表は内側向けのレポートにだけ入り、新しい方から 5,000 行まで。表と列の `id` は、残したボードが指すので変えない。
- **期間**: `follows: 'term'` を付けると、「指標」で期間を選んだとき、その長さで `panels` と `findings` を呼び直した数字に変わる。期間の計算は `collect` ではなく、`panels` と `findings` の `period` でする。全期間か、いまの数字だけなら `'all'`。省くと、レポートの長さ（`hours`）の数字のままで、そのことが画面に出る。日付で選んだ期間では、どの指標も数え直さない。
- **見た目をそろえる**: アイコンは `sodatsu/icons`、`html` のパネルを組む部品、グラフ、`h` は `sodatsu/ui` から読む。中身は [Najimu](https://github.com/aozame-io/najimu) の `@najimu/icons`・`@najimu/ui`・`@najimu/charts` で、レポートと同じ版になる。
- **変わった所**: `findings` で文を足せる。`changes()` を使うと、標準と同じ規則で比べる。
- **落ちたとき**: その節に「取れなかった」と出し、残りは作る。訳はログに書き、終了コードを 1 にする。

## 公開するとき

`audience` を省くと、公開してよいものだけのレポートになる。

- **非公開リポジトリが 1 つでもあると、書き出さずに止まる。** 公開リポジトリでは CI のログも見えるので、名前は書かず「`repos` の 2 番目」と伝える。
- **自作のプラグインは、`publish` に名前を書いたものだけを出す。** 出さなかったものの名前はログに書く。
- **CI のログの行は、公開のレポートに出さない。** `ci-logs` は、内側向けのときだけ動く。自作のプラグインにも `internal: true` を付けると、同じ扱いになる。
- **標準の指標は、PR の題名、ブランチの名前、人の名前を書かない。** `requests` で渡した時刻も書かない。人の名前が出る `authors` は、付いてくるものでも、`publish` に書かないと出ない。ファイルの名前（`files`、`file-changes`、`dependencies`、`build-size`、`collisions`）、テストの名前（`tests`）、ラベル、マイルストーンとリリースの名前は書く。

`'internal'` は、内側の人だけが見る場所に置くレポート用。上の 2 つの止めが外れる。

防げないこともある。`publish` に書いたプラグインが内側の情報をパネルに書けば、そのまま出る。プラグインは普通のプログラムとして動き、環境変数のトークンも読める。よその人のプラグインは中身を見てから入れ、トークンは読み取りだけにする。非公開リポジトリの名前を書いた設定ファイルも、公開リポジトリに置かない。

## CI で作る

```yaml
permissions:
  contents: read
  pull-requests: read
  actions: read
  issues: read
  deployments: read # `deploy-status`、`sodatsu data`、設定の deploys の environment、repo.data.deployments() を使うとき
steps:
  - uses: actions/checkout@v7
  - uses: oven-sh/setup-bun@v2
    with:
      bun-version: 1.5.0
  - run: bun install --frozen-lockfile # sodatsu-0.0.0.tgz と bun.lock もリポジトリに置く
  - uses: actions/cache/restore@v6
    with:
      path: .sodatsu-cache
      key: sodatsu-${{ github.run_id }}
      restore-keys: sodatsu-
  - run: bun run --bun sodatsu build --clone . --out sodatsu-report
    env:
      GH_TOKEN: ${{ github.token }}
  - uses: actions/cache/save@v6
    if: always()
    with:
      path: .sodatsu-cache
      key: sodatsu-${{ github.run_id }}
```

- できたフォルダの配り方は自由。GitHub Pages に出すなら `actions/upload-pages-artifact` に渡す。Pages は、GitHub Enterprise Cloud の組織で限っているのでなければ、誰でも見られる。
- 閉じた PR は、最初の 1 回だけ、20 本ずつまとめて読む（GraphQL）。コミットかファイルが 100 を越える PR と、開いている PR は、1 本につき API を 4 回呼ぶ。CI のジョブは、1 つのリポジトリで初回に 100 回まで呼ぶ。Issue を使っていれば、起きたことの一覧を 100 件につき 1 回、`maxRows` まで読む（`without: ['issues']` で外せる）。そのほかに、落ちた回を 150 回まで調べ、1 回につき 1〜2 回と、直したコミット 1 つにつき 1 回呼ぶ（`standard({ without: ['ci-falls'] })` で外せる）。ワークフローとジョブを見るのに、選んだ 50 回と、同じコードで結果が変わった 30 組までのジョブを読む（`ci-workflows` を外すと読まない）。内側向けでは、落ちた回のジョブとログを 60 回まで読む（`ci-logs` を外すと読まない）。何か月か前の CI は、GitHub の記録で終わりの時刻がずれているので、PR と push の回から先に、300 回までジョブを読んで直す。`github.token` は 1 時間に 1,000 回までなので、PR が多いと初回は途中で止まることがある。控えが残っていれば、次の回は続きから読む。
- `github.token` では、ほかの非公開リポジトリを読めない。まとめて見るときは、対象の Contents・Pull requests・Actions・Issues を読める GitHub App のトークンか、fine-grained PAT を `GH_TOKEN` に渡す。

## 配信する（Cloudflare Workers）

`--live` を付けると、見るだけのページを、自分の Cloudflare にそのまま出せる形で書く。ボードを作ったり変えたりするボタンは出ない。概要の上に「いまの状況」（既定ブランチの CI、開いている PR、CI が落ちている PR、24 時間でマージした数、最後のリリース）が付き、1 分ごとに変わる。

```sh
bun run --bun sodatsu build --live   # sodatsu-live/ に書く
cd sodatsu-live
bunx wrangler@4 secret put GITHUB_TOKEN   # 初めの 1 回だけ
bunx wrangler@4 deploy
```

`wrangler` は Node 22.19 以上で動く。`GITHUB_TOKEN` は、読み取りだけの fine-grained PAT にする。Worker の秘密の値として Cloudflare に置かれ、ページには入らない。

- **見る人が増えても、GitHub を読む回数は増えない。** 読むのは 1 分に 1 回で、リポジトリ 10 個までが 1 回の問い合わせになる。その答えを 1 か所（Durable Object）に置き、全員に同じものを配る。
- **「いまの状況」のほかの数字は、作ったときのまま。** 新しくするには、CI で決まった時刻に `build --live` と `wrangler deploy` を動かす。新しいレポートが出ると、開いているページに知らせが出る。
- **読めないときは、前に読めたものを時刻と一緒に出す。** 5 分より古くなると、画面でそう断る。

### 費用

公開向けでは、レポートのファイルは Worker を通らないので、何回開いても無料。Worker を呼ぶのは「いまの状況」で、開いて見ている間、1 人につき 1 分におよそ 1 回。タブを隠している間は読まない。

| プラン        | Worker を呼べる回数                                  | 同時に見続けられる人の目安             |
| ------------- | ---------------------------------------------------- | -------------------------------------- |
| 無料          | 1 日 10 万回                                         | 1 日中なら 70 人ほど                   |
| 有料（月 $5） | 月 1,000 万回まで込み。その先は 100 万回につき $0.30 | 1,000 人が 1 か月ずっとで $10 ほど足す |

目安は、2026 年 12 月の [Cloudflare の料金](https://developers.cloudflare.com/workers/platform/pricing/)から計算したもので、実際の請求では確かめていない。無料の回数を使い切っても、レポートは見られる。「いまの状況」だけが、次の日（UTC）まで読めなくなる。

### Worker の設定

```ts
live: {
  name: 'my-dashboard', // Worker の名前。省くと sodatsu
  access: { team: 'acme', aud: '…' }, // 内側向けのとき
  wrangler: { routes: [{ pattern: 'dash.example.com', custom_domain: true }] }, // wrangler.jsonc に足すもの
},
```

`wrangler.jsonc` は作るたびに書き直すので、足したいものは `live.wrangler` に書く。

### 内側だけに見せる

`audience: 'internal'` では、[Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) を通った人にだけ見せる。`live.access` が無いと、出しても誰にも見せない。PR の題名も「いまの状況」に出る。

1. いちど `wrangler deploy` で出す。この時点では、誰が開いても 403 になる。
2. Cloudflare の画面で、その Worker の Access を「All traffic」で有効にし、見てよい人を決める。
3. できた Access のアプリケーションの AUD と、チームの名前（`<チーム>.cloudflareaccess.com`）を `live.access` に書き、作り直して出す。

内側向けでは、レポートのファイルも Worker を通すので、ページを開くのも回数に入る。

### 手元で試す

`sodatsu-live/.dev.vars` に `GITHUB_TOKEN=…` と書き、`bunx wrangler@4 dev` で開く。手元では 1 分ごとの読み直しは自動で動かないので、`curl http://localhost:8787/cdn-cgi/local/scheduled` で動かす。

## 数え方

- **直近とその前**: グラフの区切りが時間なら 24 時間、日なら 7 日、週なら 28 日。同じ長さの、その前と比べる。
- **変わった所**: 割合は 10 ポイント以上、時間や行数は 1.5 倍以上（CI の時間は 1.25 倍以上）変わったものだけを文にする。どちらかの数が 10 に届かなければ「数が足りない」と書く。最初の PR が新しく、その前の期間の 1 割より多くが欠けるリポジトリでは、比べずに、その訳を書く。言うのは変化までで、原因は書かない。
- **まとめのページの「全体」**: 元の PR や CI を合わせて計算し直す。リポジトリごとの中央値の平均ではない。PR の 8 割以上が 1 つのリポジトリに寄っていれば、そう書く。
- **少ない数**: まとめの表では、数えた数が 10 に届かない割合や中央値に、「33.3（3）」のように数を添える。
- **PR の観点**: 題名の先頭の絵文字（gitmoji）か、`feat:`・`fix(ui):` などの接頭辞。決まらなければラベル（bug、enhancement）で、機能か直しかだけを決める。題名に印を付けないリポジトリでは、`investments` に `{ name: '直し', title: /直す/, kind: '直し' }` のように `kind` を書く。当たった PR は、題名の印やラベルより先に、それで数える。手がかりが 1 本にも無ければ、0% ではなく、見分けられないと出す。
- **何のための PR か**: 次の順に当て、最初に決まったもので分ける。決まらないものは「その他」のまま残す。どれで決まったかは、レポートの「何を見て分けたか」に出る。AI は使わず、データをよそへ送らない。
  1. **題名の印**: 先頭の絵文字か、`feat:` のような接頭辞。
  2. **ラベル**: `bug`、`type: feature`、`documentation` などの単語。2 つのラベルが別のことを言っていれば使わない。`not a bug`、`needs tests` のようなものも使わない。
  3. **ブランチの名前**: `fix/login`、`alice/feat-x` など。
  4. **Issue や課題のラベル**: 本文に `Closes #12` などと書いた Issue と、`id` を書いた[外の課題](#外のデータ)。
  5. **変えたファイル**: 全部が文章ならドキュメント、全部がテスト、設定、変更履歴、生成物なら保守と改善。
  6. **題名の動詞**: `Fix …`、`Refactor …`、`Bump …` など。変えたファイルと食い違えば決めない。`Update`、`Remove`、`Add` は、直しにも設定にも使われるので手がかりにしない。
- **当てにしない手がかり**: 同じ `fix-…` というブランチでも、直しだけに使うリポジトリと、何にでも使うリポジトリがある。そこで、題名の印かラベルのある PR を答えにして、ほかの手がかりをリポジトリごとに答え合わせする。10 本以上で比べて、合っていたのが 8 割に届かなければ、その手がかりのその分け方は使わず、次の手がかりを見る。ラベルは、先に題名の印と比べる。使わなかったものは「このリポジトリでは当てにしなかった手がかり」の表に出る。印の付いた PR が少ないリポジトリでは働かない。
- **見分けの当たり具合**: 規則を作るときに見ていない公開リポジトリ 3 つで、入った PR を新しい方から 1,000 本ずつ、規則を変えずに一度だけ測った。印の付いた PR を半分に分け、片方で手がかりを答え合わせし、もう片方の印を隠して見分けさせ、入れ替えてもう一度測った。印の無い PR の当たり具合の目安で、印のある PR はその印で決まる。

  | リポジトリ      | 答えにした印 | 印のある PR | 決めた PR | 印と同じ | 答え合わせをしないとき |
  | --------------- | ------------ | ----------- | --------- | -------- | ---------------------- |
  | sveltejs/svelte | 題名の印     | 917 本      | 457 本    | 87%      | 468 本を決めて 87%     |
  | grafana/grafana | 題名の印     | 297 本      | 179 本    | 83%      | 232 本を決めて 67%     |
  | grafana/grafana | ラベル       | 258 本      | 145 本    | 94%      | 210 本を決めて 96%     |
  | ansible/ansible | ラベル       | 842 本      | 117 本    | 74%      | 385 本を決めて 60%     |

  答え合わせは、外れを減らす代わりに「その他」を増やす。ansible/ansible のように、決めた中でも 4 本に 1 本が外れるリポジトリもある。「新しい 20 本の見分け」を見て、合わなければ `investments` で決める。

- **何のためかのまとめ方**: 題名の観点は、新しい機能（機能、見た目、アクセシビリティ、多言語）、直し（不具合、セキュリティ）、保守と改善（速さ、テスト、設定、整理、依存関係など）、ドキュメントにまとめる。分け方は `investments` で変えられる。数えるのは PR の本数で、かかった手間ではない。
- **次の期間の見込み**: 直近と同じ長さで、最大 8 回分さかのぼり、25%点から 75%点までを幅にする。4 回分に届かないときと、直近がその幅から 2 倍より離れているときは出さない。大きな休みや人の増減は入らない。
- **ポイント**: 見積もりのラベルが付いた、入った PR と閉じた Issue、`points` のある[外の課題](#外のデータ)の合計。同じ仕事の 2 か所以上に見積もりを付けると、2 回数える。
- **重さ**: 生成物など、数えない種類を除いた行とファイルで決める。大は 1,000 行以上か 30 ファイル以上、小は 200 行未満で 5 ファイル以下、あとは中。
- **改善項目**: PR 本文の「変更内容 / Changes / What」の節にある、外側の箇条書きの数。節が無ければ 1。
- **デリバリーの 5 指標**: DORA の 5 つ。何をデプロイと数えるかは `deploys`、何を障害と数えるかは、`incident`（ラベル）か `files` の `incidents`（ファイル）で決める。どちらも無ければ、CI で代わりにする。
  - **デプロイの頻度**: 出せた回数。
  - **変更のリードタイム**: PR の最初のコミットから、マージの後で最初に出たデプロイまで。
  - **変更の失敗率**: 出した後に障害が立ったデプロイの割合。障害は、その前に最後に出たデプロイのせいとみなす。`incident` が無ければ、既定ブランチの CI が落ちた割合で代わりにする。
  - **復旧までの時間**: 障害の Issue が立ってから閉じるまで。Issue の無い障害の PR なら、開いてから入るまで。`incident` が無ければ、既定ブランチが赤くなってから緑に戻るまで。
  - **ファイルの障害**: 失敗率は始まりの時刻で、復旧は始まりから直るまでで数える。`fixedBy` がどの障害にも無ければ、やり直しのデプロイは、直しの PR だけのデプロイの割合で代わりにする。
  - **やり直しのデプロイ**: 障害の直し（ラベルの付いた PR か、障害の Issue を閉じる PR）が入ったデプロイの割合。`incident` が無ければ、直しの PR だけのデプロイの割合で代わりにする。前から決めていた直しも混ざるので、多めに出る。
  - **出せなかったデプロイ**: 途中で落ちたデプロイの割合。DORA の指標ではない。本番には出ていないので、失敗率には入れない。
- **いまの CI**: 既定ブランチで動いた回（push、定期、手で動かしたもの）の、ワークフローごとの最後の結果。設定の `ci` に関係なく全部を見る（`ci` を書いていれば、新しい方から 300 回まで）。取り消した回は飛ばす。「落ちたまま」は、続けて落ちた最初の回が終わってからの長さで、読んだ中に通った回が無ければ「以上」と書く。もう無いワークフローは出さず、止めてあるものは落ちているに数えない。レポートを作った時点の状態で、開いている間は変わらない。
- **不安定なジョブ**: 同じコミットで、落ちてから通ったジョブ。やり直した回と、同じコミットでもう一度走った回の、新しい方から 30 組を調べる。
- **CI が落ちた訳**: 落ちた回の、最初に落ちたジョブのログを、新しい方から 60 回まで読む。落ちた手順から、失敗らしい行だけを拾い、決まった言い回しで、テスト、型やビルド、整形や lint、依存関係、権限、メモリー、時間切れ、通信に分ける。決まらなければ手順の名前で分け、それでも決まらなければ「分からない」にする。目安で、AI は使わない。
  - 鍵、メールアドレス、IP アドレス、ホームのフォルダの名前、URL の `?` から後ろ、長い英数字は、拾った行を控えに書く前に伏せる。元のログは残さない。伏せ方は完全ではないので、公開のレポートには、`publish` に書いても出さない。
- **サイクルタイム**: PR の最初のコミットから、PR が入るまで。次の段階に分け、足すと全体になる。`workHours` を書かなければ、夜や休みの日も時間に入る。
  - **作業**: PR を開くまで。下書きで開いた PR は、下書きをやめるまで。
  - **最初のレビュー待ち**: そこから、ほかの人が最初にレビューするまで。
  - **レビュー**: 最後の承認まで。承認が無ければ、最後のレビューまで。
  - **マージ待ち**: そこから入るまで。
  - **レビューなしで入るまで**: ほかの人のレビューが無かった PR の、作業の後の時間。上の待ちとは混ぜない。
- **レビュー**: 出した人でない、ボットでもない人が、PR が入る前に付けたもの。AI が人のアカウントでレビューしていれば、人に数えられる。
  - **往復**: レビューしたコミットの種類の数。同じコミットを 2 回見ても 1 回。
  - **レビューに返すまで**: 最初のレビューから、出した人が次にコミットするか、コメントするまで。最初のレビューが承認なら数えない。
  - **いちばん多く見た人に集まった割合**: 1 人に偏っていないかを見る。まだ開いている PR と、入らずに閉じた PR のレビューも数える。名前は出さない。
- **ブランチ**: 先頭のコミットが、入った PR の最後のコミットと同じなら「残っている」。PR が無く、7 日より長くコミットの無いものを「止まっている」。コミットの日付は、PR の無いブランチ 100 本まで読む。
- **決めた目標**: 入った PR のうち、目標を守れたものの割合。レビューの無かった PR は、レビューまでの時間の目標には数えない。開いている PR は下書きを除いて見る。
- **DORA の群の目安**: 全期間の数字を、DORA の 2024 年の群の境目に当てる。頻度は毎日・毎週・毎月、リードタイムは 1 日・1 週間・1 か月、失敗率は 5%・20%、復旧は 1 時間・1 日・1 週間。数えた数が 10 に届かなければ、群は書かない。`incident` が無いときの失敗率と復旧は CI の数字なので、本番の障害で測った他所の数字とは、そのまま比べられない。
- **データが欠けたとき**: 上限で切れたか、読めなかったものがあれば、そのリポジトリのページの注意に書く。
- **CI が落ちた割合**: 落ちた回 ÷（通った回＋落ちた回）。時間切れと、始められなかった回も、落ちた回に入れる。取り消しと実行中は数えない。
- **CI の時間**: CI が始まってから終わるまで。一度で通った回だけで測る。落ちた回は途中で終わり、やり直した回は間が空くため。`ci` を省くと、ワークフローごとに 1 回と数える。
- **ジョブの時間**: 直近とその前から、それぞれ 50 回までを同じ間隔で選んで読む。「待ち」はジョブが始められるようになってから始まるまでで、`needs` で前のジョブを待った分は入らない。「最後に終わった割合」は、そのジョブが CI の終わりを決めた回の割合。始められるようになってから 1 分までに終わったジョブは、終わりを決めたとみなさない（どのジョブもそうなら、その中の最後）。ほかの結果を見るだけのジョブが、いつも最後になるため。
- **テストの数**: 1 回の CI に出てきた、名前の違うテストの数。環境を変えて同じテストを走らせたものは 1 つと数える。時間は、走らせた分を全部足す。
- **不安定なテスト**: 同じコミットの、同じ名前の成果物の中で、通ったことも落ちたこともあるテスト。やり直して通ったと書いてあるもの（Maven の `flakyFailure`）も入れる。成果物に残っている回だけで数えるので、落ちた回に残していなければ出ない。
- **カバレッジ**: 期間の終わりの値で比べる。成果物が 2 つ以上あれば、通った行がいちばん多いものを見出しに使う。違うものを見たければ、`artifacts` をその名前だけにする。「変わった所」には、2 ポイント以上動いたら出す。
- **一発で通った PR**: PR の CI が一度も落ちず、マージした後の既定ブランチの CI も落とさなかった PR。CI の回は、コミットの sha で PR に結ぶ。同じコミットが 2 つ以上の PR に入っているときは、走ったときに同じブランチから開いていた PR にする。force-push で消えたコミットの回は、走ったときに同じリポジトリの同じブランチから開いていた PR が 1 本だけなら、それに結ぶ。ブランチで結んだ回と、どの PR のものか決まらない回があれば、それぞれの割合をページの注意に書く。CI が走らなかった PR は数えない。
- **PR を使わずに入れた変更**: 既定ブランチの先頭から 1 つ目の親を辿り、入った順に並べる。マージなら 1 回、そうでなければコミット 1 つを、1 個の変更と数える。PR のマージのコミットと、PR にあるコミット（手元でマージして送ったもの、早送り）は PR に入れる。rebase で入れた PR は、並んだコミットの文が PR と同じ間だけ、その PR に入れる。残りが直接入れたもの。リポジトリの最初のコミットは除く。PR を途中からしか読んでいなければ、それより前は数えない。CI を落とした割合は、その変更のコミットで既定ブランチの CI が走ったものだけで測る。
- **CI が落ちてから通るまで**: PR の CI を、やり直す前の 1 回目の結果で数える。新しい方から 150 回まで。PR への結び方は「一発で通った PR」と同じ。
  - **どこで落ちたか**: 最初に落ちたジョブの、落ちた手順。時間切れなどで打ち切られたジョブがあり、その後に始まったジョブだけが落ちていれば、打ち切られたジョブの名前に「（打ち切り）」を付ける。
  - **何をして通ったか**: 落ちた回から、同じワークフローが次に通った回までに足したコミットで決める。足していなければ「やり直しただけ」、マージのコミットだけなら「取りこんだだけ」。落ちたコミットか通ったコミットが force-push で消えていれば、何を直したかは分からないので「コミットを作り直した」。あとは変えたファイルで、製品コード、テスト、ほかの順に見る。マージの中で一緒に直した分は見えない。
  - **やり直しも数えた、一発で通った PR**: 「一発で通った PR」から、1 回目が落ちて、やり直して通ったものを引いた割合。
- **マージの停滞**: PR が開いている間を、CI の記録から分かる状態に切る。重なったら、CI を待っている、CI が落ちたまま、既定ブランチの CI が落ちたまま、の順に取る。レビュー待ちとマージ待ちは「CI が通った後の待ち」に入る。リポジトリ全体の停滞は、開いている PR があるのに、何かが動いていた区切り（1 時間か 1 日）が 2 つ以上、マージの無いまま過ぎた所。夜や休みのように、何も起きていない区切りは数えない。
- **PR が待っているもの**: 開いている PR を、レポートを作った時点で、下書き、コンフリクト、CI が落ちている、直しを頼まれている、ほかの PR を待っている、CI を待っている、レビューを待っている、取りこみを待っている、マージの条件を待っている、の順に見て、最初に当たったものにする。どれでもなければ「マージできる」。GitHub がコンフリクトをまだ計算していなければ「分からない」。CI は最新のコミットで走った GitHub Actions だけで、ほかのサービスの検査は見ない。「マージの条件」は、要る承認か検査が足りないことまでしか分からない。
- **止まっている PR**: 7 日より長く、コミットも CI もレビューもコメントも無いもの。
- **Issue への返事**: 立てた人でもボットでもない人の、最初のコメント。`since` や `maxRows` で会話を全部は読めていない Issue は、返事が無いとは数えない。AI が人のアカウントで書いた返事は、人の返事になる。
- **すぐ書き直された行**: 既定ブランチの履歴を順に当てて、入ってから 14 日（グラフの区切りが時間なら 24 時間）の間に消えたか書き換わった行の割合。期間がまだ終わっていない行は、分母にも入れない。PR の途中の書き直しは入らず、ファイルの中で動かした行は入る。
- **変えた行の内訳**: 既定ブランチの変更を、新しく増えた行、入って 14 日（区切りが時間なら 24 時間）以内の行の書き直し、それより古い行の書き直しに分ける。10 行を 12 行に書き換えたら、書き直しが 10 行、増えた行が 2 行。最初に全部を入れたコミットも「増えた行」になる。`clone` が要る。
- **ファイルの行と変更**: 行は、文字のファイルの改行で数え、空の行も入る。言語は名前の終わりだけで決め、中身は見ない。変更は、既定ブランチに入った PR か直接の変更 1 つを 1 回とし、名前が変わったファイルは続けて数える。全部の履歴がある `clone` が無ければ、入った PR のファイルだけで数え、そう書く。増え方は、最初から今までを 24 までに分けた時刻の版を、数え直したもの。
- **依存パッケージ**: `package.json`、`Cargo.toml`、`go.mod`、`pyproject.toml`、`requirements*.txt` に書いてあるもの。入る数は、`bun.lock`、`package-lock.json`、`yarn.lock`、`pnpm-lock.yaml`、`Cargo.lock`、`go.sum`、`poetry.lock`、`uv.lock` から数える。
- **ビルドした物**: CI の成果物は、既定ブランチの回のものだけを、新しい方から 2,000 個まで見る。名前に付いた sha や長い番号は外して、同じ物とみなす。大きさは GitHub が縮めた後のもの。npm は展開した大きさで、使うパッケージの分は入らない。
- **リリースの中身**: PR を、マージの後で最初に出たリリースに入れる。版の系列が 2 つ以上あっても、時刻だけで分ける。GitHub の Releases が 1 つも無ければ、タグで数える。タグの時刻は、指すコミットの時刻。GitHub の GraphQL が使えないときは、既定ブランチに無いコミットを、版の新しい方から 50 個まで読み、残りは数を書く。`maxPulls` などで PR を途中までしか読んでいなければ、古いリリースの中身は空にする。
- **マイルストーンの見込み**: 残りを、直近 6 週の週ごとに閉じた数（少なめの週と多めの週）で割っただけの予測。3 週間と 5 件に届かないときと、`maxPulls` などで一部の PR しか読んでいないときは書かない。
- **AI の作業時間**: コミットの `AI-Work` の行に記録したものだけ。記録の無い PR を推定で埋めない。
- **AI のツールとモデル**: `AI-Work` の行、`Co-authored-by` などの署名、`standard({ ai: { tools, models } })` で決めたラベルの順に見て、最初に分かったものにする。ツールは、どれも無ければブランチの名前（`claude/`、`codex/` など）で決める。
- **モデルの差**: 同じ日に開いた、同じ重さの PR の中だけで比べる。偶然でも動く幅（95% ほど）より小さければ「差があるとは言えない」と書く。差があっても、任せた仕事の違いは残る。
- **テストも一緒に変えた PR**: 機能と直しの PR のうち、「テスト・計測」のファイルも変えたもの。
- **AI が関わった PR**: ボットが出したか、コミットの `Co-authored-by` に AI の名前がある PR。使われ方の数字で、良し悪しではない。
- **Issue とのつながり**: PR 本文の `Closes #12`、`Fixes owner/name#12`、`Resolves https://github.com/owner/name/issues/12` のような書き方から読む。ほかのリポジトリの Issue と、コードやコメントの中に書いたものは読まない。
- **頼みごと**: 上のつながりから Issue を辿り（2 つ以上あれば、始めに書いてあるもの）、Issue ができた時刻を始まりにする。

## AI の作業時間を記録する

AI がコミットの末尾に 1 行書き、`ai-work` が PR ごとにまとめる。

```text
AI-Work: tool=claude-code; model=claude-opus-5-6; active=754s
```

- `tool` だけが必須。どのツールからでも書ける。モデルを途中で替えたら、モデルごとに 1 行。コミットに書けないツールは、同じ行を PR の本文に書く。コミットにあれば、本文は見ない。
- `active` は、ツールが動いていた長さ（秒）。AI の自己申告ではなく、フックで測る。考える、道具を動かす、CI を待つ間も番が続いていれば入る。番と番の間、人の許可を待っていた間、最後のコミットの後は入らない。
- 始まりと終わりの時刻は書かない。動き始めは、人が頼んだ時刻とほぼ同じになるため。

書くのは、一緒に入る `sodatsu-ai-work` コマンド。このリポジトリの [`.claude/settings.json`](.claude/settings.json)、[`.codex/hooks.json`](.codex/hooks.json) の `src/record.ts` を呼ぶ行が、そのまま例になる（`bun …/src/record.ts` を `bun run --bun sodatsu-ai-work` に読みかえる）。git のフックは、次の 2 つを `.git/hooks/` か `core.hooksPath` のフォルダに置き、`chmod +x` を付ける。

```sh
#!/bin/sh
# prepare-commit-msg
bun run --bun sodatsu-ai-work prepare "$1" || true
```

```sh
#!/bin/sh
# post-commit
bun run --bun sodatsu-ai-work committed || true
```

フックを管理する道具を使っているなら、そこから同じ 2 つを呼ぶ。このリポジトリは lefthook で呼んでいる（[`lefthook.yml`](lefthook.yml)）。

| コマンド                                  | 呼ぶ所                                                                                                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sodatsu-ai-work hook --tool claude-code` | Claude Code のフック（`UserPromptSubmit`・`PreToolUse`・`PostToolUse`・`PostToolUseFailure`・`PermissionRequest`・`Stop`・`StopFailure`・`Interrupt`・`SessionEnd`） |
| `sodatsu-ai-work hook --tool codex`       | Codex のフック（`UserPromptSubmit`・`PreToolUse`・`PostToolUse`・`PermissionRequest`・`Stop`・`Interrupt`・`SessionEnd`）                                            |
| `sodatsu-ai-work prepare "$1"`            | git の `prepare-commit-msg`                                                                                                                                          |
| `sodatsu-ai-work committed`               | git の `post-commit`                                                                                                                                                 |

- Claude Code と Codex のコミットは、ツールが渡す環境変数で見分ける。ほかのツールは、フックに当たるところから同じ形の JSON を渡し、コミットのときに環境変数 `AI_WORK_SESSION=<ツール>:<セッションの id>` を渡す。
- Codex は、フォルダとフックを信頼するまでフックを動かさない（[決まり](https://learn.chatgpt.com/docs/hooks.md)）。最初に `/hooks` で中身を見て許す。
- Codex の砂場（`workspace-write`）は、ふつうは `.git` にも書けないので、コミットは許可を取って砂場の外で動く。`writable_roots` に `.git` を足して砂場の中でコミットするなら、`~/.cache/ai-work` も足す。足していないと、同じ時間を 2 回書かないように、時間の無い行になる。
- フックが動いていないと、時間の無い `AI-Work: tool=claude-code` だけを書く。途中で届かなくなったら、それまでに測った分だけを書く。

フックが動くかは、Claude Code の始め方で決まる（[設定の決まり](https://code.claude.com/docs/en/settings#settings-in-cloud-sessions)）。手元でこのフォルダから始めたときと、クラウドでこのリポジトリだけを選んだときは動く。クラウドで複数のリポジトリを選んだときと、プロジェクトのクラウドのスレッドでは動かない。手元で始めたときは 2.1.358 の CLI（`claude -p`）で、時間とモデルがコミットに載るのを確かめた。クラウドの分はドキュメントの記述で、まだ見ていない。

Codex は 0.180.0 の CLI で、`codex exec` と対話の画面の両方を動かして確かめた。デスクトップのアプリ、IDE の拡張、クラウドの Codex は確かめていない。

どちらも、モデルの返事だけは、決めた返事を返す手元のサーバーで代わりにした。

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
bun run fmt            # 整形
bun run check          # 整形、lint、型、試験
bun run test:package   # 公開する形で空のプロジェクトに入れ、Bun で動かす
bun src/cli.ts build --repo acme/web
bun scripts/demo.ts /tmp/demo   # 作り物のデータのレポートを書く。GitHub は読まない
```

PR を出すと、そのコードで作った作り物のデータのレポートが <https://aozame-io.github.io/sodatsu/> の `pr/<番号>/` に出て、リンクが PR のコメントに付く。`main/` と見くらべられる。フォークからの PR は、作れるかを見るだけで公開しない。

Bun は 1.5.0 以上を使う。`bun install` が git のフックも入れる（[`lefthook.yml`](lefthook.yml)）。コミットの前に整形と lint、push の前に型を確かめ、AI の作業時間をコミットに書く。前から持っているクローンで `core.hooksPath` のエラーが出たら、`git config --unset core.hooksPath` の後に `bunx --bun lefthook install` を動かす。

整形や lint の決まりは [@aozame/dev-tools](https://www.npmjs.com/package/@aozame/dev-tools) から読む。ここだけで変えるときは、設定のファイルに理由も書く。`for` や `while` は使わず、`map` や `filter` で書く。順番に読むときなど、要るときは理由を書く。

```ts
// oxlint-disable-next-line no-restricted-syntax -- 短いページが来るまで、次のページを読む
```

[MIT](LICENSE)
