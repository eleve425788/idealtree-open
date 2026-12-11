/**
 * IdealTree Admin Dashboard server
 *
 * Serves the control UI and a JSON API backed by a live IdealTree node,
 * optional mesh listener, cloud hub, and on-device AI runtime.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, extname } from "node:path";
import { createIdealTree, type IdealTreeClient } from "@idealtree/sdk";
import { createEdgeAI, type EdgeAIRuntime } from "@idealtree/ai";
import { createMeshNetwork, type MeshNetwork } from "@idealtree/mesh";
import { createCloudHub, createHttpCloudAdapter, type CloudHub } from "@idealtree/cloud";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, "../public");

export interface DashboardContext {
  tree: IdealTreeClient;
  ai: EdgeAIRuntime;
  mesh: MeshNetwork;
  hub: CloudHub;
  startedAt: number;
}

export function createDashboardContext(): DashboardContext {
  const tree = createIdealTree({ nodeId: "dashboard-node" });
  const ai = createEdgeAI();
  const mesh = createMeshNetwork({ nodeId: "dashboard-mesh" });
  const hub = createCloudHub({ nodeId: "dashboard-hub" });

  mesh.setSyncHandlers({
    exportAll: () => tree.database.exportAll(true),
    applyAll: async (records) => {
      for (const record of records) await tree.database.applyRemote(record);
    },
  });

  return { tree, ai, mesh, hub, startedAt: Date.now() };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

async function serveStatic(res: ServerResponse, urlPath: string): Promise<void> {
  const safe = urlPath === "/" ? "/index.html" : urlPath;
  const filePath = join(publicDir, safe.replace(/\?.*$/, ""));
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const data = await readFile(filePath);
    res.writeHead(200, { "content-type": MIME[extname(filePath)] ?? "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

export function createDashboardServer(ctx: DashboardContext, port = 8787) {
  const server = createServer((req, res) => {
    void handle(req, res, ctx);
  });

  return {
    async listen(bindPort = port) {
      const meshInfo = await ctx.mesh.listen(0);
      const hubInfo = await ctx.hub.listen(0);
      ctx.tree.sync.addPeer(
        createHttpCloudAdapter({
          url: hubInfo.url,
          nodeId: ctx.hub.nodeId,
        }),
      );

      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(bindPort, "127.0.0.1", () => resolve());
      });

      const addr = server.address();
      const actualPort = addr && typeof addr !== "string" ? addr.port : bindPort;
      return {
        url: `http://127.0.0.1:${actualPort}`,
        mesh: `ws://127.0.0.1:${meshInfo.port}`,
        cloud: hubInfo.url,
      };
    },
    async close() {
      await ctx.mesh.close();
      await ctx.hub.close();
      ctx.tree.dispose();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: DashboardContext,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, ctx, url);
      return;
    }
    await serveStatic(res, url.pathname);
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: DashboardContext,
  url: URL,
): Promise<void> {
  const { tree, ai, mesh, hub } = ctx;

  if (req.method === "GET" && url.pathname === "/api/status") {
    const docs = await tree.database.exportAll(true);
    sendJson(res, 200, {
      nodeId: tree.nodeId,
      uptimeMs: Date.now() - ctx.startedAt,
      sync: {
        status: tree.sync.getStatus(),
        queueSize: tree.sync.getQueueSize(),
        peers: tree.sync.listPeers(),
      },
      storage: {
        keys: tree.storage.listKeys().length,
        blobs: (await tree.storage.list()).length,
      },
      database: {
        collections: tree.database.listCollections(),
        documents: docs.length,
      },
      mesh: {
        nodeId: mesh.nodeId,
        address: mesh.getAddress(),
        peers: mesh.listPeers(),
      },
      cloud: {
        nodeId: hub.nodeId,
        url: hub.getUrl(),
        documents: (await hub.backend.getAll()).length,
      },
      ai: {
        models: ai.listModels(),
      },
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/documents") {
    sendJson(res, 200, await tree.database.exportAll(true));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/documents") {
    const body = JSON.parse(await readBody(req)) as {
      collection: string;
      id: string;
      data: Record<string, unknown>;
    };
    const record = await tree.put(body.collection, body.id, body.data as never);
    sendJson(res, 200, record);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/sync") {
    const result = await tree.synchronize();
    sendJson(res, 200, result);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/ai/infer") {
    const body = JSON.parse(await readBody(req)) as {
      prompt: string;
      modelId?: string;
      context?: string;
    };
    const result = await ai.infer(body);
    sendJson(res, 200, result);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/ai/embed") {
    const body = JSON.parse(await readBody(req)) as { text: string };
    const result = await ai.embed(body.text);
    sendJson(res, 200, result);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/mesh/connect") {
    const body = JSON.parse(await readBody(req)) as { address: string };
    const nodeId = await mesh.connect(body.address);
    tree.sync.addPeer(mesh.asSyncPeer(nodeId));
    sendJson(res, 200, { connected: nodeId, peers: mesh.listPeers() });
    return;
  }

  sendJson(res, 404, { error: "not found" });
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 8787);
  const ctx = createDashboardContext();

  // Seed a welcome document so the UI isn't empty.
  await ctx.tree.put("system", "welcome", {
    title: "IdealTree Open",
    body: "Admin dashboard online. Edge node ready.",
  });

  const dashboard = createDashboardServer(ctx, port);
  const info = await dashboard.listen(port);
  console.log(`IdealTree dashboard  ${info.url}`);
  console.log(`Mesh listener        ${info.mesh}`);
  console.log(`Cloud hub            ${info.cloud}`);
}

import { pathToFileURL } from "node:url";

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
