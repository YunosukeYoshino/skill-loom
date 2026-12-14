/**
 * OGP メタタグの取り出しのテスト。
 *
 * GitHub の HTML は属性の並びが安定しないので、`property` と `name` のどちらでも拾い、
 * 並び順に依存しないことを固定する。取り違えるとカードの画像だけが消える。
 */

import { afterEach, describe, expect, test } from "bun:test";
import { clearOgpCache, fetchOgp, parseOgpMeta } from "./ogp";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearOgpCache();
});

describe("parseOgpMeta", () => {
  test("property でも name でも拾い、属性の並びには依存しない", () => {
    const html = `
      <meta property="og:title" content="owner/repo">
      <meta content="A description" name="og:description">
      <meta name='og:image' content='https://example.test/card.png' />
      <meta name="twitter:card" content="summary">
      <meta property="og:empty" content="">
    `;
    expect(parseOgpMeta(html)).toEqual({
      title: "owner/repo",
      description: "A description",
      image: "https://example.test/card.png",
    });
  });

  test("同じ property が複数あれば先勝ち", () => {
    const html =
      '<meta property="og:title" content="first"><meta property="og:title" content="second">';
    expect(parseOgpMeta(html).title).toBe("first");
  });

  test("実体参照は戻してから返す", () => {
    const html =
      '<meta property="og:description" content="a &amp; b &#39;c&#39;">';
    expect(parseOgpMeta(html).description).toBe("a & b 'c'");
  });

  test("範囲外の数値文字参照で例外を投げない", () => {
    const html =
      '<meta property="og:title" content="bad &#999999999; &#x99999999;">';
    expect(parseOgpMeta(html).title).toBe("bad &#999999999; &#x99999999;");
  });
});

describe("fetchOgp", () => {
  test("https 以外の og:image URL は返さない", async () => {
    for (const [repo, image] of [
      ["owner/js", "javascript:alert(1)"],
      ["owner/http", "http://127.0.0.1:8765/internal.png"],
      ["owner/data", "data:image/svg+xml,<svg/>"],
    ] as const) {
      globalThis.fetch = (async () =>
        new Response(
          `<meta property="og:title" content="${repo}"><meta property="og:image" content="${image}">`,
          { status: 200 }
        )) as unknown as typeof fetch;
      const result = await fetchOgp(repo);
      expect(result.image).toBeNull();
    }
  });

  test("https の og:image URL はそのまま返す", async () => {
    globalThis.fetch = (async () =>
      new Response(
        '<meta property="og:title" content="owner/ok"><meta property="og:image" content="https://opengraph.githubassets.com/1/owner/ok">',
        { status: 200 }
      )) as unknown as typeof fetch;
    const result = await fetchOgp("owner/ok");
    expect(result.image).toBe("https://opengraph.githubassets.com/1/owner/ok");
  });

  test("caller の AbortSignal が中断されたら upstream fetch も中断する", async () => {
    let observedSignal: AbortSignal | undefined;
    globalThis.fetch = (async (
      _url: string | URL | Request,
      init?: RequestInit
    ) => {
      observedSignal = init?.signal ?? undefined;
      return await new Promise<Response>((_resolve, reject) => {
        observedSignal?.addEventListener("abort", () =>
          reject(
            observedSignal?.reason ?? new DOMException("Aborted", "AbortError")
          )
        );
      });
    }) as unknown as typeof fetch;

    const controller = new AbortController();
    const pending = fetchOgp("owner/abortable", controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(observedSignal?.aborted).toBe(true);
  });
});
