import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertNotSpotify, classifyLink, isSpotifyHost, spotifyTrackId, youtubeId } from '../src/sources/links';
import { EmbedClock } from '../src/spotify/clock';
import { cleanTitle, infoFromFileName } from '../src/lyrics/search';
import { fetchAudioFile } from '../src/audio/library';
// The local YouTube script keeps its own copy of the link parser (it runs in plain Node).
import { youtubeId as scriptYoutubeId, ytDlpArgs } from '../scripts/yt-mp3.mjs';

const VID = 'dQw4w9WgXcQ';
const TRACK = '4cOdK2wGLETKBW3PvgPWqT';

describe('link kinds', () => {
  const ytLinks = [
    `https://www.youtube.com/watch?v=${VID}`,
    `https://youtube.com/watch?v=${VID}&list=PL123&t=42`,
    `https://m.youtube.com/watch?v=${VID}`,
    `https://music.youtube.com/watch?v=${VID}&si=abc`,
    `https://youtu.be/${VID}?si=abc`,
    `https://www.youtube.com/shorts/${VID}`,
    `https://www.youtube.com/embed/${VID}`,
    `https://www.youtube.com/live/${VID}`,
    `https://www.youtube-nocookie.com/embed/${VID}`,
  ];

  it('reads YouTube video ids in every common link shape, in the app and in the local script', () => {
    for (const l of ytLinks) {
      expect(youtubeId(l), l).toBe(VID);
      expect(scriptYoutubeId(l), l).toBe(VID);
      expect(classifyLink(l)).toEqual({ kind: 'youtube', id: VID, url: `https://www.youtube.com/watch?v=${VID}` });
    }
  });

  it('rejects look-alike hosts and bad ids', () => {
    for (const l of [
      `https://notyoutube.com/watch?v=${VID}`,
      `https://youtube.com.evil.example/watch?v=${VID}`,
      'https://www.youtube.com/watch?v=short',
      `https://www.youtube.com/channel/${VID}`,
      `javascript:alert(1)//youtube.com/watch?v=${VID}`,
      `ftp://youtube.com/watch?v=${VID}`,
    ]) {
      expect(youtubeId(l), l).toBeNull();
      expect(scriptYoutubeId(l), l).toBeNull();
    }
  });

  it('reads Spotify track links and URIs', () => {
    for (const l of [
      `https://open.spotify.com/track/${TRACK}`,
      `https://open.spotify.com/track/${TRACK}?si=xyz`,
      `https://open.spotify.com/intl-es/track/${TRACK}`,
      `spotify:track:${TRACK}`,
    ]) {
      expect(spotifyTrackId(l), l).toBe(TRACK);
      expect(classifyLink(l)).toEqual({ kind: 'spotify', id: TRACK, uri: `spotify:track:${TRACK}`, url: `https://open.spotify.com/track/${TRACK}` });
    }
    expect(spotifyTrackId(`https://open.spotify.com.evil.example/track/${TRACK}`)).toBeNull();
    expect(spotifyTrackId('https://open.spotify.com/track/tooShort')).toBeNull();
  });

  it('says when a Spotify link is not a single song', () => {
    expect(classifyLink(`https://open.spotify.com/album/${TRACK}`)).toEqual({ kind: 'spotify-other', what: 'album' });
    expect(classifyLink(`https://open.spotify.com/intl-de/playlist/${TRACK}`)).toEqual({ kind: 'spotify-other', what: 'playlist' });
    expect(classifyLink(`spotify:playlist:${TRACK}`)).toEqual({ kind: 'spotify-other', what: 'playlist' });
  });

  it('passes other links through as audio links', () => {
    expect(classifyLink('https://archive.org/download/x/song.mp3')).toEqual({ kind: 'audio', url: 'https://archive.org/download/x/song.mp3' });
    expect(classifyLink('not a link')).toEqual({ kind: 'invalid' });
    expect(classifyLink('file:///etc/passwd')).toEqual({ kind: 'invalid' });
  });
});

describe('Spotify never feeds the stem engine', () => {
  it('knows Spotify page and audio hosts', () => {
    for (const h of ['open.spotify.com', 'audio-ak-spotify-com.akamaized.net.spotify.com', 'p.scdn.co', 'audio4-fa.scdn.co', 'x.spotifycdn.com', 'spotify.link', 'spoti.fi']) {
      expect(isSpotifyHost(h), h).toBe(true);
    }
    for (const h of ['archive.org', 'myspotify.com.example.org', 'notscdn.co']) expect(isSpotifyHost(h), h).toBe(false);
  });

  it('refuses to download anything from Spotify, before any request is made', async () => {
    let requested = 0;
    const fetchFn = (async () => { requested++; return new Response(new Uint8Array(8), { headers: { 'content-type': 'audio/mpeg' } }); }) as typeof fetch;
    for (const l of [`https://open.spotify.com/track/${TRACK}`, 'https://p.scdn.co/mp3-preview/abc', 'https://audio4-fa.scdn.co/audio/abc']) {
      await expect(fetchAudioFile(l, undefined, fetchFn)).rejects.toThrow(/Spotify/);
    }
    expect(requested).toBe(0);
    expect(() => assertNotSpotify('https://archive.org/x.mp3')).not.toThrow();
  });

  it('refuses YouTube links in the app (YouTube to MP3 is local only)', async () => {
    let requested = 0;
    const fetchFn = (async () => { requested++; return new Response(''); }) as typeof fetch;
    await expect(fetchAudioFile(`https://youtu.be/${VID}`, undefined, fetchFn)).rejects.toThrow(/npm run yt/);
    expect(requested).toBe(0);
  });

  it('keeps the Spotify page free of the engine, the Player and the workers', () => {
    // Walk the runtime (non type-only) imports from the Spotify page.
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/^import\s+(?!type\b)[^'"]*?['"](\.[^'"]+)['"]/gm)) {
        let p = resolve(dirname(file), m[1]);
        if (!/\.(ts|css)$/.test(p)) p += '.ts';
        if (p.endsWith('.ts')) walk(p);
      }
    };
    walk(resolve(__dirname, '../src/spotify/page.ts'));
    const rel = [...seen].map((f) => f.slice(resolve(__dirname, '..').length + 1).replace(/\\/g, '/'));
    expect(rel).toContain('src/spotify/page.ts');
    const banned = rel.filter((f) => f.startsWith('src/engine/') || /src\/audio\/(player|worklet|.*\.worker|spatial|background|mp3)/.test(f));
    expect(banned).toEqual([]);
  });
});

describe('local YouTube to MP3 script', () => {
  it('asks yt-dlp for one tagged MP3 of exactly that video', () => {
    const args = ytDlpArgs(VID, '/tmp/out');
    expect(args).toContain('--no-playlist');
    expect(args).toContain('--embed-metadata');
    expect(args.slice(args.indexOf('--audio-format'), args.indexOf('--audio-format') + 2)).toEqual(['--audio-format', 'mp3']);
    // The link always comes last, after "--", rebuilt from the checked id.
    expect(args.slice(-2)).toEqual(['--', `https://www.youtube.com/watch?v=${VID}`]);
  });

  it('runs on its own and never starts a server', () => {
    const src = readFileSync(resolve(__dirname, '../scripts/yt-mp3.mjs'), 'utf8');
    expect(src).not.toMatch(/createServer|from 'node:http'|from 'http'|express/);
    // The web app only shows the command; it never imports or runs the script.
    const app = readFileSync(resolve(__dirname, '../src/ui/main.ts'), 'utf8');
    expect(app).not.toMatch(/from\s+['"][^'"]*yt-mp3|import\(\s*['"][^'"]*yt-mp3|child_process/);
  });
});

describe('song names from videos', () => {
  it("strips yt-dlp's video id suffix and video extras", () => {
    expect(infoFromFileName(`Daft Punk - One More Time (Official Video) [${VID}].mp3`)).toEqual({ artist: '', title: 'Daft Punk - One More Time' });
    expect(infoFromFileName('Some Song [Remix].mp3').title).toBe('Some Song [Remix]');
    expect(cleanTitle('One More Time (Official Music Video)')).toBe('One More Time');
    expect(cleanTitle('Plain Title')).toBe('Plain Title');
  });
});

describe('Spotify embed clock', () => {
  it('runs between reports, holds when paused and stops at the end', () => {
    const c = new EmbedClock();
    c.update(10_000, 200_000, false, 1000);
    expect(c.at(1000)).toBeCloseTo(10, 6);
    expect(c.at(1500)).toBeCloseTo(10.5, 6);
    c.update(10_400, 200_000, false, 1500); // a late report snaps it back
    expect(c.at(1500)).toBeCloseTo(10.4, 6);
    c.update(12_000, 200_000, true, 2000);
    expect(c.at(9000)).toBeCloseTo(12, 6);
    c.update(199_000, 200_000, false, 0);
    expect(c.at(5000)).toBe(200);
  });
});
