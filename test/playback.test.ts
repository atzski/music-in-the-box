import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../bridge/bridge.js", import.meta.url), "utf8");

function playerPage(storage = new Map<string, string>()) {
  const timers: (() => void)[] = [];
  const windowListeners = new Map<string, (event: { stopImmediatePropagation(): void }) => void>();
  const documentListeners = new Map<string, ((event: { target: unknown }) => void)[]>();
  const location = { hostname: "music.youtube.com", href: "/watch?v=seed" };
  const media = { videoId: "seed", playlistId: null as string | null, volume: 23, state: 1 };
  const writes: number[] = [];
  const player = {
    getVideoData: () => ({ video_id: media.videoId }),
    getPlaylistId: () => media.playlistId,
    getPlayerState: () => media.state,
    getCurrentTime: () => 10,
    getDuration: () => 200,
    getVolume: () => media.volume,
    setVolume: (value: number) => { media.volume = value; writes.push(value); },
    isMuted: () => false,
    contains: () => true,
    playVideo: () => { media.state = 1; },
    pauseVideo: () => { media.state = 2; },
  };
  const app = { dispatchEvent() {} };
  const document = {
    addEventListener(name: string, handler: (event: { target: unknown }) => void) {
      documentListeners.set(name, [...documentListeners.get(name) ?? [], handler]);
    },
    body: { querySelector: () => null, getAttribute: () => null },
    querySelectorAll: () => [],
    getElementById: () => player,
    querySelector: (selector: string) => selector === "ytmusic-app" ? app : null,
  };
  const context = runInNewContext(
    `window.top = window;${source};window.__ibox`,
    {
      window: { addEventListener: windowListeners.set.bind(windowListeners) },
      document, location, navigator: {}, ytmParse: {},
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      CustomEvent: class {},
      setTimeout: (callback: () => void) => timers.push(callback),
      setInterval() {},
    },
  );
  return {
    app, location, media, writes, storage,
    command: (cmd: string, arg?: unknown) => JSON.parse(context.start({ cmd, arg })),
    flush: () => timers.splice(0).forEach((callback) => callback()),
    unload() {
      let intercepted = false;
      windowListeners.get("beforeunload")?.({ stopImmediatePropagation: () => { intercepted = true; } });
      return intercepted;
    },
    latePlay() {
      media.state = 1;
      documentListeners.get("play")?.forEach((handler) => handler({ target: {} }));
    },
  };
}

const radio = { videoId: "seed", playlistId: "RDAMVMseed" };

describe("transition de lecture du pont distribué", () => {
  it("intercepte uniquement la boîte de sortie de son propre repli", () => {
    const page = playerPage();
    expect(page.unload()).toBe(false);
    page.command("playItem", radio);
    expect(page.unload()).toBe(false);
    page.flush();
    expect(page.unload()).toBe(true);
    expect(page.unload()).toBe(false);
  });

  it("traite Lecture/Pause pendant un lancement comme Pause, y compris au démarrage tardif", () => {
    const page = playerPage();
    page.app.dispatchEvent = () => { page.media.state = 3; };
    page.command("playItem", radio);
    page.command("toggle");
    page.latePlay();
    expect(page.media.state).toBe(2);
    page.flush();
    expect(page.location.href).toBe("/watch?v=seed");
    page.command("toggle");
    expect(page.media.state).toBe(1);
  });
  it("recharge la cible si le titre correspond mais que la radio n’a pas été chargée", () => {
    const page = playerPage();
    expect(page.command("playItem", radio).ok).toBe(true);
    expect(page.command("playbackTarget", radio).ok).toBe(false);
    page.flush();
    expect(page.location.href).toBe("/watch?v=seed&list=RDAMVMseed");
    page.media.playlistId = radio.playlistId;
    expect(page.command("playbackTarget", radio).ok).toBe(true);
  });

  it.each([0, 23])("rétablit %i après réinitialisation du lecteur et après rechargement", (volume) => {
    const page = playerPage();
    expect(page.command("volume", { value: volume }).ok).toBe(true);
    page.app.dispatchEvent = () => { page.media.volume = 100; };
    expect(page.command("playItem", radio).ok).toBe(true);
    expect(page.media.volume).toBe(volume);
    const reloaded = playerPage(page.storage);
    reloaded.media.volume = 100;
    expect(reloaded.command("state").ok.volume).toBe(volume);
    expect(reloaded.writes).toEqual([volume]);
  });

  it("ignore le repli d’une ancienne cible et annule le repli sur Pause", () => {
    const page = playerPage();
    page.command("playItem", { videoId: "old", playlistId: "PLold" });
    page.command("playItem", { videoId: "new", playlistId: "PLnew" });
    Object.assign(page.media, { videoId: "new", playlistId: "PLnew" });
    page.flush();
    expect(page.location.href).toBe("/watch?v=seed");
    page.command("playItem", radio);
    page.command("pause");
    page.flush();
    expect(page.location.href).toBe("/watch?v=seed");
    expect(page.media.state).toBe(2);
  });
});
