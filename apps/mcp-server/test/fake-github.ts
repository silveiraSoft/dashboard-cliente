/**
 * Servidor HTTP que imita los endpoints de GitHub que usa el MCP. Permite probar el CRUD
 * completo (commits atómicos, conflictos, borrados) sin tocar GitHub real.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

interface Commit {
  sha: string;
  files: Map<string, string>;
  parents: string[];
}

export interface FakeGitHub {
  url: string;
  token: string;
  owner: string;
  repo: string;
  /** Archivos en la punta de la rama. */
  files(): Map<string, string>;
  commits(): number;
  /** Simula que otro proceso empuja un commit justo antes del próximo PATCH de la rama. */
  raceOnce(): void;
  /** Cambia el usuario dueño del token (simula otra persona publicando). */
  setUser(login: string): void;
  close(): Promise<void>;
}

const sha = (s: string) => createHash("sha1").update(s).digest("hex");

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

export async function startFakeGitHub(initial: Record<string, string> = {}): Promise<FakeGitHub> {
  const token = "github_pat_" + "x".repeat(40);
  const owner = "demo-owner";
  const repo = "dashboard-cliente";
  const commits = new Map<string, Commit>();
  const blobs = new Map<string, string>();
  const trees = new Map<string, Map<string, string>>();
  const root: Commit = { sha: sha("root" + Math.random()), files: new Map(Object.entries(initial)), parents: [] };
  commits.set(root.sha, root);
  let head = root.sha;
  let race = false;
  let commitCount = 0;
  let currentUser = "demo-owner";

  const server: Server = createServer(async (req, res) => {
    const send = (status: number, data?: unknown, raw?: string) => {
      res.writeHead(status, { "Content-Type": raw !== undefined ? "text/plain" : "application/json" });
      res.end(raw !== undefined ? raw : JSON.stringify(data ?? {}));
    };
    if (req.headers.authorization !== `Bearer ${token}`) return send(401, { message: "Bad credentials" });
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && url.pathname === "/user") return send(200, { login: currentUser });
    const prefix = `/repos/${owner}/${repo}`;
    if (!url.pathname.startsWith(prefix)) return send(404);
    const path = url.pathname.slice(prefix.length);
    try {
      if (req.method === "GET" && path.startsWith("/contents/")) {
        const file = decodeURIComponent(path.slice("/contents/".length));
        const ref = url.searchParams.get("ref") ?? "main";
        const commit = commits.get(ref === "main" ? head : ref);
        const content = commit?.files.get(file);
        return content === undefined ? send(404, { message: "Not Found" }) : send(200, undefined, content);
      }
      if (req.method === "GET" && path === "/git/ref/heads/main") return send(200, { object: { sha: head } });
      if (req.method === "GET" && path.startsWith("/git/commits/")) {
        const c = commits.get(path.slice("/git/commits/".length));
        if (!c) return send(404);
        const treeSha = sha("tree" + c.sha);
        trees.set(treeSha, c.files);
        return send(200, { sha: c.sha, tree: { sha: treeSha } });
      }
      if (req.method === "POST" && path === "/git/blobs") {
        const b = await body(req);
        const s = sha("blob" + b.content);
        blobs.set(s, b.content);
        return send(201, { sha: s });
      }
      if (req.method === "POST" && path === "/git/trees") {
        const b = await body(req);
        const base = trees.get(b.base_tree);
        if (!base) return send(422, { message: "bad base tree" });
        const files = new Map(base);
        for (const e of b.tree as Array<{ path: string; sha: string | null }>) {
          if (e.sha === null) files.delete(e.path);
          else files.set(e.path, blobs.get(e.sha)!);
        }
        const s = sha("tree" + Math.random());
        trees.set(s, files);
        return send(201, { sha: s });
      }
      if (req.method === "POST" && path === "/git/commits") {
        const b = await body(req);
        const files = trees.get(b.tree);
        if (!files) return send(422);
        const c: Commit = { sha: sha("commit" + Math.random()), files, parents: b.parents };
        commits.set(c.sha, c);
        return send(201, { sha: c.sha });
      }
      if (req.method === "PATCH" && path === "/git/refs/heads/main") {
        const b = await body(req);
        if (race) {
          race = false;
          const other: Commit = { sha: sha("other" + Math.random()), files: new Map(commits.get(head)!.files), parents: [head] };
          other.files.set("README.md", "cambio concurrente");
          commits.set(other.sha, other);
          head = other.sha;
        }
        const c = commits.get(b.sha);
        if (!c || (!b.force && c.parents[0] !== head)) return send(422, { message: "Update is not a fast forward" });
        head = c.sha;
        commitCount++;
        return send(200, { object: { sha: head } });
      }
      if (req.method === "GET" && path.startsWith("/actions/runs")) {
        return send(200, { workflow_runs: [{ name: "Publicar portal", status: "completed", conclusion: "success", html_url: "https://example.test/run/1", head_sha: head, created_at: new Date().toISOString() }] });
      }
      return send(404, { message: "Not Found" });
    } catch (e) {
      return send(500, { message: String(e) });
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    owner,
    repo,
    files: () => commits.get(head)!.files,
    commits: () => commitCount,
    raceOnce: () => {
      race = true;
    },
    setUser: (login: string) => {
      currentUser = login;
    },
    close: () => new Promise((r) => server.close(() => r()))
  };
}
