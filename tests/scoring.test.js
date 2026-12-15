import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DIFFICULTY_CONFIG,
  DIFFICULTY_ORDER,
  TIME_FACTOR_FLOOR,
  calculateScore,
  formatTime,
  getDifficultyConfig,
  getNextTarget,
  isDifficulty,
  previewScore,
} from '../js/scoring.js';

test('難度設定與基礎分符合規格', () => {
  assert.deepEqual([...DIFFICULTY_ORDER], ['easy', 'normal', 'hard', 'expert', 'master']);
  assert.equal(TIME_FACTOR_FLOOR, 0.4);

  const expectedBase = {
    easy: 1000,
    normal: 2000,
    hard: 3500,
    expert: 5000,
    master: 7500,
  };
  for (const difficulty of DIFFICULTY_ORDER) {
    const config = getDifficultyConfig(difficulty);
    assert.equal(config, DIFFICULTY_CONFIG[difficulty]);
    assert.equal(config.baseScore, expectedBase[difficulty]);
    assert.equal(config.minTimeFactor, 0.4);
    assert.ok(Object.isFrozen(config));
    assert.ok(config.timeDecaySeconds > 0);
    assert.ok(config.errorPenalty > 0);
    assert.ok(config.hintPenalty > 0);
    assert.equal(isDifficulty(difficulty), true);
  }
  for (const difficulty of ['easy', 'normal', 'hard', 'expert', 'master']) {
    assert.equal(DIFFICULTY_CONFIG[difficulty].label.length >= 2, true);
  }

  assert.equal(isDifficulty('Easy'), false);
  assert.equal(isDifficulty(''), false);
  assert.equal(isDifficulty('__proto__'), false);
  assert.equal(isDifficulty(null), false);
  assert.throws(() => getDifficultyConfig('insane'), RangeError);
  assert.throws(() => calculateScore({ difficulty: 'insane' }), RangeError);
});

test('零花費時間且無錯誤提示時可取得完整基礎分', () => {
  for (const difficulty of DIFFICULTY_ORDER) {
    const config = getDifficultyConfig(difficulty);
    const detail = calculateScore({
      difficulty,
      elapsedMs: 0,
      errors: 0,
      hints: 0,
    });
    assert.equal(detail.timeFactor, 1);
    assert.equal(detail.timeAdjustedScore, config.baseScore);
    assert.equal(detail.errorDeduction, 0);
    assert.equal(detail.hintDeduction, 0);
    assert.equal(detail.rawScore, config.baseScore);
    assert.equal(detail.score, config.baseScore);
  }
});

test('時間越短分數越高，時間係數線性衰減並在 40% 觸底', () => {
  const halfDecayMs = (getDifficultyConfig('hard').timeDecaySeconds * 1000) / 2;
  const halfDetail = calculateScore({ difficulty: 'hard', elapsedMs: halfDecayMs });
  assert.ok(Math.abs(halfDetail.timeFactor - 0.7) < 1e-9);
  assert.equal(halfDetail.timeAdjustedScore, 2450);
  assert.equal(halfDetail.score, 2450);

  const decayMs = getDifficultyConfig('easy').timeDecaySeconds * 1000;
  const atDecay = calculateScore({ difficulty: 'easy', elapsedMs: decayMs });
  assert.equal(atDecay.timeFactor, 0.4);
  assert.equal(atDecay.timeAdjustedScore, 400);
  assert.equal(atDecay.score, 400);

  const beyondDecay = calculateScore({ difficulty: 'easy', elapsedMs: decayMs * 10 });
  assert.equal(beyondDecay.timeFactor, 0.4);
  assert.equal(beyondDecay.timeAdjustedScore, 400);
  assert.equal(beyondDecay.score, 400);

  for (const difficulty of DIFFICULTY_ORDER) {
    const config = getDifficultyConfig(difficulty);
    const decay = config.timeDecaySeconds * 1000;
    const times = [0, decay * 0.1, decay * 0.35, decay * 0.6, decay, decay * 2];
    const scores = times.map(
      (elapsedMs) => calculateScore({ difficulty, elapsedMs }).score,
    );
    for (let index = 1; index < scores.length; index += 1) {
      assert.ok(scores[index - 1] >= scores[index], `${difficulty} 分數未隨時間遞減`);
    }
    assert.ok(scores[0] > scores[1]);
    assert.ok(scores[1] > scores[2]);
    assert.ok(scores[2] > scores[3]);
    assert.ok(scores[3] > scores[4]);
    assert.equal(scores[4], scores[5]);
    assert.equal(scores[4], Math.round(config.baseScore * 0.4));
  }
});

test('錯誤與提示各自扣分，且明細欄位一致', () => {
  const detail = calculateScore({
    difficulty: 'easy',
    elapsedMs: 0,
    errors: 2,
    hints: 1,
  });
  assert.equal(detail.baseScore, 1000);
  assert.equal(detail.errorDeduction, 80);
  assert.equal(detail.hintDeduction, 70);
  assert.equal(detail.timeAdjustedScore, 1000);
  assert.equal(detail.rawScore, 850);
  assert.equal(detail.score, 850);
  assert.equal(detail.errors, 2);
  assert.equal(detail.hints, 1);

  const normal = calculateScore({
    difficulty: 'normal',
    elapsedMs: 900_000,
    errors: 3,
    hints: 2,
  });
  const config = getDifficultyConfig('normal');
  assert.equal(normal.timeFactor, 0.7);
  assert.equal(normal.timeAdjustedScore, Math.round(2000 * 0.7));
  assert.equal(normal.errorDeduction, 3 * config.errorPenalty);
  assert.equal(normal.hintDeduction, 2 * config.hintPenalty);
  assert.equal(
    normal.score,
    Math.max(
      0,
      normal.timeAdjustedScore - normal.errorDeduction - normal.hintDeduction,
    ),
  );
});

test('分數最低為 0 分，不會出現負分', () => {
  const detail = calculateScore({
    difficulty: 'master',
    elapsedMs: getDifficultyConfig('master').timeDecaySeconds * 1000 * 3,
    errors: 9999,
    hints: 9999,
  });
  assert.ok(detail.rawScore < 0);
  assert.equal(detail.score, 0);

  const easy = calculateScore({ difficulty: 'easy', elapsedMs: 0, errors: 25 });
  assert.equal(easy.timeAdjustedScore, 1000);
  assert.equal(easy.errorDeduction, 1000);
  assert.equal(easy.rawScore, 0);
  assert.equal(easy.score, 0);

  const justOver = calculateScore({ difficulty: 'easy', elapsedMs: 0, errors: 25, hints: 1 });
  assert.equal(justOver.rawScore, -70);
  assert.equal(justOver.score, 0);
});

test('calculateScore 會清理非數值、負數與小數輸入', () => {
  const detail = calculateScore({
    difficulty: 'easy',
    elapsedMs: -5000,
    errors: 2.9,
    hints: -3,
  });
  assert.equal(detail.elapsedMs, 0);
  assert.equal(detail.errors, 2);
  assert.equal(detail.hints, 0);
  assert.equal(detail.timeFactor, 1);
  assert.equal(detail.errorDeduction, 80);
  assert.equal(detail.score, 920);

  const weird = calculateScore({
    difficulty: 'normal',
    elapsedMs: Number.NaN,
    errors: '3',
    hints: Number.POSITIVE_INFINITY,
  });
  assert.equal(weird.elapsedMs, 0);
  assert.equal(weird.errors, 3);
  assert.equal(weird.hints, 0);
  assert.equal(weird.score, 2000 - 3 * 55);

  const defaults = calculateScore({ difficulty: 'hard' });
  assert.equal(defaults.score, 3500);
});

test('previewScore 與 calculateScore 結果一致', () => {
  const args = {
    difficulty: 'expert',
    elapsedMs: 1_234_567,
    errors: 2,
    hints: 1,
  };
  assert.equal(previewScore(args.difficulty, args.elapsedMs, args.errors, args.hints), calculateScore(args).score);
  assert.equal(previewScore('easy', 0, 0, 0), 1000);
});

test('formatTime 輸出 MM:SS 並處理邊界值', () => {
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(999), '00:00');
  assert.equal(formatTime(1000), '00:01');
  assert.equal(formatTime(59_999), '00:59');
  assert.equal(formatTime(60_000), '01:00');
  assert.equal(formatTime(61_000), '01:01');
  assert.equal(formatTime(599_000), '09:59');
  assert.equal(formatTime(600_000), '10:00');
  assert.equal(formatTime(3_599_000), '59:59');
  assert.equal(formatTime(3_600_000), '60:00');
  assert.equal(formatTime(6_000_000), '100:00');
  assert.equal(formatTime(-1000), '00:00');
  assert.equal(formatTime(Number.NaN), '00:00');
  assert.equal(formatTime(undefined), '00:00');
  assert.equal(formatTime(1500), '00:01');
});

test('getNextTarget 正確處理同難度下一關、跨難度與最後一關', () => {
  assert.deepEqual(getNextTarget('easy', 1), { difficulty: 'easy', level: 2 });
  assert.deepEqual(getNextTarget('easy', 9), { difficulty: 'easy', level: 10 });
  assert.deepEqual(getNextTarget('easy', 10), { difficulty: 'normal', level: 1 });
  assert.deepEqual(getNextTarget('normal', 10), { difficulty: 'hard', level: 1 });
  assert.deepEqual(getNextTarget('hard', 10), { difficulty: 'expert', level: 1 });
  assert.deepEqual(getNextTarget('expert', 10), { difficulty: 'master', level: 1 });
  assert.deepEqual(getNextTarget('master', 9), { difficulty: 'master', level: 10 });
  assert.equal(getNextTarget('master', 10), null);

  assert.equal(getNextTarget('unknown', 1), null);
  assert.equal(getNextTarget('easy', 0), null);
  assert.equal(getNextTarget('easy', 11), null);
  assert.equal(getNextTarget('easy', 1.5), null);
  assert.deepEqual(getNextTarget('easy', 5, 5), { difficulty: 'normal', level: 1 });
});
