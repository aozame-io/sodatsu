import { describe, expect, test } from 'bun:test';

import { readReports } from '../src/data/reports.ts';
import { timeOf } from '../src/data/results.ts';
import { unzip } from '../src/data/zip.ts';
import { zip } from './zip.ts';

const read = (...texts: string[]) =>
  readReports(texts.map((text, i) => ({ name: `${i}.xml`, text })));

describe('ファイルを読む', () => {
  test('JUnit の結果と、記号の戻し方。CDATA と注釈の中のタグは数えない', () => {
    const { tests } = read(`<?xml version="1.0"?>
      <testsuites><testsuite name="a" time="9">
        <testcase classname="a.test.ts" name="1 &lt; 2 &amp;&amp; &#x3042;" time="1,000.5" />
        <!-- <testcase name="消した" /> -->
        <testcase classname="a.test.ts" name="落ちる > 中"><failure message="a > b"><![CDATA[<testcase name="にせ"/>]]></failure></testcase>
        <testcase name='飛ばす' file="b.ts" time=""><skipped/></testcase>
        <testcase classname="外" file="c.ts" name="揺れる" time="0"><flakyFailure>x</flakyFailure><system-out>y</system-out></testcase>
        <testcase file="/home/x/d.ts" name="だめ"><rerunFailure/><error/></testcase>
      </testsuite></testsuites>`);
    expect(tests).toEqual([
      { suite: 'a.test.ts', name: '1 < 2 && あ', status: 'passed', seconds: 1000.5 },
      { suite: 'a.test.ts', name: '落ちる > 中', status: 'failed', seconds: null },
      { suite: 'b.ts', name: '飛ばす', status: 'skipped', seconds: null },
      { suite: 'c.ts › 外', name: '揺れる', status: 'flaky', seconds: 0 },
      { suite: '', name: 'だめ', status: 'failed', seconds: null },
    ]);
  });

  test('テストが 1 つも無い回と、テスト結果の無い回は別', () => {
    expect(read('<testsuites/>').tests).toEqual([]);
    expect(read('<html></html>', 'ただの文').tests).toBeNull();
  });

  test('LCOV は、分けて走らせたものを行ごとに合わせる', () => {
    const one = 'TN:\nSF:a.ts\nDA:1,1\nDA:2,0\nBRDA:1,0,0,1\nBRDA:1,0,1,-\nend_of_record\n';
    const two =
      'SF:a.ts\r\nDA:1,0\r\nDA:2,3\r\nBRDA:1,0,1,0\r\nend_of_record\r\nSF:b.ts\r\nDA:1,0\r\nend_of_record\r\n';
    expect(read(one, two).coverage).toEqual({
      lines: { covered: 2, total: 3 },
      branches: { covered: 1, total: 2 },
    });
  });

  test('Cobertura は、メソッドの中の行を 2 回数えない', () => {
    const { coverage } =
      read(`<coverage line-rate="0.5"><packages><package><classes><class filename="a.py">
      <methods><method name="f"><lines><line number="1" hits="1"/></lines></method></methods>
      <lines><line number="1" hits="1" branch="true" condition-coverage="50% (1/2)"/><line number="2" hits="0"/></lines>
    </class></classes></package></packages></coverage>`);
    expect(coverage).toEqual({
      lines: { covered: 1, total: 2 },
      branches: { covered: 1, total: 2 },
    });
  });

  test('Istanbul の合計。同じ結果の LCOV があれば、そちらだけを使う', () => {
    const summary = {
      name: 'coverage-summary.json',
      text: JSON.stringify({ total: { lines: { total: 10, covered: 9 } } }),
    };
    expect(readReports([summary]).coverage).toEqual({
      lines: { covered: 9, total: 10 },
      branches: null,
    });
    const lcov = { name: 'lcov.info', text: 'SF:a\nDA:1,1\nend_of_record' };
    expect(readReports([summary, lcov]).coverage?.lines).toEqual({ covered: 1, total: 1 });
    expect(readReports([{ name: 'a.json', text: '{' }])).toEqual({ tests: null, coverage: null });
  });

  test('Istanbul の細かいほうは、文の始まる行で数え、分けたものを合わせる', () => {
    const file = (s: number[], b: number[]) => ({
      name: 'coverage-final.json',
      text: JSON.stringify({
        '/a.ts': {
          statementMap: Object.fromEntries([1, 1, 2, 3].map((line, i) => [i, { start: { line } }])),
          s: Object.fromEntries(s.entries()),
          b: { 0: b },
        },
      }),
    });
    expect(readReports([file([0, 1, 0, 0], [1, 0]), file([0, 0, 2, 0], [1, 0])]).coverage).toEqual({
      lines: { covered: 2, total: 3 },
      branches: { covered: 1, total: 2 },
    });
  });

  test('zip は、要るファイルだけを広げる。壊れていれば落ちる', async () => {
    const bytes = zip({ 'a/junit.xml': 'あ'.repeat(1000), 'video.webm': 'x' });
    expect(await unzip(bytes, (name) => name.endsWith('.xml'))).toEqual([
      { name: 'a/junit.xml', text: 'あ'.repeat(1000) },
    ]);
    await expect(unzip(bytes.slice(0, 40), () => true)).rejects.toThrow('zip ではない');
  });

  test('フォルダの名前の時刻', () => {
    const at = Date.parse('2026-06-09T10:30:00Z');
    expect(
      ['2026-06-09T10-30-00Z', '2026-06-09T10:30Z', '2026-06-09T19-30-00+0900'].map(timeOf),
    ).toEqual([at, at, at]);
    expect(timeOf('2026-06-09')).toBe(Date.parse('2026-06-09T00:00:00Z'));
    expect(['abcdef1', '2026-13-01', 'latest'].map(timeOf)).toEqual([null, null, null]);
  });
});
