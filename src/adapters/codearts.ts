import type { IncomingMeta, ProviderAdapter } from "./base";
import type { OcxParsedRequest, OcxProviderConfig } from "../types";
import { createOpenAIChatAdapter } from "./openai-chat";

const encoder = new TextEncoder();
const CODEARTS_BASE_URL = "https://snap-access.cn-north-4.myhuaweicloud.com/api/v2";

function assertCodeartsEndpoint(baseUrl: string): void {
  const target = new URL(baseUrl);
  if (target.origin !== "https://snap-access.cn-north-4.myhuaweicloud.com"
    || target.pathname.replace(/\/+$/, "") !== "/api/v2"
    || target.search || target.hash) {
    throw new Error(`codearts only sends signed credentials to ${CODEARTS_BASE_URL}`);
  }
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

/** Huawei CodeArts snap-access SDK-HMAC-SHA256 request authentication. */
export async function signCodeartsRequest(
  url: string, body: string, ak: string, sk: string, projectId: string, now = new Date(),
): Promise<{ authorization: string; date: string }> {
  const target = new URL(url);
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const signedHeaders = "content-type;host;x-project-id;x-sdk-date";
  const canonicalHeaders = [
    `content-type:application/json\n`,
    `host:${target.hostname}\n`,
    `x-project-id:${projectId.trim()}\n`,
    `x-sdk-date:${date}\n`,
  ].join("");
  const path = target.pathname.endsWith("/") ? target.pathname : `${target.pathname}/`;
  const canonicalRequest = `POST\n${path}\n\n${canonicalHeaders}\n${signedHeaders}\n${await sha256(body)}`;
  const stringToSign = `SDK-HMAC-SHA256\n${date}\n${await sha256(canonicalRequest)}`;
  const key = await crypto.subtle.importKey("raw", encoder.encode(sk), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = hex(await crypto.subtle.sign("HMAC", key, encoder.encode(stringToSign)));
  return { authorization: `SDK-HMAC-SHA256 Access=${ak}, SignedHeaders=${signedHeaders}, Signature=${signature}`, date };
}

/**
 * Every header a signed CodeArts POST needs: the SDK signature plus the account-scoped session
 * headers. Exported so diagnostics that build their own request body (the completion test) send
 * the same authenticated shape as the adapter.
 */
export async function codeartsSignedHeaders(
  url: string, body: string, ak: string, sk: string, projectId: string,
): Promise<Record<string, string>> {
  const signed = await signCodeartsRequest(url, body, ak, sk, projectId);
  // Adapter instances are short-lived, so derive the stable Huawei session ID from account
  // identity instead of generating a new one for every request/instance.
  const sessionId = (await sha256(`${ak.trim()}\0${projectId.trim()}`)).slice(0, 32);
  return {
    "X-Sdk-Date": signed.date,
    "X-Project-Id": projectId.trim(),
    Authorization: signed.authorization,
    "x-ot-session-id": sessionId,
    "user-session-id": sessionId,
    "x-ot-parent-session-id": "",
    "x-ot-client-type": "CLI",
    "x-ot-span-id": crypto.randomUUID().replaceAll("-", ""),
    "x-ot-trace-id": crypto.randomUUID().replaceAll("-", ""),
    "x-snap-traceid": crypto.randomUUID().replaceAll("-", ""),
  };
}

export function createCodeartsAdapter(provider: OcxProviderConfig): ProviderAdapter {
  const chat = createOpenAIChatAdapter(provider);
  return {
    ...chat,
    name: "codearts",
    async buildRequest(parsed: OcxParsedRequest, incoming: IncomingMeta) {
      assertCodeartsEndpoint(provider.baseUrl);
      if (!provider.apiKey?.trim() || !provider.codeartsSecretKey?.trim() || !provider.codeartsProjectId?.trim()) {
        throw new Error("codearts requires an Access Key, Secret Key, and Project ID");
      }
      const request = await chat.buildRequest(parsed, incoming);
      delete request.headers.Authorization;
      delete request.headers.authorization;
      Object.assign(request.headers, await codeartsSignedHeaders(
        request.url, request.body, provider.apiKey.trim(), provider.codeartsSecretKey.trim(), provider.codeartsProjectId.trim(),
      ));
      return request;
    },
  };
}
