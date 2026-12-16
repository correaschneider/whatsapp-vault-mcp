import path from 'node:path';
import pino from 'pino';
import { AttentionFeed } from './application/attention-feed.js';
import { ArchiveService } from './application/archive-service.js';
import { ChatCatalog } from './application/chat-catalog.js';
import { MessagingService } from './application/messaging-service.js';
import { RecentBuffer } from './application/recent-buffer.js';
import { WatchlistService } from './application/watchlist-service.js';
import { loadConfig } from './config.js';
import type { Clock } from './domain/ports.js';
import { SendPolicy } from './domain/send-policy.js';
import { startHttpServer } from './infrastructure/http/http-server.js';
import { createMcpServer } from './infrastructure/mcp/mcp-server.js';
import { JsonContactBook } from './infrastructure/store/json-contact-book.js';
import { JsonChatDirectory } from './infrastructure/store/json-chat-directory.js';
import { JsonlMessageRepository } from './infrastructure/store/jsonl-message-repository.js';
import { JsonWatchlistRepository } from './infrastructure/store/json-watchlist-repository.js';
import { ObsidianPeopleIndex } from './infrastructure/vault/people-index.js';
import { ObsidianArchive } from './infrastructure/vault/obsidian-archive.js';
import { BaileysConnection } from './infrastructure/whatsapp/baileys-connection.js';

/** Composição: monta as peças e liga o serviço. */
async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({ level: config.logLevel });
  const clock: Clock = { now: () => Date.now() };

  const messages = new JsonlMessageRepository(path.join(config.dataDir, 'messages'));
  const directory = new JsonChatDirectory(path.join(config.dataDir, 'chats.json'));
  const contacts = new JsonContactBook(path.join(config.dataDir, 'contacts.json'));
  const watchlist = new WatchlistService(new JsonWatchlistRepository(path.join(config.dataDir, 'watchlist.json')));
  const catalog = new ChatCatalog(directory, watchlist);
  const feed = new AttentionFeed({ selfIds: [], keywords: config.attentionKeywords });
  const historyMs = config.historyDays * 24 * 60 * 60 * 1000;
  const archive = new ArchiveService(
    messages,
    directory,
    contacts,
    new ObsidianArchive(config.vaultDir, config.timeZone, config.peopleDir ? new ObsidianPeopleIndex(config.peopleDir) : undefined),
    watchlist,
    new RecentBuffer(historyMs, 500),
    clock,
    config.timeZone,
    feed,
  );
  watchlist.onAdded(async (chatId) => {
    const count = await archive.backfill(chatId);
    if (count > 0) logger.info({ chatId, count }, 'mensagens recentes arquivadas ao incluir a conversa');
  });

  // Nomes novos aparecem aos poucos (agenda, perfil): reescreve as notas uma vez depois da rajada.
  let rebuildTimer: NodeJS.Timeout | undefined;
  const scheduleRebuild = () => {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => void archive.rebuild().catch((err: unknown) => logger.error({ err }, 'falha ao reescrever as notas')), 10_000);
  };

  const connection = new BaileysConnection(
    { authDir: path.join(config.dataDir, 'auth'), historyMaxAgeMs: historyMs, baileysLogLevel: config.baileysLogLevel },
    {
      onMessages: async (batch) => {
        const archived = await archive.handle(batch);
        if (archived > 0) logger.info({ archived, fromHistory: batch.fromHistory }, 'mensagens arquivadas');
      },
      onChats: (chats) => catalog.record(chats),
      onConnected: (selfIds) => feed.setSelfIds(selfIds),
      onContacts: async (entries) => {
        if ((await contacts.remember(entries)).length > 0) scheduleRebuild();
      },
    },
    logger,
  );
  const messaging = new MessagingService(catalog, messages, connection, new SendPolicy(config.send), archive, clock);

  const http = startHttpServer(
    {
      connection,
      catalog,
      watchlist,
      feed,
      directory,
      mcpToken: config.mcpToken,
      logger,
      createMcpServer: () =>
        createMcpServer({ catalog, messaging, watchlist, connection: () => connection.current, timeZone: config.timeZone, setupUrl: config.publicUrl }),
    },
    config.httpHost,
    config.httpPort,
  );
  await archive.rebuild();
  await connection.start();
  logger.info({ setup: config.publicUrl }, 'serviço no ar');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'encerrando');
    http.close();
    await connection.stop();
    await directory.flush();
    await contacts.flush();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
