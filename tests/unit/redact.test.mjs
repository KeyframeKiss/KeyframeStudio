// Copy diagnostics: the Windows user name never reaches a bug report, whichever way a path is written (no Studio needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redact } from '../../app/src/lib/redact.ts';

test('backslash, forward slash, any case and JSON-escaped paths are hidden', () => {
  assert.equal(redact('C:\\Users\\Sam\\Desktop\\a.png'), 'C:\\Users\\<user>\\Desktop\\a.png');
  assert.equal(redact('c:/users/sam/a.png'), 'c:/users/<user>/a.png');
  assert.equal(redact('{"path":"C:\\\\Users\\\\Sam\\\\x.wav"}'), '{"path":"C:\\\\Users\\\\<user>\\\\x.wav"}');
  assert.equal(redact('D:\\Games\\Koikatsu\\UserData'), 'D:\\Games\\Koikatsu\\UserData');
});

test('the home folder becomes ~, as written or escaped, any case', () => {
  const home = 'D:\\Profiles\\Sam';
  assert.equal(redact('at D:\\Profiles\\Sam\\x and d:\\profiles\\sam\\y', home), 'at ~\\x and ~\\y');
  assert.equal(redact('{"p":"D:\\\\Profiles\\\\Sam\\\\z"}', home), '{"p":"~\\\\z"}');
});
