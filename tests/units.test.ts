import { expect, test } from 'bun:test';

import { roundHours } from '../src/math.ts';
import { amountText } from '../src/units.ts';

test('1 時間より短い「時間」は、0 と丸めずに分で書く', () => {
  const written = [0, 0.004, 0.05, 0.5, 0.999, 1, 2.34, 30].map((hours) =>
    amountText(roundHours(hours) ?? 0, '時間'),
  );
  expect(written).toEqual(['0分', '0.2分', '3分', '30分', '1時間', '1時間', '2.3時間', '30時間']);
});
