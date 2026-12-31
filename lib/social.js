'use strict';

const { randomUUID } = require('node:crypto');
const PRIVATE = { 'Cache-Control': 'private, no-store' };
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const matches = (host, base) => host === base || host.endsWith(`.${base}`);
function socialLink(value) {
  if (typeof value !== 'string' || value.trim().length > 2000) fail(400, 'Paste a valid HTTPS link.');
  let url;
  try { url = new URL(value.trim()); } catch { fail(400, 'Paste a full link beginning with https://.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) fail(400, 'Use a standard HTTPS link.');
  const host = url.hostname;
  const platform = matches(host, 'youtube.com') || host === 'youtu.be' ? 'YouTube'
    : matches(host, 'instagram.com') ? 'Instagram'
    : matches(host, 'tiktok.com') ? 'TikTok'
    : matches(host, 'discord.com') || host === 'discord.gg' ? 'Discord'
    : matches(host, 'roblox.com') || host === 'ro.blox.com' ? 'Roblox' : '';
  if (!platform) fail(400, 'Use a link from YouTube, Instagram, TikTok, Discord, or Roblox.');
  return { url: url.href, platform };
}

function routes(ctx) {
  const { json, readBody, store, auth, media } = ctx;
  const protect = (handler) => (req, res) => {
    const user = auth.userFor(req);
    if (!user) return json(res, { error: 'Sign in to see your space.' }, 401, PRIVATE);
    const key = `social-${user.id}`;
    const get = () => store.read(key, { posts: [], roblox: [], discord: [], channels: [] }, { strict: true });
    const change = (run) => store.oneAtATime(() => {
      const state = get();
      const result = run(state);
      store.write(key, state);
      return result;
    });
    return handler({ req, user, get, change, answer: (value, status = 200) => json(res, value, status, PRIVATE) });
  };

  return {
    'GET /api/social': protect(({ get, answer }) => answer(get())),
    'POST /api/social/posts': protect(async ({ req, change, answer }) => {
      const body = (await readBody(req)) || {};
      const text = clean(body.text, 1500);
      const videoId = clean(body.videoId, 80);
      const link = body.url ? socialLink(body.url) : null;
      if (videoId && link) fail(400, 'Choose either a clip or a link.');
      if (!text && !videoId && !link) fail(400, 'Write a post or add a video or link first.');
      if (videoId && !media?.videoFor(ctx, req, videoId)) fail(404, 'That video could not be found. Pick it again.');
      const item = change((state) => {
        if (state.posts.length >= 500) fail(409, 'Your feed has reached 500 posts.');
        const channelId = clean(body.channelId, 80);
        const channel = state.channels.find((row) => row.id === channelId);
        if (channelId && !channel) fail(404, 'That channel could not be found.');
        const post = { id: randomUUID(), text, videoId, link, channel: channel?.name || '', at: new Date().toISOString() };
        state.posts.unshift(post);
        return post;
      });
      answer(item, 201);
    }),
    'POST /api/social/links': protect(async ({ req, change, answer }) => {
      const body = (await readBody(req)) || {};
      const group = body.group;
      if (group !== 'roblox' && group !== 'discord') fail(400, 'Pick a link type.');
      const name = clean(body.name, 80);
      if (!name) fail(400, 'Give the link a name.');
      const link = socialLink(body.url);
      if (link.platform.toLowerCase() !== group) fail(400, `Paste a ${group === 'discord' ? 'Discord' : 'Roblox'} link.`);
      answer(change((state) => {
        const rows = state[group];
        const id = clean(body.id, 80);
        const index = id ? rows.findIndex((row) => row.id === id) : -1;
        if (id && index < 0) fail(404, 'That link could not be found.');
        if (!id && rows.length >= 100) fail(409, 'Remove a saved link before adding another.');
        const row = { id: id || randomUUID(), name, url: link.url };
        if (index < 0) rows.unshift(row); else rows[index] = row;
        return rows;
      }));
    }),
    'DELETE /api/social/links': protect(({ req, change, answer }) => {
      const query = new URL(req.url, 'http://localhost').searchParams;
      const group = query.get('group');
      if (group !== 'roblox' && group !== 'discord') fail(400, 'Pick a link type.');
      answer(change((state) => {
        const index = state[group].findIndex((row) => row.id === query.get('id'));
        if (index < 0) fail(404, 'That link could not be found.');
        state[group].splice(index, 1);
        return state[group];
      }));
    }),
    'POST /api/social/channels': protect(async ({ req, change, answer }) => {
      const name = clean((await readBody(req))?.name, 48).replace(/^#+\s*/, '').trim();
      if (!name) fail(400, 'Give the channel a name.');
      answer(change((state) => {
        if (state.channels.length >= 30) fail(409, 'Your space has reached 30 channels.');
        if (state.channels.some((row) => row.name.toLowerCase() === name.toLowerCase())) fail(409, 'You already have a channel with that name.');
        const row = { id: randomUUID(), name };
        state.channels.push(row);
        return row;
      }), 201);
    }),
  };
}

module.exports = { routes };
