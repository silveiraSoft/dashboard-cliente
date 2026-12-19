/**
 * Cliente mínimo de la API REST de GitHub (sin dependencias). Solo usa los endpoints que el
 * portal necesita: leer archivos, crear commits atómicos y consultar el último despliegue.
 *
 * Los commits se hacen con la Git Data API (blobs -> tree -> commit -> ref) para que crear,
 * actualizar o eliminar un dashboard modifique catálogo y HTML en UN solo commit. La
 * actualización de la rama es "compare-and-swap" (force: false): si otro cambio llegó antes,
 * GitHub responde 422 y el almacén reintenta sobre la versión nueva.
 */
/** Datos de conexión con el repositorio. */
export interface GitHubConfig {
  token: string | null;
  owner: string;
  repo: string;
  branch: string;
  apiUrl: string;
}

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export class ConflictError extends Error {}

function statusMessage(status: number, path: string): string {
  switch (status) {
    case 401:
      return "GitHub rechazó el token (401). Revisa que GITHUB_TOKEN sea correcto y no haya expirado.";
    case 403:
      return "GitHub denegó el acceso (403). El token necesita permiso 'Contents: Read and write' sobre el repositorio del portal, o se alcanzó el límite de peticiones.";
    case 404:
      return `No se encontró ${path} (404). Verifica GITHUB_REPO y que el token tenga acceso a ese repositorio.`;
    case 409:
      return "El repositorio está vacío o en conflicto (409). Haz un primer push del proyecto antes de usar el conector.";
    case 422:
      return "GitHub rechazó la operación (422).";
    case 429:
      return "Límite de peticiones de GitHub alcanzado. Espera un minuto e inténtalo de nuevo.";
    default:
      return `GitHub respondió HTTP ${status}.`;
  }
}

export interface ChangeSet {
  path: string;
  /** null elimina el archivo. */
  content: string | null;
}

export class GitHubClient {
  constructor(
    private readonly config: GitHubConfig,
    // Envoltorio: llamar a `fetch` como método de otro objeto falla en Workers ("Illegal invocation").
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)
  ) {}

  private get base(): string {
    return `${this.config.apiUrl}/repos/${encodeURIComponent(this.config.owner)}/${encodeURIComponent(this.config.repo)}`;
  }

  private async request(method: string, path: string, body?: unknown, accept = "application/vnd.github+json", signal?: AbortSignal): Promise<Response> {
    const url = `${this.base}${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          Accept: accept,
          Authorization: `Bearer ${this.config.token ?? ""}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "dashboards-publisher",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000)
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") throw new Error("GitHub no respondió en 30 segundos. Inténtalo de nuevo.");
      throw new Error(`No se pudo conectar con GitHub: ${err instanceof Error ? err.message : String(err)}`);
    }
    return res;
  }

  private async json<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const res = await this.request(method, path, body, undefined, signal);
    if (!res.ok) {
      if (res.status === 422 && method === "PATCH" && path.startsWith("/git/refs/")) throw new ConflictError("La rama cambió mientras se guardaba.");
      throw new GitHubError(res.status, statusMessage(res.status, path));
    }
    return (await res.json()) as T;
  }

  /** Contenido de un archivo en un commit o rama; null si no existe. */
  async readText(path: string, ref: string, signal?: AbortSignal): Promise<string | null> {
    const res = await this.request("GET", `/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`, undefined, "application/vnd.github.raw+json", signal);
    if (res.status === 404) return null;
    if (!res.ok) throw new GitHubError(res.status, statusMessage(res.status, path));
    return await res.text();
  }

  async headSha(signal?: AbortSignal): Promise<string> {
    const ref = await this.json<{ object: { sha: string } }>("GET", `/git/ref/heads/${this.config.branch}`, undefined, signal);
    return ref.object.sha;
  }

  /** Crea un commit con todos los cambios y mueve la rama (sin forzar). Lanza ConflictError si la rama avanzó. */
  async commit(message: string, changes: ChangeSet[], parentSha: string, signal?: AbortSignal): Promise<string> {
    const parent = await this.json<{ tree: { sha: string } }>("GET", `/git/commits/${parentSha}`, undefined, signal);
    const tree: Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }> = [];
    for (const change of changes) {
      if (change.content === null) {
        tree.push({ path: change.path, mode: "100644", type: "blob", sha: null });
      } else {
        const blob = await this.json<{ sha: string }>("POST", "/git/blobs", { content: change.content, encoding: "utf-8" }, signal);
        tree.push({ path: change.path, mode: "100644", type: "blob", sha: blob.sha });
      }
    }
    const newTree = await this.json<{ sha: string }>("POST", "/git/trees", { base_tree: parent.tree.sha, tree }, signal);
    const commit = await this.json<{ sha: string }>("POST", "/git/commits", { message, tree: newTree.sha, parents: [parentSha] }, signal);
    await this.json("PATCH", `/git/refs/heads/${this.config.branch}`, { sha: commit.sha, force: false }, signal);
    return commit.sha;
  }

  private login: string | null = null;

  /** Usuario de GitHub dueño del token (se usa para registrar quién publica cada dashboard). */
  async currentLogin(signal?: AbortSignal): Promise<string> {
    if (this.login) return this.login;
    const res = await this.fetchImpl(`${this.config.apiUrl}/user`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.config.token ?? ""}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "dashboards-publisher"
      },
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000)
    });
    if (!res.ok) throw new GitHubError(res.status, statusMessage(res.status, "/user"));
    const data = (await res.json()) as { login?: unknown };
    if (typeof data.login !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(data.login)) throw new Error("GitHub no devolvió un usuario válido para el token.");
    this.login = data.login;
    return this.login;
  }

  /** Último workflow de despliegue en la rama (para informar si ya está publicado). */
  async latestDeployRun(signal?: AbortSignal): Promise<{ status: string; conclusion: string | null; url: string; sha: string; createdAt: string } | null> {
    const res = await this.request("GET", `/actions/runs?branch=${encodeURIComponent(this.config.branch)}&per_page=5`, undefined, undefined, signal);
    if (!res.ok) return null;
    const data = (await res.json()) as { workflow_runs?: Array<{ name: string; status: string; conclusion: string | null; html_url: string; head_sha: string; created_at: string }> };
    const run = data.workflow_runs?.find((r) => /deploy|pages|publicar/i.test(r.name)) ?? data.workflow_runs?.[0];
    return run ? { status: run.status, conclusion: run.conclusion, url: run.html_url, sha: run.head_sha, createdAt: run.created_at } : null;
  }
}
