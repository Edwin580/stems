/**
 * What kind of link someone pasted, before anything is downloaded.
 *
 * - A direct audio link is downloaded and played like any file.
 * - A YouTube link is never downloaded by the app. stems explains how to turn
 *   it into an MP3 on your own computer (scripts/yt-mp3.mjs), then you open
 *   that file. There is no hosted downloader.
 * - A Spotify link opens the Spotify lyrics view (spotify.html): Spotify's own
 *   player with synced lyrics beside it. Spotify audio never reaches the stem
 *   engine; see `isSpotifyHost` and `assertNotSpotify`.
 */

export type LinkKind =
  | { kind: 'audio'; url: string }
  | { kind: 'youtube'; id: string; url: string }
  | { kind: 'spotify'; id: string; uri: string; url: string }
  | { kind: 'spotify-other'; what: string }
  | { kind: 'invalid' };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;

function hostIs(host: string, domain: string): boolean {
  host = host.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

/** YouTube video id from a watch, short, embed, live, music or youtu.be link. */
export function youtubeId(input: string): string | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname;
  let id: string | null = null;
  if (hostIs(host, 'youtu.be')) {
    id = url.pathname.split('/')[1] ?? null;
  } else if (hostIs(host, 'youtube.com') || hostIs(host, 'youtube-nocookie.com')) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1] ?? null;
  }
  return id && YT_ID.test(id) ? id : null;
}

/** The plain watch link for a video id (no playlist or tracking parts). */
export function youtubeWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

/** Hosts that serve Spotify pages, links or audio. */
export function isSpotifyHost(host: string): boolean {
  return ['spotify.com', 'scdn.co', 'spotifycdn.com', 'spotify.link', 'spoti.fi'].some((d) => hostIs(host, d));
}

/**
 * Spotify track id from an open.spotify.com track link (with or without a
 * locale segment such as /intl-es/) or a spotify:track: URI.
 */
export function spotifyTrackId(input: string): string | null {
  const s = input.trim();
  const uri = /^spotify:track:([A-Za-z0-9]{22})$/.exec(s);
  if (uri) return uri[1];
  let url: URL;
  try { url = new URL(s); } catch { return null; }
  if (url.hostname.toLowerCase() !== 'open.spotify.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0]?.startsWith('intl-')) parts.shift();
  if (parts[0] !== 'track') return null;
  const id = parts[1] ?? '';
  return SPOTIFY_ID.test(id) ? id : null;
}

/** Sort a pasted link into one of the kinds above. */
export function classifyLink(input: string): LinkKind {
  const s = input.trim();
  if (/^spotify:/i.test(s)) {
    const id = spotifyTrackId(s);
    if (id) return { kind: 'spotify', id, uri: `spotify:track:${id}`, url: `https://open.spotify.com/track/${id}` };
    return { kind: 'spotify-other', what: s.split(':')[1] || 'link' };
  }
  let url: URL;
  try { url = new URL(s); } catch { return { kind: 'invalid' }; }
  if (!/^https?:$/.test(url.protocol)) return { kind: 'invalid' };
  const yt = youtubeId(s);
  if (yt) return { kind: 'youtube', id: yt, url: youtubeWatchUrl(yt) };
  if (isSpotifyHost(url.hostname)) {
    const id = spotifyTrackId(s);
    if (id) return { kind: 'spotify', id, uri: `spotify:track:${id}`, url: `https://open.spotify.com/track/${id}` };
    const what = url.pathname.split('/').filter(Boolean).find((p) => !p.startsWith('intl-')) ?? 'link';
    return { kind: 'spotify-other', what };
  }
  return { kind: 'audio', url: url.toString() };
}

/**
 * The stem engine only takes audio the person has as a file (or a direct file
 * link). Anything that came from Spotify is refused here, at the download
 * boundary, so it can't be decoded, analysed or separated.
 */
export function assertNotSpotify(url: string): void {
  let host = '';
  try { host = new URL(url).hostname; } catch { return; }
  if (isSpotifyHost(host)) throw new Error("Spotify audio stays in Spotify's player, so stems can't use it. Open your own copy of the song instead.");
}
