#!/usr/bin/env node
/**
 * YouTube to MP3, on your own computer only.
 *
 *   npm run yt -- "https://www.youtube.com/watch?v=VIDEO_ID" [--out folder]
 *
 * This is a thin wrapper around yt-dlp and ffmpeg, which you install yourself
 * (they are not project dependencies). It never starts a server and stems never
 * calls it: the web app only shows you this command. The MP3 gets the video's
 * title and artist as ID3 tags, so stems can find synced lyrics for it. Then
 * add the file to stems like any other.
 *
 * Only download what you have the right to.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Video id from a YouTube link (watch, shorts, embed, live, music, youtu.be), else null. */
export function youtubeId(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  const is = (d) => host === d || host.endsWith(`.${d}`);
  let id = null;
  if (is('youtu.be')) id = url.pathname.split('/')[1] ?? null;
  else if (is('youtube.com') || is('youtube-nocookie.com')) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1] ?? null;
  }
  return id && YT_ID.test(id) ? id : null;
}

/** The yt-dlp arguments for one video: audio only, MP3, tagged, no playlists. */
export function ytDlpArgs(id, outDir) {
  return [
    '--no-playlist',
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '0',
    '--embed-metadata',
    '--parse-metadata', '%(artist,creator,uploader)s:%(meta_artist)s',
    '--output', `${outDir}/%(title)s [%(id)s].%(ext)s`,
    '--',
    `https://www.youtube.com/watch?v=${id}`,
  ];
}

function has(cmd) {
  const r = spawnSync(cmd, ['--version'], { stdio: 'ignore' });
  return r.status === 0;
}

function main(argv) {
  const args = argv.slice(2);
  let out = 'downloads';
  const links = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') out = args[++i] ?? out;
    else links.push(args[i]);
  }
  if (!links.length) {
    console.error('Usage: npm run yt -- "<YouTube link>" [--out folder]');
    return 2;
  }
  const missing = ['yt-dlp', 'ffmpeg'].filter((c) => !has(c));
  if (missing.length) {
    console.error(`Install ${missing.join(' and ')} first (for example: pip install yt-dlp, and ffmpeg from your package manager).`);
    return 1;
  }
  const outDir = resolve(out);
  mkdirSync(outDir, { recursive: true });
  let failed = 0;
  for (const link of links) {
    const id = youtubeId(link);
    if (!id) { console.error(`Not a YouTube video link: ${link}`); failed++; continue; }
    const r = spawnSync('yt-dlp', ytDlpArgs(id, outDir), { stdio: 'inherit' });
    if (r.status !== 0) failed++;
  }
  if (!failed) console.log(`\nDone. Add the MP3 from ${outDir} to stems.`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv));
}
