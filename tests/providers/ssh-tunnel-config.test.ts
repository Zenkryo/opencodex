import { describe, expect, test } from "bun:test";
import { providerConfigSchema } from "../../src/config/schema/leaf-validators";
import { resolveSshTunnel } from "../../src/lib/ssh-tunnel";

const base = { adapter: "openai-chat", baseUrl: "https://api.example.com/v1", authMode: "key" };

describe("sshTunnel provider config validation", () => {
  test("accepts a minimal sshTunnel block (user + host)", () => {
    const candidate = { ...base, sshTunnel: { user: "opencodex", host: "tunnel.example.com" } };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(true);
  });

  test("accepts a full sshTunnel block with all optional fields", () => {
    const candidate = {
      ...base,
      sshTunnel: {
        user: "opencodex",
        host: "10.0.0.5",
        port: 2222,
        targetHost: "api.llm-provider.com",
        targetPort: 8443,
        localPort: 12345,
      },
    };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(true);
  });

  test("rejects sshTunnel with missing user", () => {
    const candidate = { ...base, sshTunnel: { host: "tunnel.example.com" } };
    const result = providerConfigSchema.safeParse(candidate);
    expect(result.success).toBe(false);
    if (!result.success) {
      const issues = result.error.issues.map(i => i.path.join("."));
      expect(issues.some(p => p.includes("sshTunnel") && p.includes("user"))).toBe(true);
    }
  });

  test("rejects sshTunnel with missing host", () => {
    const candidate = { ...base, sshTunnel: { user: "opencodex" } };
    const result = providerConfigSchema.safeParse(candidate);
    expect(result.success).toBe(false);
    if (!result.success) {
      const issues = result.error.issues.map(i => i.path.join("."));
      expect(issues.some(p => p.includes("sshTunnel") && p.includes("host"))).toBe(true);
    }
  });

  test("rejects sshTunnel with empty user", () => {
    const candidate = { ...base, sshTunnel: { user: "", host: "tunnel.example.com" } };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(false);
  });

  test("rejects sshTunnel with empty host", () => {
    const candidate = { ...base, sshTunnel: { user: "opencodex", host: "" } };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(false);
  });

  test("rejects sshTunnel port out of range", () => {
    const candidate = { ...base, sshTunnel: { user: "opencodex", host: "tunnel.example.com", port: 0 } };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(false);
    const candidate2 = { ...base, sshTunnel: { user: "opencodex", host: "tunnel.example.com", port: 70000 } };
    expect(providerConfigSchema.safeParse(candidate2).success).toBe(false);
  });

  test("rejects sshTunnel targetPort out of range", () => {
    const candidate = { ...base, sshTunnel: { user: "opencodex", host: "tunnel.example.com", targetPort: -1 } };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(false);
  });

  test("rejects sshTunnel localPort out of range", () => {
    const candidate = { ...base, sshTunnel: { user: "opencodex", host: "tunnel.example.com", localPort: 65536 } };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(false);
  });

  test("rejects unknown sshTunnel sub-fields (strict object)", () => {
    const candidate = {
      ...base,
      // @ts-expect-error intentionally passing an unknown field to verify strict rejection
      sshTunnel: { user: "opencodex", host: "tunnel.example.com", bogus: true },
    };
    expect(providerConfigSchema.safeParse(candidate).success).toBe(false);
  });
});

describe("resolveSshTunnel target defaults", () => {
  test("throws when baseUrl is unparseable", async () => {
    await expect(
      resolveSshTunnel({ user: "opencodex", host: "tunnel.example.com" }, "not-a-url"),
    ).rejects.toThrow(/not parseable/);
  });
});
