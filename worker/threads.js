// Two Threads posts a day as @sleepblacksheep, sent through Buffer (buffer.com, free plan): Black Sheep at 1 PM New York time,
// Constellation at 7 PM. Runs only when the secret BUFFER_KEY (a Buffer API key) is set in Cloudflare.
// The posts are the ones bluesky.js chooses. Nothing is stored here: Buffer's own list of posts says what has gone out.
// The free plan allows 1,000 requests a month. A slot takes at most 12, so a day takes at most 24.
import { choose, nyTime, at, BS, CN } from './bluesky.js';

const API = 'https://api.buffer.com', NAME = 'sleepblacksheep';
const SLOTS = [{ site: BS, from: 13, to: 15 }, { site: CN, from: 19, to: 21 }]; // the first hour is the post's time, the others are for when that failed

// Threads takes one topic a post, and further hashtags stay plain text. Med Ed is where clinicians and educators post teaching points and
// practice questions; Med School is where students post. Chosen over Med Threads, which is bigger but mostly the general public
const TOPIC = { [BS]: 'Med Ed', [CN]: 'Med School' };

export const ORGS = 'query { account { organizations { id } } }';
export const CHANNELS = 'query ($org: OrganizationId!) { channels(input: { organizationId: $org }) { id name service } }';
export const POSTS = `query ($org: OrganizationId!, $ch: ChannelId!, $after: String) {
  posts(first: 50, after: $after, input: { organizationId: $org, filter: { channelIds: [$ch], status: [sent, sending, scheduled] }, sort: [{ field: createdAt, direction: desc }] }) {
    edges { node { createdAt metadata { ... on ThreadsPostMetadata { linkAttachment { url } } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
export const CREATE = 'mutation ($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }';

export const threadsPost = ([site, slug, text], channelId) => ({
  text, channelId, schedulingType: 'automatic', mode: 'shareNow', assets: [],
  metadata: { threads: { type: 'post', topic: TOPIC[site], linkAttachment: { url: `${site}${at(slug)}?ref=threads` } } },
});

// game: { pick(night) }, handed over by index.js
export async function threadsCron(env, now, game) {
  const t = nyTime(now), slot = SLOTS.find(x => t.hour >= x.from && t.hour <= x.to);
  if (!env.BUFFER_KEY || !slot) return 'off';
  const call = async (query, variables) => {
    const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.BUFFER_KEY }, body: JSON.stringify({ query, variables }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.errors) throw new Error(`buffer ${r.status} ${JSON.stringify(d.errors || d).slice(0, 200)}`);
    return d.data;
  };
  let org, ch;
  for (const o of (await call(ORGS)).account.organizations) {
    ch = (await call(CHANNELS, { org: o.id })).channels.find(c => c.service === 'threads' && c.name.replace(/^@/, '') === NAME);
    if (ch) { org = o.id; break; }
  }
  if (!ch) return 'no Threads channel';
  const mine = [];
  for (let i = 0, after = null; i < 3; i++) { // the last 150 posts, about 11 weeks
    const { edges, pageInfo } = (await call(POSTS, { org, ch: ch.id, after })).posts;
    mine.push(...edges.map(e => ({ at: e.node.createdAt, url: e.node.metadata?.linkAttachment?.url || '' })));
    if (mine.some(p => p.url.startsWith(slot.site) && nyTime(p.at).day === t.day)) return 'already posted';
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  const c = await choose(slot.site, t.day, mine.map(p => p.url), game);
  if (!c) return 'nothing to post';
  const { createPost: r } = await call(CREATE, { input: threadsPost(c, ch.id) });
  if (!r.post) throw new Error('buffer said ' + r.message);
  return 'posted ' + c[1];
}
