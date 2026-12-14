import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageMimeFromName, toDataUrl, openAiImagePart, toAnthropicContent } from '../server/vision.js';

test('imageMimeFromName detects common types', () => {
  assert.equal(imageMimeFromName('photo.jpg'), 'image/jpeg');
  assert.equal(imageMimeFromName('photo.JPEG'), 'image/jpeg');
  assert.equal(imageMimeFromName('x.webp'), 'image/webp');
  assert.equal(imageMimeFromName('x.png'), 'image/png');
  assert.equal(imageMimeFromName('noext'), 'image/png');
});

test('toDataUrl builds a data URL', () => {
  const url = toDataUrl(Buffer.from('hi'), 'image/png');
  assert.equal(url, 'data:image/png;base64,aGk=');
});

test('openAiImagePart wraps data URL', () => {
  assert.deepEqual(openAiImagePart('data:image/png;base64,AA=='), {
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,AA==' },
  });
});

test('toAnthropicContent maps text and image parts', () => {
  const content = [
    { type: 'text', text: 'چه می‌بینی؟' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } },
  ];
  assert.deepEqual(toAnthropicContent(content), [
    { type: 'text', text: 'چه می‌بینی؟' },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
  ]);
});

test('toAnthropicContent passes plain strings through', () => {
  assert.equal(toAnthropicContent('سلام'), 'سلام');
  assert.equal(toAnthropicContent([]), '');
});
