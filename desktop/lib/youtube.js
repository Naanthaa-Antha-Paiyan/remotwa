// Subscribers and the latest upload of one channel, from the YouTube Data API v3 (a free API key; about 3 quota units per refresh, 10 000 a day are free).
const BASE = 'https://www.googleapis.com/youtube/v3';

class YoutubeError extends Error {}
const isChannelId = (s) => /^UC[\w-]{22}$/.test(s);

async function call(fetchFn, path, params, key) {
  const url = `${BASE}/${path}?${new URLSearchParams({ ...params, key })}`;
  let res;
  try { res = await fetchFn(url); } catch (e) { throw new YoutubeError('no internet connection to YouTube'); }
  if (!res.ok) {
    let reason = ''; try { const j = await res.json(); reason = j?.error?.errors?.[0]?.reason || j?.error?.message || ''; } catch { /* ignore */ }
    if (res.status === 400 && /key/i.test(reason)) throw new YoutubeError('YouTube refused the API key (check it)');
    if (res.status === 403 && /quota/i.test(reason)) throw new YoutubeError('the daily YouTube quota is used up, it recovers by itself');
    if (res.status === 403) throw new YoutubeError(`YouTube refused the request (${reason || 'forbidden'}): is the YouTube Data API v3 enabled for this key?`);
    throw new YoutubeError(`YouTube answered ${res.status}${reason ? ` (${reason})` : ''}`);
  }
  return res.json();
}

/** channel: a handle (@name or name) or a channel id (UC...). Returns the numbers the widget shows. */
async function fetchYoutube({ apiKey, channel }, fetchFn = fetch) {
  if (!apiKey) throw new YoutubeError('no API key set');
  const ch = String(channel || '').trim(); if (!ch) throw new YoutubeError('no channel set');
  const lookup = isChannelId(ch) ? { id: ch } : { forHandle: ch.startsWith('@') ? ch : '@' + ch };
  const c = await call(fetchFn, 'channels', { part: 'statistics,contentDetails', ...lookup }, apiKey);
  const item = c.items && c.items[0]; if (!item) throw new YoutubeError(`channel ${ch} was not found`);
  const st = item.statistics || {};
  const out = { subs: Number(st.subscriberCount || 0), subsHidden: !!st.hiddenSubscriberCount, views: 0, likes: 0, likesHidden: false, hasVideo: false, title: '' };
  const uploads = item.contentDetails?.relatedPlaylists?.uploads;
  if (uploads) {
    const p = await call(fetchFn, 'playlistItems', { part: 'snippet,contentDetails', playlistId: uploads, maxResults: '1' }, apiKey);
    const first = p.items && p.items[0]; const vid = first?.contentDetails?.videoId;
    if (vid) {
      const v = await call(fetchFn, 'videos', { part: 'statistics', id: vid }, apiKey); const vs = v.items && v.items[0]?.statistics;
      if (vs) { out.hasVideo = true; out.views = Number(vs.viewCount || 0); out.likesHidden = vs.likeCount === undefined; out.likes = Number(vs.likeCount || 0); out.title = first.snippet?.title || ''; }
    }
  }
  return out;
}
module.exports = { fetchYoutube, YoutubeError, isChannelId };
