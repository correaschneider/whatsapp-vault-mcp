import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import QRCode from 'qrcode';
import type { Logger } from 'pino';
import type { ChatCatalog } from '../../application/chat-catalog.js';
import type { WatchlistService } from '../../application/watchlist-service.js';
import type { AttentionFeed } from '../../application/attention-feed.js';
import type { ChatDirectory } from '../../domain/ports.js';
import { DomainError } from '../../domain/errors.js';
import type { BaileysConnection } from '../whatsapp/baileys-connection.js';
import { renderSetupPage } from './setup-page.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export interface HttpDependencies {
  readonly connection: BaileysConnection;
  readonly catalog: ChatCatalog;
  readonly watchlist: WatchlistService;
  readonly feed: AttentionFeed;
  readonly directory: ChatDirectory;
  readonly createMcpServer: () => McpServer;
  readonly mcpToken: string;
  readonly logger: Logger;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_BODY = 1_000_000;

/**
 * Servidor HTTP local: página de setup (`/`), estado (`/status`) e o MCP (`/mcp`).
 * Feito para ser publicado só em 127.0.0.1. Rejeita Host externo (DNS rebinding) e
 * POST vindo de outra origem; o MCP exige o token.
 */
export function startHttpServer(deps: HttpDependencies, host: string, port: number): Server {
  const server = createServer((req, res) => {
    handle(req, res, deps).catch((err: unknown) => {
      deps.logger.error({ err, url: req.url }, 'erro na requisição HTTP');
      if (!res.headersSent) send(res, 500, 'text/plain', 'Erro interno.');
    });
  });
  server.listen(port, host, () => deps.logger.info({ host, port }, 'HTTP ouvindo'));
  return server;
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: HttpDependencies): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (!LOCAL_HOSTS.has(host)) return send(res, 403, 'text/plain', 'Host não permitido.');

  if (url.pathname === '/mcp') return handleMcp(req, res, deps);
  if (url.pathname === '/api/feed') {
    if (!validToken(req.headers.authorization, deps.mcpToken)) return send(res, 401, 'text/plain', 'Token inválido.');
    const after = url.searchParams.get('after');
    const page = deps.feed.after(after === null ? undefined : Number(after));
    const entries = await Promise.all(
      page.entries.map(async (e) => ({ ...e, chat: (await deps.directory.get(e.message.chatId)) ?? { id: e.message.chatId, name: e.message.chatId } })),
    );
    return send(res, 200, 'application/json', JSON.stringify({ cursor: page.cursor, entries }));
  }

  if (req.method === 'POST' && !sameOrigin(req)) return send(res, 403, 'text/plain', 'Origem não permitida.');

  if (req.method === 'GET' && url.pathname === '/') return sendSetup(res, deps, url.searchParams.get('aviso') ?? undefined);
  if (req.method === 'GET' && url.pathname === '/status') {
    const { qr: _qr, ...state } = deps.connection.current;
    const watched = (await deps.watchlist.current()).toArray();
    return send(res, 200, 'application/json', JSON.stringify({ ...state, watched }));
  }
  if (req.method === 'POST' && url.pathname === '/setup') {
    const form = new URLSearchParams(await readBody(req));
    const added = await deps.watchlist.replace(form.getAll('chat'));
    const total = (await deps.watchlist.current()).toArray().length;
    return redirect(res, `/?aviso=${encodeURIComponent(`Seleção salva: ${total} conversas lidas${added.length ? `, ${added.length} novas` : ''}.`)}`);
  }
  if (req.method === 'POST' && url.pathname === '/pair') {
    const form = new URLSearchParams(await readBody(req));
    try {
      const code = await deps.connection.requestPairingCode(form.get('phone') ?? '');
      return redirect(res, `/?aviso=${encodeURIComponent(`Digite no celular o código ${code}`)}`);
    } catch (err) {
      if (err instanceof DomainError) return redirect(res, `/?aviso=${encodeURIComponent(err.message)}`);
      throw err;
    }
  }
  send(res, 404, 'text/plain', 'Não encontrado.');
}

async function sendSetup(res: ServerResponse, deps: HttpDependencies, notice?: string): Promise<void> {
  const state = deps.connection.current;
  const qrDataUrl = state.qr ? await QRCode.toDataURL(state.qr, { margin: 1, width: 300 }) : undefined;
  const chats = state.status === 'open' ? await deps.catalog.list() : [];
  send(res, 200, 'text/html; charset=utf-8', renderSetupPage({ state, qrDataUrl, chats, notice }));
}

async function handleMcp(req: IncomingMessage, res: ServerResponse, deps: HttpDependencies): Promise<void> {
  if (!validToken(req.headers.authorization, deps.mcpToken)) return send(res, 401, 'text/plain', 'Token inválido.');
  const server = deps.createMcpServer();
  // Sem sessão: cada requisição tem servidor e transporte próprios.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  const body = req.method === 'POST' ? JSON.parse((await readBody(req)) || 'null') : undefined;
  await transport.handleRequest(req, res, body);
}

function validToken(header: string | undefined, expected: string): boolean {
  const given = Buffer.from(header?.replace(/^Bearer\s+/i, '') ?? '');
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return LOCAL_HOSTS.has(new URL(origin).hostname) || LOCAL_HOSTS.has(`[${new URL(origin).hostname}]`);
  } catch {
    return false;
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new DomainError('Corpo da requisição grande demais.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(303, { location });
  res.end();
}
