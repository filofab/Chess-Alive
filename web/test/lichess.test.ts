import { afterEach, describe, expect, it, vi } from "vitest";
import { LichessClient, PLAY_SCOPE, TOKEN_URL } from "../src/opponents/lichess";

describe("token permissions", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (body: unknown) => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body)));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("reads the list Lichess returns for this token", async () => {
    const fetch = answer({ lip_x: { userId: "anna", scopes: "board:play,challenge:read", expires: null } });
    expect(await new LichessClient("lip_x").scopes()).toEqual(["board:play", "challenge:read"]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://lichess.org/api/token/test"); // the token goes in the body, never in the address
    expect(init).toMatchObject({ method: "POST", body: "lip_x" });
  });

  it("tells a token without permissions from an unknown one", async () => {
    answer({ lip_x: { userId: "anna", scopes: "", expires: null } });
    expect(await new LichessClient("lip_x").scopes()).toEqual([]);
    answer({ lip_x: null });
    expect(await new LichessClient("lip_x").scopes()).toBeNull();
  });

  it("opens Lichess's page with only the needed box ticked", () => {
    const params = new URL(TOKEN_URL).searchParams;
    expect(params.getAll("scopes[]")).toEqual([PLAY_SCOPE]);
    expect(params.get("description")).toBe("Chess Alive");
  });
});
