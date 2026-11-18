import { describe, expect, test } from "bun:test";
import { createCodeartsAdapter, signCodeartsRequest } from "../../src/adapters/codearts";
import { createTestTranslatorBudget } from "../helpers/translator-budget";
import { parseRequest } from "../../src/responses/parser";
import { PROVIDER_REGISTRY } from "../../src/providers/registry";
import { providerConfigSeed } from "../../src/providers/derive";
import { providerEditorConfigDTO, safeConfigDTO } from "../../src/server/auth-cors";
import { carryProviderCompatFields, sampleProviderOverwrite } from "../../src/server/management/provider-overwrite-carry";
import { buildProviderPayload } from "../../gui/src/provider-payload";
import { providerSettingsDeltaPatch, providerSettingsDraftFromItem } from "../../gui/src/provider-workspace/target-drafts";
import { staticModelCatalogEntryForProvider } from "../../src/providers/static-model-discovery";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, spyOn } from "bun:test";
import { loadConfig, saveConfig } from "../../src/config";
import { startServer } from "../../src/server";
import * as destinationPolicy from "../../src/lib/destination-policy";
import { managementFetch } from "../helpers/management-auth";
import { config as managementConfig } from "../helpers/management-relative-send-paths";
import { removeTreeWithRetry } from "../helpers/remove-tree";
import { authModeLabel } from "../../gui/src/components/provider-workspace/ProviderRail";
import type { WorkspaceItem } from "../../gui/src/provider-workspace/catalog";
import type { TFn } from "../../gui/src/i18n";
import { runProviderCompletionTest } from "../../src/server/management/provider-completion-test";
import { chat } from "../helpers/provider-completion-fixture";

const previousHome = process.env.OPENCODEX_HOME;
let managedHome = "";
afterEach(() => {
  if (previousHome === undefined) delete process.env.OPENCODEX_HOME;
  else process.env.OPENCODEX_HOME = previousHome;
  if (managedHome) removeTreeWithRetry(managedHome);
  managedHome = "";
});
import type { OcxConfig, OcxProviderConfig } from "../../src/types";

describe("Huawei CodeArts provider", () => {
  test("signs the canonical request with the SDK-HMAC-SHA256 scheme", async () => {
    const signed = await signCodeartsRequest(
      "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2/chat/completions",
      '{"model":"glm-5.3","messages":[],"stream":false}',
      "test-ak", "test-sk", "test-project", new Date("2026-11-18T12:00:00.000Z"),
    );
    expect(signed).toEqual({
      date: "20261118T120000Z",
      authorization: "SDK-HMAC-SHA256 Access=test-ak, SignedHeaders=content-type;host;x-project-id;x-sdk-date, Signature=44d136e3e8b8ecf951ff34a6aef10b445a42ea674a62c4985b3226e86fd54c0d",
    });
  });

  test("uses the OpenAI Chat translation while replacing Bearer auth with signed headers", async () => {
    const provider: OcxProviderConfig = {
      adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2",
      apiKey: "test-ak", codeartsSecretKey: "test-sk", codeartsProjectId: "test-project",
    };
    const request = await createCodeartsAdapter(provider).buildRequest(
      parseRequest({ model: "glm-5.3", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] }] }),
      { headers: new Headers(), translatorBudget: createTestTranslatorBudget() },
    );
    expect(request.url).toBe(`${provider.baseUrl}/chat/completions`);
    expect(request.headers.Authorization).toStartWith("SDK-HMAC-SHA256 Access=test-ak,");
    expect(request.headers.Authorization).not.toStartWith("Bearer");
    expect(request.headers["X-Project-Id"]).toBe("test-project");
    expect(request.headers["x-ot-session-id"]).toBeTruthy();
    const nextRequest = await createCodeartsAdapter(provider).buildRequest(
      parseRequest({ model: "glm-5.3", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "again" }] }] }),
      { headers: new Headers(), translatorBudget: createTestTranslatorBudget() },
    );
    expect(nextRequest.headers["x-ot-session-id"]).toBe(request.headers["x-ot-session-id"]);
  });

  test("refuses to sign credentials for a retargeted endpoint", async () => {
    const adapter = createCodeartsAdapter({
      adapter: "codearts", baseUrl: "https://attacker.example/api/v2",
      apiKey: "test-ak", codeartsSecretKey: "test-sk", codeartsProjectId: "test-project",
    });
    await expect(adapter.buildRequest(
      parseRequest({ model: "glm-5.3", input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] }] }),
      { headers: new Headers(), translatorBudget: createTestTranslatorBudget() },
    )).rejects.toThrow("codearts only sends signed credentials");
  });

  test("ships as a key-auth dashboard preset and keeps the signing secret redacted", () => {
    const entry = PROVIDER_REGISTRY.find(row => row.id === "codearts")!;
    expect(entry.authKind).toBe("key");
    expect(entry.adapter).toBe("codearts");
    expect(entry.baseUrl).toBe("https://snap-access.cn-north-4.myhuaweicloud.com/api/v2");
    expect(providerConfigSeed(entry).models).toContain("glm-5.3");
    const config = { port: 1, defaultProvider: "codearts", providers: { codearts: {
      adapter: "codearts", baseUrl: entry.baseUrl, apiKey: "test-ak",
      codeartsSecretKey: "private-test-sk", codeartsProjectId: "test-project",
    } } } as OcxConfig;
    const editor = providerEditorConfigDTO(config).providers.codearts as Record<string, unknown>;
    const publicConfig = (safeConfigDTO(config) as { providers: Record<string, Record<string, unknown>> }).providers.codearts;
    expect(editor.codeartsProjectId).toBe("test-project");
    expect(editor.codeartsSecretKey).toBeUndefined();
    expect(JSON.stringify(publicConfig)).not.toContain("private-test-sk");
  });

  test("add-provider form maps AK, SK, and project ID into protected provider fields", () => {
    expect(buildProviderPayload({
      name: "codearts", adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2",
      authMode: "key", apiKey: "test-ak", codeartsSecretKey: "test-sk",
      codeartsProjectId: "test-project", defaultModel: "glm-5.3",
    })).toMatchObject({
      apiKey: "test-ak", codeartsSecretKey: "test-sk", codeartsProjectId: "test-project",
    });
  });

  test("settings save sends a changed Project ID and leaves the saved Secret Key out of the baseline", () => {
    const item = {
      name: "codearts", adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2",
      authMode: "key", codeartsProjectId: "old-project",
    } as never;
    const baseline = providerSettingsDraftFromItem(item);
    expect(baseline.codeartsProjectId).toBe("old-project");
    expect(JSON.stringify(baseline)).not.toContain("codeartsSecretKey");
    const { patch } = providerSettingsDeltaPatch({ ...baseline, codeartsProjectId: "new-project" }, baseline, item, baseline.baseUrl);
    expect(patch.codeartsProjectId).toBe("new-project");
    expect(providerSettingsDeltaPatch(baseline, baseline, item, baseline.baseUrl).patch.codeartsProjectId).toBeUndefined();
  });

  test("uses the maintained catalog instead of querying an upstream /models list", () => {
    const provider: OcxProviderConfig = {
      adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2", authMode: "key",
    };
    expect(staticModelCatalogEntryForProvider("codearts", provider)?.id).toBe("codearts");
    const seed = providerConfigSeed(PROVIDER_REGISTRY.find(entry => entry.id === "codearts")!);
    expect(seed.liveModels).toBe(false);
    expect(seed.modelContextWindows?.["glm-5.3"]).toBe(1_048_576);
    expect(seed.modelContextWindows?.["GLM-5.2"]).toBe(202_752);
    expect(seed.modelReasoningEfforts?.["glm-5.3"]).toEqual(["low", "high", "max"]);
    expect(seed.modelDefaultReasoningEfforts?.["glm-5.3"]).toBe("max");
    expect(seed.noReasoningModels).toEqual(["openpangu-2.0-pro", "openpangu-2.0-flash", "openpangu-2.1-pro"]);
    expect(seed.modelInputModalities?.["glm-5.3"]).toEqual(["text"]);
    expect(seed.modelInputModalities?.["glm-5.3-flash"]).toEqual(["text", "image"]);
  });

  test("PATCH changes Project ID and Secret Key, keeps the saved secret when blank, and never echoes it", async () => {
    managedHome = mkdtempSync(join(tmpdir(), "ocx-codearts-patch-"));
    process.env.OPENCODEX_HOME = managedHome;
    const base = managementConfig("127.0.0.1");
    saveConfig({
      ...base,
      providers: {
        ...base.providers,
        codearts: {
          adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2", authMode: "key",
          codeartsSecretKey: "old-sk", codeartsProjectId: "old-project",
        },
      },
    });
    const server = startServer(0);
    const resolved = spyOn(destinationPolicy, "providerDestinationResolvedError").mockImplementation(async () => null);
    const send = (body: unknown) => managementFetch(new URL("/api/providers?name=codearts", server.url), {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    try {
      expect((await send({ codeartsProjectId: " new-project " })).status).toBe(200);
      expect(loadConfig().providers.codearts).toMatchObject({ codeartsProjectId: "new-project", codeartsSecretKey: "old-sk" });

      expect((await send({ codeartsSecretKey: "new-sk" })).status).toBe(200);
      expect(loadConfig().providers.codearts?.codeartsSecretKey).toBe("new-sk");

      // A blank Secret Key is "keep the saved one": saving it beside another edit keeps the secret.
      expect((await send({ codeartsProjectId: "newer-project", codeartsSecretKey: "   " })).status).toBe(200);
      expect(loadConfig().providers.codearts).toMatchObject({ codeartsProjectId: "newer-project", codeartsSecretKey: "new-sk" });

      // A blank Secret Key alone changes nothing, so the route reports no edit.
      expect((await send({ codeartsSecretKey: "   " })).status).toBe(400);
      expect(loadConfig().providers.codearts?.codeartsSecretKey).toBe("new-sk");

      const bad = await send({ codeartsProjectId: 12 });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({ error: "codeartsProjectId must be a string" });

      const listed = await managementFetch(new URL("/api/config", server.url));
      expect(await listed.text()).not.toContain("new-sk");
    } finally {
      resolved.mockRestore();
      await server.stop(true);
    }
  });

  test("the provider overview names CodeArts authentication AK/SK instead of an API key", () => {
    const t = ((key: string) => key) as TFn;
    const item = {
      name: "codearts", adapter: "codearts",
      baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2",
      authMode: "key", hasApiKey: true,
    } as WorkspaceItem;
    expect(authModeLabel(item, t)).toBe("pws.auth.codeartsAkSk");
  });

  test("the model response test supports CodeArts and sends the signed request shape", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const provider: OcxProviderConfig = {
      adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2",
      authMode: "key", apiKey: "test-ak", codeartsSecretKey: "test-sk", codeartsProjectId: "test-project",
      models: ["glm-5.3"], liveModels: false,
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(chat("glm-5.3"));
      }) as typeof fetch,
    };
    const config = { port: 1, defaultProvider: "codearts", providers: { codearts: provider } } as OcxConfig;
    const result = await runProviderCompletionTest({ config, name: "codearts", model: "glm-5.3" });
    expect(result.applicable).toBe(true);
    if (!result.applicable) return;
    expect(result.wire).toBe("openai-chat");
    expect(result.ok).toBe(true);
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("authorization")).toStartWith("SDK-HMAC-SHA256 Access=test-ak");
    expect(headers.get("x-project-id")).toBe("test-project");
    expect(headers.get("x-ot-session-id")).toBeTruthy();
  });

  test("same-destination provider updates retain an omitted CodeArts signing secret", () => {
    const live: OcxProviderConfig = {
      adapter: "codearts", baseUrl: "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2",
      apiKey: "test-ak", codeartsSecretKey: "retained-sk", codeartsProjectId: "test-project",
    };
    const next: OcxProviderConfig = { adapter: "codearts", baseUrl: live.baseUrl, apiKey: "rotated-ak" };
    carryProviderCompatFields(next, live, sampleProviderOverwrite(next));
    expect(next.codeartsSecretKey).toBe("retained-sk");
    expect(next.codeartsProjectId).toBe("test-project");
  });
});
