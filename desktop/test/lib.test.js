const test = require('node:test'), assert = require('node:assert');
const { encodePcStats, encodeYoutube } = require('../lib/frames');
const { createCpuSampler, ramPercent, diskPercent } = require('../lib/stats');
const { fetchYoutube } = require('../lib/youtube');

test('PC stats frame: type 1, four percentages, 255 for not available', () => {
  assert.deepStrictEqual(encodePcStats({ cpu: 12.4, ram: 55.6, disk: 80, gpu: null }), [1, 12, 56, 80, 255]);
  assert.deepStrictEqual(encodePcStats({ cpu: 150, ram: -3, disk: NaN, gpu: undefined }), [1, 100, 0, 255, 255]);
});
test('YouTube frame: little-endian numbers, flags and an ASCII title cut to 32 bytes', () => {
  const f = encodeYoutube({ subs: 1000000, views: 1000, likes: 10, title: 'Hello' });
  assert.deepStrictEqual(f.slice(0, 15), [2, 0, 0x40, 0x42, 0x0f, 0, 0xe8, 3, 0, 0, 10, 0, 0, 0, 5]); assert.strictEqual(Buffer.from(f.slice(15)).toString(), 'Hello');
  const g = encodeYoutube({ subs: 5, subsHidden: true, views: 0, likes: 0, likesHidden: true, hasVideo: false, title: 'é'.repeat(40) });
  assert.strictEqual(g[1], 1 | 2 | 4); assert.ok(g.length <= 61 && g[14] <= 32);
  assert.ok(g.slice(15).every((b) => b >= 0x20 && b < 0x7f));
});
test('CPU sampler needs two readings and reports the busy share', () => {
  let n = 0; const sample = createCpuSampler(() => (n++ === 0 ? [{ times: { user: 100, nice: 0, sys: 100, idle: 800, irq: 0 } }] : [{ times: { user: 200, nice: 0, sys: 200, idle: 900, irq: 0 } }]));
  assert.strictEqual(sample(), null); assert.strictEqual(sample(), 67);
});
test('RAM and disk percentages', async () => {
  assert.strictEqual(ramPercent(1000, 250), 75); assert.strictEqual(ramPercent(0, 0), null);
  assert.strictEqual(await diskPercent('C:\\', async () => ({ blocks: 1000, bavail: 400 })), 60);
  assert.strictEqual(await diskPercent('C:\\', async () => { throw new Error('x'); }), null);
});
const reply = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });
const route = (map) => async (url) => { for (const [k, v] of Object.entries(map)) if (url.includes(k)) return reply(v.body, v.status)(); throw new Error('unexpected ' + url); };
test('YouTube fetch: handle lookup, latest upload and its statistics', async () => {
  const urls = []; const f = route({
    '/channels': { body: { items: [{ statistics: { subscriberCount: '1234', hiddenSubscriberCount: false }, contentDetails: { relatedPlaylists: { uploads: 'UUabc' } } }] } },
    '/playlistItems': { body: { items: [{ snippet: { title: 'My video' }, contentDetails: { videoId: 'vid1' } }] } },
    '/videos': { body: { items: [{ statistics: { viewCount: '99', likeCount: '7' } }] } } });
  const r = await fetchYoutube({ apiKey: 'K', channel: 'mychannel' }, async (u) => { urls.push(u); return f(u); });
  assert.deepStrictEqual(r, { subs: 1234, subsHidden: false, views: 99, likes: 7, likesHidden: false, hasVideo: true, title: 'My video' });
  assert.ok(urls[0].includes('forHandle=%40mychannel') && urls[0].includes('key=K'));
});
test('YouTube fetch: channel id, hidden likes, no video, and clear errors', async () => {
  const idCall = []; const f = route({ '/channels': { body: { items: [{ statistics: { subscriberCount: '5', hiddenSubscriberCount: true }, contentDetails: { relatedPlaylists: {} } }] } } });
  const r = await fetchYoutube({ apiKey: 'K', channel: 'UC' + 'a'.repeat(22) }, async (u) => { idCall.push(u); return f(u); });
  assert.strictEqual(r.hasVideo, false); assert.strictEqual(r.subsHidden, true); assert.ok(idCall[0].includes('id=UCaaaa'));
  await assert.rejects(fetchYoutube({ apiKey: '', channel: 'x' }), /no API key/); await assert.rejects(fetchYoutube({ apiKey: 'K', channel: '' }), /no channel/);
  await assert.rejects(fetchYoutube({ apiKey: 'K', channel: 'x' }, route({ '/channels': { body: { items: [] } } })), /was not found/);
  await assert.rejects(fetchYoutube({ apiKey: 'K', channel: 'x' }, route({ '/channels': { status: 400, body: { error: { message: 'API key not valid', errors: [{ reason: 'keyInvalid' }] } } } })), /refused the API key/);
  await assert.rejects(fetchYoutube({ apiKey: 'K', channel: 'x' }, route({ '/channels': { status: 403, body: { error: { errors: [{ reason: 'quotaExceeded' }] } } } })), /quota/);
  await assert.rejects(fetchYoutube({ apiKey: 'K', channel: 'x' }, async () => { throw new Error('offline'); }), /no internet/);
});
