"use client";

export interface TtsPlaybackProfile {
  text: string;
  senderType: string;
  senderId?: string;
  senderName: string;
  gender?: string | null;
  occupation?: string | null;
  publicProfile?: string | null;
  phase?: number;
  source?: "DM" | "AUTO_DISCUSSION" | "PLAYER_RESPONSE" | "MANUAL";
}

export interface TtsPlaybackCallbacks {
  onStart?: () => void;
  onFinish?: () => void;
  onError?: (error: unknown) => void;
  onSkip?: () => void;
}

export interface TtsPlaybackState {
  pendingCount: number;
  playing: boolean;
  active: boolean;
}

interface QueueItem {
  id: string;
  profile: TtsPlaybackProfile;
  callbacks?: TtsPlaybackCallbacks;
  preparedUrl?: string;
  preparePromise?: Promise<string>;
  revealed: boolean;
  settled: boolean;
  resolve: () => void;
}

const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=";
const PREFETCH_AHEAD = 2;
const PLAYBACK_TIMEOUT_MS = 60_000;
const SEGMENT_MAX_CHARS = 220;

let enabled = true;
let unlocked = false;
let blocked = false;
let playing = false;
let audioEl: HTMLAudioElement | null = null;
let queue: QueueItem[] = [];
let currentItem: QueueItem | null = null;
let currentUrl: string | null = null;
let currentEndWaiter: (() => void) | null = null;
let playbackGeneration = 0;
let itemCounter = 0;
const listeners = new Set<(state: TtsPlaybackState) => void>();

function getAudioElement() {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = "auto";
  }
  return audioEl;
}

export function setTtsPlaybackEnabled(next: boolean) {
  enabled = next;
  if (!next) {
    interruptPlayback();
    notifyListeners();
    return;
  }
  blocked = false;
  void prefetchUpcoming();
  void playNext();
  notifyListeners();
}

export function queueTtsPlayback(
  profile: TtsPlaybackProfile,
  callbacks?: TtsPlaybackCallbacks
): Promise<void> {
  if (!profile.text.trim()) return Promise.resolve();
  if (profile.senderType === "PLAYER") {
    callbacks?.onStart?.();
    callbacks?.onFinish?.();
    return Promise.resolve();
  }
  if (!enabled) {
    callbacks?.onStart?.();
    callbacks?.onSkip?.();
    callbacks?.onFinish?.();
    return Promise.resolve();
  }

  let resolve!: () => void;
  const done = new Promise<void>((r) => {
    resolve = r;
  });

  const segments = splitTtsText(profile.text.trim(), SEGMENT_MAX_CHARS);
  segments.forEach((segment, index) => {
    const first = index === 0;
    const last = index === segments.length - 1;
    queue.push({
      id: `tts-${Date.now()}-${itemCounter++}`,
      profile: { ...profile, text: segment },
      callbacks: {
        onStart: first ? callbacks?.onStart : undefined,
        onError: callbacks?.onError,
        onSkip: last ? callbacks?.onSkip : undefined,
        onFinish: last ? callbacks?.onFinish : undefined,
      },
      revealed: false,
      settled: false,
      resolve: last ? resolve : () => {},
    });
  });
  notifyListeners();

  if (queue.length > 64) {
    const dropped = queue.splice(0, queue.length - 64);
    for (const item of dropped) {
      settleItem(item, { skip: true });
      releaseItemUrl(item);
    }
  }

  void prefetchUpcoming();
  void playNext();
  return done;
}

export async function unlockTtsPlayback() {
  if (unlocked || typeof window === "undefined") return true;
  try {
    const audio = getAudioElement();
    audio.src = SILENT_WAV;
    audio.muted = true;
    await audio.play();
    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
    unlocked = true;
    blocked = false;
    void prefetchUpcoming();
    void playNext();
    return true;
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      blocked = false;
      return false;
    }
    blocked = true;
    console.warn("[tts] unlock failed", err);
    return false;
  }
}

export async function speakTtsNow(profile: TtsPlaybackProfile) {
  interruptPlayback();
  const done = queueTtsPlayback(profile);
  await unlockTtsPlayback();
  void playNext();
  return done;
}

export function stopTtsPlayback() {
  interruptPlayback();
  notifyListeners();
}

/**
 * 玩家明确发言时，语音必须立即让路。已经展示的文字不会被删除；当前项和
 * 排队项都会完整结算 callbacks/promise，避免角色永久停在 SPEAKING 状态。
 */
export function interruptTtsForPlayerTurn() {
  interruptPlayback();
  notifyListeners();
}

/** 阶段切换时不让旧阶段语音跨阶段阻塞新阶段。 */
export function clearTtsPlaybackForPhaseBoundary() {
  interruptPlayback();
  notifyListeners();
}

export function subscribeTtsPlaybackState(listener: (state: TtsPlaybackState) => void) {
  listeners.add(listener);
  listener(getPlaybackState());
  return () => {
    listeners.delete(listener);
  };
}

async function playNext() {
  if (!enabled || playing || typeof window === "undefined") return;
  const item = queue.shift();
  if (!item) return;

  const generation = ++playbackGeneration;
  currentItem = item;
  playing = true;
  notifyListeners();
  try {
    if (blocked) {
      settleItem(item, { skip: true });
      return;
    }

    if (!unlocked) {
      const ok = await unlockTtsPlayback();
      if (!ok) {
        settleItem(item, { skip: true });
        return;
      }
    }

    const url = await ensureAudio(item);
    if (generation !== playbackGeneration || currentItem !== item || item.settled) {
      releaseItemUrl(item);
      return;
    }
    currentUrl = url;
    const audio = getAudioElement();
    audio.src = url;
    audio.muted = false;
    revealItem(item);
    await audio.play();
    await waitForAudioToEnd(audio);
    if (generation === playbackGeneration && currentItem === item) {
      settleItem(item);
    }
  } catch (err) {
    if (generation !== playbackGeneration || item.settled) return;
    if ((err as Error).name === "NotAllowedError") {
      blocked = true;
    }
    console.warn("[tts] playback failed", err);
    settleItem(item, { error: err, skip: true });
  } finally {
    if (generation !== playbackGeneration) return;
    releaseItemUrl(item);
    currentItem = null;
    currentUrl = null;
    playing = false;
    notifyListeners();
    void prefetchUpcoming();
    if (!blocked || queue.length > 0) void playNext();
  }
}

async function ensureAudio(item: QueueItem): Promise<string> {
  if (item.preparedUrl) return item.preparedUrl;
  if (!item.preparePromise) {
    item.preparePromise = fetchAudio(item.profile)
      .then((url) => {
        item.preparedUrl = url;
        return url;
      })
      .catch((err) => {
        item.preparePromise = undefined;
        throw err;
      });
  }
  return item.preparePromise;
}

async function prefetchUpcoming() {
  if (!enabled || blocked || typeof window === "undefined") return;
  const upcoming = queue.slice(0, PREFETCH_AHEAD);
  await Promise.all(
    upcoming.map((item) =>
      ensureAudio(item).catch((err) => {
        console.warn("[tts] prefetch failed", err);
      })
    )
  );
}

async function fetchAudio(profile: TtsPlaybackProfile) {
  const res = await fetch("/api/audio/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? "TTS 生成失败");
  }

  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

function waitForAudioToEnd(audio: HTMLAudioElement) {
  return new Promise<void>((resolve) => {
    let timeout: number | null = null;
    const done = () => {
      if (timeout !== null) window.clearTimeout(timeout);
      audio.onended = null;
      audio.onerror = null;
      if (currentEndWaiter === done) currentEndWaiter = null;
      resolve();
    };
    currentEndWaiter = done;
    audio.onended = done;
    audio.onerror = done;
    timeout = window.setTimeout(done, PLAYBACK_TIMEOUT_MS);
  });
}

function revealItem(item: QueueItem) {
  if (item.revealed) return;
  item.revealed = true;
  item.callbacks?.onStart?.();
}

function settleItem(item: QueueItem, opts: { error?: unknown; skip?: boolean } = {}) {
  if (item.settled) return;
  item.settled = true;
  revealItem(item);
  if (opts.error) item.callbacks?.onError?.(opts.error);
  if (opts.skip) item.callbacks?.onSkip?.();
  item.callbacks?.onFinish?.();
  item.resolve();
}

function revealQueuedWithoutAudio() {
  const pending = queue;
  queue = [];
  for (const item of pending) {
    settleItem(item, { skip: true });
    releaseItemUrl(item);
  }
  notifyListeners();
}

function interruptPlayback() {
  playbackGeneration += 1;
  stopCurrentAudioElement();
  if (currentItem) {
    settleItem(currentItem, { skip: true });
    releaseItemUrl(currentItem);
  }
  currentItem = null;
  currentUrl = null;
  playing = false;
  revealQueuedWithoutAudio();
}

function stopCurrentAudioElement() {
  blocked = false;
  currentEndWaiter?.();
  currentEndWaiter = null;
  if (audioEl) {
    audioEl.onended = null;
    audioEl.onerror = null;
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
  }
}

function releaseItemUrl(item: QueueItem) {
  const url = item.preparedUrl;
  if (!url) return;
  URL.revokeObjectURL(url);
  if (currentUrl === url) currentUrl = null;
  item.preparedUrl = undefined;
}

function getPlaybackState(): TtsPlaybackState {
  return {
    pendingCount: queue.length,
    playing,
    active: playing || currentItem !== null || queue.length > 0,
  };
}

function notifyListeners() {
  const state = getPlaybackState();
  for (const listener of listeners) {
    listener(state);
  }
}

export function splitTtsText(text: string, maxChars: number) {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) return [cleaned];

  const sentences =
    cleaned.match(/[^。！？!?；;]+[。！？!?；;]?/g)?.map((item) => item.trim()).filter(Boolean) ?? [cleaned];
  const segments: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
    } else if ((current + sentence).length <= maxChars) {
      current += sentence;
    } else {
      pushChunked(segments, current, maxChars);
      current = sentence;
    }
  }
  pushChunked(segments, current, maxChars);
  return segments.length > 0 ? segments : [cleaned.slice(0, maxChars)];
}

function pushChunked(segments: string[], value: string, maxChars: number) {
  const trimmed = value.trim();
  if (!trimmed) return;
  if (trimmed.length <= maxChars) {
    segments.push(trimmed);
    return;
  }
  for (let start = 0; start < trimmed.length; start += maxChars) {
    segments.push(trimmed.slice(start, start + maxChars));
  }
}
