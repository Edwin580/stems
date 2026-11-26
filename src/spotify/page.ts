/**
 * Spotify lyrics view (spotify.html).
 *
 * Spotify's own embedded player plays the song, and synced lyrics from LRCLIB
 * follow its position. This page is deliberately separate from the main app:
 * it imports nothing from the engine, the Player or the workers, so Spotify
 * audio has no path into stem separation, analysis or export
 * (tests/sources.test.ts checks the imports). It also runs without
 * cross-origin isolation, which would block Spotify's player (see public/sw.js).
 */
import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-mono/400.css';
import { listSongs, matchSongs } from '../audio/library';
import { lineAt, type LyricLine } from '../lyrics/lrc';
import { searchLyrics, type LyricsResult } from '../lyrics/search';
import { classifyLink } from '../sources/links';
import { EmbedClock } from './clock';

interface EmbedController {
  addListener(event: 'playback_update', cb: (e: { data: { position: number; duration: number; isPaused: boolean } }) => void): void;
  addListener(event: 'ready', cb: () => void): void;
  loadUri(uri: string): void;
  seek(seconds: number): void;
}
interface IFrameApi {
  createController(el: HTMLElement, opts: { uri: string; width?: string | number; height?: string | number }, cb: (c: EmbedController) => void): void;
}
declare global {
  interface Window { onSpotifyIframeApiReady?: (api: IFrameApi) => void }
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const clock = new EmbedClock();
let controller: EmbedController | null = null;
let lines: LyricLine[] = [];
let offset = 0;
let activeIdx = -2;
let trackId = '';

// ---- Player ---------------------------------------------------------------------------

function loadEmbedApi(): Promise<IFrameApi> {
  return new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = resolve;
    const s = document.createElement('script');
    s.src = 'https://open.spotify.com/embed/iframe-api/v1';
    s.async = true;
    s.onerror = () => reject(new Error("Spotify's player didn't load. Check the connection, or turn off a content blocker for this page."));
    document.head.appendChild(s);
  });
}
let api: Promise<IFrameApi> | null = null;

async function openTrack(id: string) {
  trackId = id;
  const uri = `spotify:track:${id}`;
  history.replaceState(null, '', `?track=${id}`);
  setStatus('');
  clock.update(0, 0, true, performance.now());
  setLines([], '');
  void lookUpTitle(id);
  try {
    if (controller) { controller.loadUri(uri); return; }
    api ??= loadEmbedApi();
    const iframe = await api;
    iframe.createController($('sp-embed'), { uri, width: '100%', height: 152 }, (c) => {
      controller = c;
      c.addListener('playback_update', (e) => clock.update(e.data.position, e.data.duration, e.data.isPaused, performance.now()));
    });
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err));
  }
}

// ---- Song name, library match, lyrics -------------------------------------------------

/** The track's name from Spotify's public oEmbed endpoint (no sign-in), to search lyrics with. */
async function lookUpTitle(id: string) {
  const q = $<HTMLInputElement>('sp-lyr-q');
  let title = '';
  try {
    const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`);
    if (res.ok) title = String(((await res.json()) as { title?: unknown }).title ?? '').trim();
  } catch { /* the person types it instead */ }
  if (id !== trackId) return;
  if (!title) { q.placeholder = 'Type the song and artist to find lyrics'; q.focus(); return; }
  q.value = title;
  void showLibraryMatches(title);
  void findLyrics(title, true);
}

/** Songs the person already has as files: those can go to stems. */
async function showLibraryMatches(title: string) {
  const box = $('sp-library');
  box.replaceChildren();
  let found: { id: string; title: string; artist: string }[] = [];
  try { found = matchSongs(await listSongs(), title).slice(0, 3); } catch { /* no library */ }
  box.classList.toggle('hidden', !found.length);
  if (!found.length) return;
  const p = document.createElement('p');
  p.textContent = 'You have a copy in your library:';
  box.append(p);
  for (const s of found) {
    const a = document.createElement('a');
    a.href = `./?song=${encodeURIComponent(s.id)}`;
    a.textContent = `Open ${s.title}${s.artist ? ` by ${s.artist}` : ''} in stems`;
    box.append(a);
  }
}

async function findLyrics(query: string, auto: boolean) {
  const list = $('sp-results');
  list.replaceChildren();
  if (!query.trim()) return;
  setStatus('Searching lyrics');
  try {
    const results = (await searchLyrics(query, clock.durationSec)).filter((r) => r.synced.length);
    setStatus('');
    if (!results.length) { setStatus('LRCLIB has no synced lyrics for this search. Try other wording.'); return; }
    const top = results[0];
    const dur = clock.durationSec;
    if (auto && (!dur || Math.abs(top.duration - dur) <= 4)) { use(top); return; }
    for (const r of results) {
      const li = document.createElement('li');
      const meta = document.createElement('span');
      meta.className = 'meta';
      const b = document.createElement('b');
      b.textContent = r.title;
      meta.append(b, document.createElement('br'), `${r.artist}${r.album ? ` · ${r.album}` : ''} · ${fmt(r.duration)}`);
      const btn = document.createElement('button');
      btn.className = 'primary';
      btn.textContent = 'Use';
      btn.addEventListener('click', () => use(r));
      li.append(meta, btn);
      list.append(li);
    }
  } catch (err) {
    setStatus(`Lyrics search failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function use(r: LyricsResult) {
  $('sp-results').replaceChildren();
  setLines(r.synced, `${r.title} · ${r.artist}`);
}

function setLines(next: LyricLine[], source: string) {
  lines = next;
  offset = 0;
  activeIdx = -2;
  $('sp-lyr-source').textContent = source;
  $('sp-offset').textContent = '0.0 s';
  const box = $('sp-lyrics');
  box.replaceChildren();
  for (const l of lines) {
    const d = document.createElement('div');
    d.className = 'line';
    d.textContent = l.text;
    d.addEventListener('click', () => controller?.seek(Math.max(0, l.time + offset)));
    box.append(d);
  }
}

function nudge(by: number) {
  offset = Math.round((offset + by) * 10) / 10;
  $('sp-offset').textContent = `${offset > 0 ? '+' : ''}${offset.toFixed(1)} s`;
}

// ---- Frame loop -----------------------------------------------------------------------

function frame() {
  if (lines.length) {
    const i = lineAt(lines, clock.at(performance.now()) - offset);
    if (i !== activeIdx) {
      const box = $('sp-lyrics');
      box.children[activeIdx]?.classList.remove('active');
      box.children[i]?.classList.add('active');
      activeIdx = i;
      (box.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
  requestAnimationFrame(frame);
}

// ---- Wiring ---------------------------------------------------------------------------

function setStatus(s: string) { $('sp-status').textContent = s; }
function fmt(sec: number) { const s = Math.round(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

$<HTMLFormElement>('sp-link-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('sp-link');
  const link = classifyLink(input.value);
  if (link.kind === 'spotify') { input.value = ''; void openTrack(link.id); return; }
  if (link.kind === 'spotify-other') { setStatus(`That Spotify ${link.what} link isn't a single song. Paste a song link.`); return; }
  setStatus('That is not a Spotify song link. Other links and files go on the main page.');
});
$<HTMLFormElement>('sp-lyr-form').addEventListener('submit', (e) => {
  e.preventDefault();
  void findLyrics($<HTMLInputElement>('sp-lyr-q').value, false);
});
$('sp-earlier').addEventListener('click', () => nudge(-0.1));
$('sp-later').addEventListener('click', () => nudge(0.1));

const start = new URLSearchParams(location.search).get('track') ?? '';
const startLink = classifyLink(`spotify:track:${start}`);
if (startLink.kind === 'spotify') void openTrack(startLink.id);
else setStatus('Paste a Spotify song link to start.');
requestAnimationFrame(frame);
