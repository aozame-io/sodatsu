# はじめての sodatsu

sodatsu を入れて、自分のリポジトリのレポートを出し、読んで、自分用に変えるまでの案内。上から順に進めれば、1 から 3 で最初のレポートが読める。4 から先は、要る所だけでよい。

設定の全部の項目と、数字の数え方は [README](../README.md) にある。

1. [入れる](#1-入れる)
2. [レポートを出す](#2-レポートを出す)
3. [レポートを読む](#3-レポートを読む)
4. [自分用に変える](#4-自分用に変える)
5. [自分の指標を足す](#5-自分の指標を足す)
6. [毎日作る、知らせる](#6-毎日作る知らせる)
7. [困ったとき](#7-困ったとき)

## 1. 入れる

要るものは 2 つ。

- [Bun](https://bun.sh) 1.5.0 以上
- GitHub を読む手段。[`gh`](https://cli.github.com) を入れて `gh auth login` を済ませておく。`gh` が無ければ、環境変数 `GH_TOKEN` にトークンを入れる

sodatsu はまだ npm に出していない。npm に同じ名前のものがあっても別物なので、このリポジトリから固めて入れる。

```sh
# sodatsu のリポジトリで
bun install
bun pm pack   # sodatsu-0.0.0.tgz ができる
```

次に、レポートを作る場所を用意する。見たいリポジトリの中でも、空のフォルダでもよい。空のフォルダなら、先に `package.json` を作る。

```sh
mkdir my-report && cd my-report
echo '{ "private": true }' > package.json
```

できた `sodatsu-0.0.0.tgz` をそこへ移し、入れる。

```sh
bun add -d ./sodatsu-0.0.0.tgz
```

git で管理しているフォルダなら、`.gitignore` に次の 3 つを足す。

```text
.sodatsu-cache
sodatsu-report
sodatsu-data
```

## 2. レポートを出す

`acme/web` を、見たいリポジトリに置き換えて動かす。

```sh
bun run --bun sodatsu build --repo acme/web
```

`Script not found "sodatsu"` と出たら、まだ入っていない。`bunx sodatsu` は npm の同じ名前のものを取りに行くので、代わりに使わない。

非公開リポジトリなら `--internal` を付ける。付けないと、誰が見てもよいレポートを作ろうとして、書き出さずに止まる。

```sh
bun run --bun sodatsu build --repo acme/web --internal
```

終わると `sodatsu-report/` ができる。`index.html` をブラウザーで開く。サーバーは要らない。

初回は PR を 1 本ずつ読むので時間がかかる。PR が 500 本ほどのリポジトリで試したときは、3 分半だった。読んだものは `.sodatsu-cache/` に控え、2 回目からは、閉じた PR や終わった CI のジョブを読み直さない。

## 3. レポートを読む

### 最初の画面

最初に開くのは「概要」で、上から順に次のことが分かる。

1. **速くなったか。** PR を開いてからマージまでの中央値を、前と比べて 1 文で言う。
2. **何を待っていたか。** PR が開いていた時間のうち、CI を待っていた、CI が落ちたままだった、通った後に待っていた、などの割合。
3. **ほかの数字。** 悪くなったものが上に来る。行を開くと、動きと PR と、くわしい指標へのリンクが出る。

どの数字も、「直近」と「その前」を並べ、大きく動いたものに `悪くなった` などの印を付ける。画面の上のボタンで、比べる長さを変えられる。最初の長さは、リポジトリの歴史の長さで決まる。

| 読んだ期間   | 直近の長さ | 比べる相手       |
| ------------ | ---------- | ---------------- |
| 7 日まで     | 24 時間    | その前の 24 時間 |
| 120 日まで   | 7 日       | その前の 7 日    |
| それより長い | 28 日      | その前の 28 日   |

### ほかのページ

| ページ | 使うとき                                                                       |
| ------ | ------------------------------------------------------------------------------ |
| PR     | いつ何が入り、いつ CI が壊れていたかを追いたい。時間のかかった PR を見つけたい |
| 指標   | 指標を 1 つずつ、くわしく見たい                                                |
| ボード | いつも見る数字を決めて、並べておきたい                                         |

広い画面では、ページの一覧が左に出る。右の縁をドラッグすると幅が変わり、左上のメニューのボタンでアイコンだけにたためる。縁を左端まで寄せてもたためる。幅とたたんだ状態はブラウザに残り、次に開いたときも同じになる。

「PR」は PR とコミットの題名と時刻を使うので、`--internal` を付けたレポートにだけ出る。

### 知りたいことから探す

どれも「指標」の中にある節の名前。右の目次から飛べる。

| 知りたいこと                                  | 見る節                       |
| --------------------------------------------- | ---------------------------- |
| PR が入るまでの、どこで時間がかかっているか   | サイクルタイム、マージの停滞 |
| レビューが回っているか                        | レビュー                     |
| CI が遅いのは、どのジョブか                   | CI の時間                    |
| CI がどこで落ち、何をして通ったか             | CI が落ちてから通るまで      |
| AI に任せた PR が、やり直しなしで通っているか | PR の通り方                  |
| 新機能と直しに、どう力を配っているか          | 開発の速さと、力の配り方     |
| リリースが安定しているか                      | デリバリーの 5 指標（DORA）  |

使っていないもの（Issue やリリースなど）の節は出ない。

### 読み違えないために

- **「悪くなった」は、数字が動いた向き。** 原因も、良し悪しの理由も言っていない。大きな機能をまとめて入れた週なら、PR の行数は増えて当たり前。印が付いたら、くわしい指標とそのころの PR を見て、自分で決める。
- **小さな動きには印を付けない。** `悪くなった` や `良くなった` が付くのは、割合が 10 ポイント以上、時間や行数が 1.5 倍以上（CI の時間は 1.25 倍以上）動いたものだけ。ほかは `大きな変化なし` として、表の下のほうに並ぶ。
- **数が少ないと比べない。** 直近とその前のどちらかが 10 に届かなければ、「変わった」とは言わない。始めたばかりのリポジトリで「速くなったかは、まだ比べられない」と出るのは、このため。
- **速さは価値ではない。** マージした PR の数は、細かく分ければ増える。ほかのチームとではなく、前の自分たちと比べる。
- **人を比べるのには使わない。** 個人ごとの点数や順位は、わざと出していない。
- **「読むときの注意」も見る。** 読めなかったデータや、推し量って数えた所が書いてある。

数え方が気になったら、README の[数え方](../README.md#数え方)で確かめる。

## 4. 自分用に変える

### 画面で変える

まず画面で試すのが早い。「ボード」を開き、「パネルを足す」と「並べ替える」で、見たいものだけにする。

変えた形は、その端末にだけ残る。みんなの最初の形にするには、「ボード」の「…」から「設定ファイル」を開き、中身を次の `view` に貼る。

### 設定ファイルに書く

同じ指定を毎回打たなくて済むように、`sodatsu.config.ts` を置く。初めは、これくらいでよい。

```ts
import { defineConfig } from 'sodatsu';

export default defineConfig({
  audience: 'internal', // 内側の人だけが見る。公開するなら、この行を消す
  tz: 9, // 日本時間で書く
  repos: ['acme/web'],
  view: { goals: { ciTime: 5 } }, // PR の CI が 5 分を越えたら、「ボード」で印を付ける
});
```

あとは `bun run --bun sodatsu build` だけで動く。

よく足すものは次のとおり。

| したいこと                                  | 書くもの                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 複数のリポジトリをまとめて見る              | `repos: ['acme/web', 'acme/api']`。`index.html` がまとめのページになり、同じ画面でリポジトリを比べられる |
| CI の数字を、検査のワークフローだけで数える | `repos: [{ repo: 'acme/web', ci: 'ci.yml' }]`                                                            |
| 決めた目標を守れているか見る                | `repos: [{ repo: 'acme/web', goals: { reviewHours: 4, lines: 400 } }]`                                   |
| 夜と休みの日を、待ち時間に入れない          | `repos: [{ repo: 'acme/web', workHours: { from: 9, to: 18 } }]`                                          |
| 本番の障害で失敗率を出す                    | `repos: [{ repo: 'acme/web', incident: 'incident' }]`。障害に付けているラベルの名前を書く                |
| 要らない指標を外す                          | `plugins: standard({ without: ['outcome'] })`。`standard` も `sodatsu` から読む                          |

全部の項目は README の[設定](../README.md#設定)、指標の名前は[指標を選ぶ](../README.md#指標を選ぶ)にある。

## 5. 自分の指標を足す

標準に無い数字は、プラグインとして書く。標準の指標と同じ画面に並び、「ボード」にも置ける。

例として、1,000 行以上の PR がどれくらいあるかを出す。`big-pulls.ts` を作る。

```ts
// big-pulls.ts
import { byBucket, changes, definePlugin, percent, type Pull } from 'sodatsu';

// 生成物などを除いて、1,000 行以上変えた PR
const isBig = (pr: Pull) => pr.netAdditions + pr.netDeletions >= 1000;
const share = (pulls: Pull[]) => ({
  value: percent(pulls.filter(isBig).length, pulls.length),
  count: pulls.length,
});

export const bigPulls = definePlugin({
  name: 'big-pulls',
  title: '大きすぎる PR',
  group: '量と大きさ',

  // GitHub から読んで、数える材料にする
  async collect({ repo, period }) {
    const merged = (await repo.pulls()).filter((pr) => pr.merged !== null);
    const between = ([from, to]: readonly [number, number]) =>
      merged.filter((pr) => pr.merged! > from && pr.merged! <= to);
    return { merged, last: share(between(period.last)), prev: share(between(period.prev)) };
  },

  // 画面に出すパネル
  panels: ({ merged, last, prev }, { period }) => [
    {
      type: 'stat',
      label: '1,000 行以上の PR',
      value: last.value,
      unit: '%',
      hint: `直近${period.label}に入った ${last.count} 本のうち`,
      compare: { prev: prev.value, better: 'down' },
    },
    {
      type: 'bars',
      title: `${period.bucketLabel}ごとの、1,000 行以上の PR`,
      unit: '本',
      points: byBucket(merged, (pr) => pr.merged!, period).map(({ label, items }) => ({
        label,
        value: items.filter(isBig).length,
      })),
    },
  ],

  // 大きく動いたときだけ「変わった所」に出す文
  findings: ({ last, prev }, { period }) =>
    changes(
      [
        {
          label: '1,000 行以上の PR の割合',
          kind: 'percent',
          unit: '%',
          better: 'down',
          last,
          prev,
        },
      ],
      period.label,
    ),
});
```

設定に足す。

```ts
// sodatsu.config.ts
import { defineConfig, standard } from 'sodatsu';

import { bigPulls } from './big-pulls.ts';

export default defineConfig({
  tz: 9,
  repos: ['acme/web'],
  plugins: [...standard(), bigPulls],
  publish: ['big-pulls'],
});
```

`publish` は、公開のレポートに出してよい自作の指標の名前。書かないと、公開のレポートには出ない。`audience: 'internal'` なら要らない。

作り直すと、「指標」に「大きすぎる PR」が増える。割合が 10 ポイント以上動けば、「変わった所」にも出る。使えるパネルの種類と、読めるデータは README の[プラグイン](../README.md#プラグイン)にある。

自分で数えるなら、レポートを作らずに、データだけを JSON Lines で取り出すこともできる（[データだけを取る](../README.md#データだけを取る)）。

## 6. 毎日作る、知らせる

CI で定期的に作るときは、README の[CI で作る](../README.md#ci-で作る)の手順を、`schedule` で動くワークフローに入れる。

```yaml
on:
  schedule:
    - cron: '0 22 * * *' # 日本時間の朝 7 時
  workflow_dispatch: # 手でも動かせるようにする
```

できたレポートをどこに置くかは、使う人が決める。sodatsu はどこへも送らない。

- **GitHub Pages に置く**: ふつうは誰でも見られる。公開してよいレポートだけにする。
- **内側だけで見る**: 見てよい人だけが開ける場所に置く。GitHub Actions の成果物なら、そのリポジトリを読める人だけが落とせる。公開リポジトリの成果物は、GitHub にログインした人なら誰でも落とせるので、内側のレポートを置かない。
- **チャットに知らせる**: 変わった所だけの短い文面が `digest.txt` にできる。送り方は README の[知らせる](../README.md#知らせる)。

## 7. 困ったとき

| 起きたこと                                           | すること                                                                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 「非公開なので、公開向けには出せない」で止まる       | 内側だけで見るなら `--internal` を付けるか、設定に `audience: 'internal'` を書く                                                  |
| 「API の回数の上限に当たった」で止まる               | 書かれた時刻の後に、同じコマンドをもう一度動かす。続きから読む。`--wait` を付けると、戻るまで待つ                                 |
| 「repos が空」と出る                                 | `--repo` を付けるか、設定の `repos` に書く                                                                                        |
| レポートはできたのに、終了コードが 1                 | 指標のどれかが落ちた。訳はログに、名前と一緒に出る。残りの指標は読める                                                            |
| 自作の指標が出ない                                   | 公開のレポートなら、`publish` に名前を書く                                                                                        |
| 「PR」が無い                                         | 公開のレポートには出ない。`--internal` を付ける                                                                                   |
| `Module type of … is not specified` という注意が出る | Node で動かすと出る。`package.json` に `"type": "module"` を書く。無くても動く                                                    |
| 人がマージした数が出ない                             | AI も人のアカウントでマージできるので、アカウントだけでは分からない。人がマージする PR にラベルを決めて、`humanMergeLabel` に書く |

オプションの一覧は `bun run --bun sodatsu --help` で出る。
