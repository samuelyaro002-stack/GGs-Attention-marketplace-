import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAnalyticsText, parseCount } from './ocr-parse.ts';

test('counts are read the way X writes them', () => {
  assert.equal(parseCount('10,214'), 10214);
  assert.equal(parseCount('508'), 508);
  assert.equal(parseCount('1.2K'), 1200);
  assert.equal(parseCount('3.4M'), 3_400_000);
  assert.equal(parseCount('12K'), 12000);
  assert.equal(parseCount('10.214'), 10214);
  assert.equal(parseCount('1O5'), 105, 'a letter O read for a zero');
  assert.equal(parseCount('abc'), null);
  assert.equal(parseCount('..'), null);
  assert.equal(parseCount('1.5.5'), null);
});

test('labels and numbers are matched on the same line, either way round', () => {
  const text = 'Post analytics\nImpressions 10,214\nEngagements 523\nLikes 100\nReposts 10\nReplies 5\nBookmarks 10\nShares 2';
  assert.deepEqual(parseAnalyticsText(text), { impressions: 10214, likes: 100, reposts: 10, replies: 5, bookmarks: 10 });
  assert.deepEqual(parseAnalyticsText('10,214 Views\n100 Likes\n10 Reposts'), { impressions: 10214, likes: 100, reposts: 10 });
});

test('a number on the line below a label is used only when that line is just a number', () => {
  assert.deepEqual(parseAnalyticsText('Impressions\n10,214\nLikes\n100'), { impressions: 10214, likes: 100 });
  assert.deepEqual(parseAnalyticsText('Likes\nSee all the people who liked'), {});
});

test('nothing is guessed: unlabelled numbers and unrelated words are ignored', () => {
  assert.deepEqual(parseAnalyticsText('12:41\n5G\n88%\nEngagements 523\nProfile visits 12'), {});
  assert.deepEqual(parseAnalyticsText(''), {});
});

test('common reading slips in labels still match', () => {
  assert.deepEqual(parseAnalyticsText('L1kes 42\nRetweets 3\nSaves 7'), { likes: 42, reposts: 3, bookmarks: 7 });
});
