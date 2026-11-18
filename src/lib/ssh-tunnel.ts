import net from "node:net";

export interface SshTunnelConfig {
  /** SSH login user on the tunnel host. */
  user: string;
  /** SSH server hostname or IP. */
  host: string;
  /** SSH server port. Defaults to 22. */
  port?: number;
  /** Upstream host reached through the tunnel; defaults to the provider baseUrl host. */
  targetHost?: string;
  /** Upstream port reached through the tunnel; defaults to the provider baseUrl port. */
  targetPort?: number;
  /** Preferred local listen port; a free port is chosen when omitted. */
  localPort?: number;
}

const PORT_WAIT_TIMEOUT_MS = 10_000;
const PORT_POLL_INTERVAL_MS = 100;
/** Default idle timeout: tear down a tunnel after 30 minutes with no traffic. */
export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60_000;
/** How often to scan for idle tunnels. */
export const REAP_INTERVAL_MS = 60_000;

/**
 * Finds a free local TCP port by briefly listening on port 0.
 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Waits until `port` is accepting TCP connections on 127.0.0.1.
 */
function waitForPort(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`SSH tunnel local port ${port} did not accept connections within ${PORT_WAIT_TIMEOUT_MS}ms`));
    }, PORT_WAIT_TIMEOUT_MS);
    timer.unref?.();

    const tryConnect = (): void => {
      const socket = new net.Socket();
      socket.setTimeout(1000);
      let settled = false;
      const onError = () => {
        if (settled) return;
        settled = true;
        socket.destroy();
        setTimeout(tryConnect, PORT_POLL_INTERVAL_MS);
      };
      const onConnect = () => {
        if (settled) return;
        settled = true;
        socket.destroy();
        clearTimeout(timer);
        resolve();
      };
      socket.once("error", onError);
      socket.once("connect", onConnect);
      socket.once("timeout", onError);
      socket.connect(port, "127.0.0.1");
    };
    tryConnect();
  });
}

/**
 * A single SSH SOCKS5 dynamic-forwarding tunnel.
 *
 * Spawns `ssh -D localPort -N user@sshHost -p sshPort` and keeps the process
 * alive for the lifetime of the proxy. Requests routed through this tunnel use
 * the SOCKS5 proxy on the returned local port. The operator must already have
 * passwordless SSH access (key agent or ~/.ssh keys); the proxy never supplies
 * a passphrase.
 *
 * The tunnel is torn down automatically after `idleTimeoutMs` with no
 * outbound request through it (codex-relay parity).
 */
export class SshTunnel {
  private config: SshTunnelConfig;
  private proc: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined;
  private localPort: number;
  private startPromise: Promise<number> | undefined;
  private started = false;
  /** ms since epoch of the last request routed through this tunnel. */
  private lastActivity = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** ms of inactivity before this tunnel is torn down. */
  readonly idleTimeoutMs: number;

  constructor(idleTimeoutMs: number = DEFAULT_IDLE_TIMEOUT_MS) {
    this.config = {} as SshTunnelConfig;
    this.localPort = 0;
    this.idleTimeoutMs = idleTimeoutMs;
  }

  /** The local SOCKS5 port the tunnel listens on. Only valid after `start()` resolves. */
  get port(): number {
    return this.localPort;
  }

  /** Whether `start()` has successfully completed. */
  isStarted(): boolean {
    return this.started;
  }

  /** Time since the last request used this tunnel. */
  idleMs(): number {
    return Date.now() - this.lastActivity;
  }

  /** Mark a request as using this tunnel, refreshing the idle clock. */
  touch(): void {
    this.lastActivity = Date.now();
    this.scheduleReap();
  }

  private scheduleReap(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.idleMs() >= this.idleTimeoutMs) {
        void this.stop();
      }
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  /**
   * Starts the SSH tunnel and returns the local SOCKS5 port. Idempotent:
   * repeated calls return the same port without spawning a second process.
   */
  async start(config: SshTunnelConfig): Promise<number> {
    if (this.startPromise) return this.startPromise;
    if (this.started) {
      this.config = config;
      this.touch();
      return this.localPort;
    }

    this.startPromise = (async () => {
      this.config = config;
      // An explicit localPort makes the listen address stable for callers that pin it.
      const port = this.config.localPort ?? await findFreePort();
      this.localPort = port;

      const sshPort = this.config.port ?? 22;

      const args = [
        "ssh",
        "-D", `${port}`,
        "-p", String(sshPort),
        "-N",
        // Do not prompt on first connect; the operator is responsible for host keys.
        "-o", "StrictHostKeyChecking=accept-new",
        "-o", "UserKnownHostsFile=/dev/null",
        // Never interactively request a password; fail fast if key auth is absent.
        "-o", "BatchMode=yes",
        `${this.config.user}@${this.config.host}`,
      ];

      let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
      try {
        proc = Bun.spawn(args, {
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        this.startPromise = undefined;
        throw new Error(`failed to spawn ssh for tunnel to ${this.config.host}: ${error instanceof Error ? error.message : String(error)}`);
      }

      this.proc = proc;

      // Drain stderr so a failed auth / key problem does not block the pipe.
      void proc.stderr;

      // Track process exit so we can clear the started flag if ssh dies.
      void proc.exited.then(() => {
        this.started = false;
        if (this.proc === proc) this.proc = undefined;
      });

      try {
        await waitForPort(port);
      } catch (error) {
        this.startPromise = undefined;
        try { proc.kill("SIGTERM"); } catch { /* best effort */ }
        throw error;
      }

      this.started = true;
      this.touch();
      this.startPromise = undefined;
      return port;
    })();

    return this.startPromise;
  }

  /** Stops the tunnel process, if any. Safe to call when already stopped. */
  async stop(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (this.startPromise) {
      try { await this.startPromise; } catch { /* start failed; nothing running */ }
    }
    const proc = this.proc;
    if (!proc) {
      this.started = false;
      return;
    }
    try {
      proc.kill("SIGTERM");
    } catch {
      /* best effort */
    }
    try {
      await proc.exited;
    } catch {
      /* process may already be gone */
    }
    this.proc = undefined;
    this.started = false;
  }
}

/**
 * Process-wide tunnel registry keyed by a tunnel identity string.
 * Multiple providers sharing the same (user, host, port) reuse one ssh
 * process; each distinct identity gets its own.
 */
class TunnelRegistry {
  private tunnels = new Map<string, SshTunnel>();
  private reapTimer: ReturnType<typeof setInterval> | undefined;

  key(config: SshTunnelConfig): string {
    return `${config.user}@${config.host}:${config.port ?? 22}`;
  }

  get(config: SshTunnelConfig): SshTunnel | undefined {
    return this.tunnels.get(this.key(config));
  }

  set(config: SshTunnelConfig, tunnel: SshTunnel): void {
    this.tunnels.set(this.key(config), tunnel);
  }

  /** Start the periodic idle-reaper. Call once at process startup. */
  startReaper(intervalMs: number = REAP_INTERVAL_MS): void {
    if (this.reapTimer) return;
    this.reapTimer = setInterval(() => {
      for (const tunnel of this.tunnels.values()) {
        if (tunnel.isStarted() && tunnel.idleMs() >= tunnel.idleTimeoutMs) {
          void tunnel.stop();
        }
      }
    }, intervalMs);
    this.reapTimer.unref?.();
  }

  async stopAll(): Promise<void> {
    if (this.reapTimer) {
      clearInterval(this.reapTimer);
      this.reapTimer = undefined;
    }
    for (const tunnel of this.tunnels.values()) {
      await tunnel.stop();
    }
    this.tunnels.clear();
  }
}

const registry = new TunnelRegistry();

/**
 * Obtain (and lazily start) the shared SOCKS5 tunnel for this identity.
 * Returns the local SOCKS5 port to proxy through.
 * Refreshes the idle clock so an active tunnel is not reaped.
 */
export async function resolveSshTunnel(
  config: SshTunnelConfig,
  baseUrl?: string,
): Promise<{ tunnel: SshTunnel; socksPort: number; targetHost?: string; targetPort?: number }> {
  // Resolve the destination before spawning ssh: an unusable baseUrl must fail fast rather
  // than leaving a tunnel process waiting for a connection that can never be used.
  let parsed: URL | undefined;
  if (baseUrl !== undefined) {
    try {
      parsed = new URL(baseUrl.trim());
    } catch {
      throw new Error(`sshTunnel baseUrl is not parseable: ${baseUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`sshTunnel baseUrl is not parseable: ${baseUrl}`);
    }
  }
  const targetHost = config.targetHost ?? parsed?.hostname;
  const targetPort = config.targetPort ?? (parsed ? Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)) : undefined);
  let tunnel = registry.get(config);
  if (!tunnel) {
    tunnel = new SshTunnel();
    registry.set(config, tunnel);
  }
  const port = await tunnel.start(config);
  tunnel.touch();
  return { tunnel, socksPort: port, ...(targetHost ? { targetHost } : {}), ...(targetPort ? { targetPort } : {}) };
}

/** Stop every managed tunnel. Intended for proxy shutdown. */
export async function stopAllSshTunnels(): Promise<void> {
  await registry.stopAll();
}

/** Start the periodic idle reaper for all tunnels. Call once at proxy startup. */
export function startSshTunnelReaper(intervalMs?: number): void {
  registry.startReaper(intervalMs);
}
