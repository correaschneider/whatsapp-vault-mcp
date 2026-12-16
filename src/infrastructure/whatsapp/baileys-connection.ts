import { rm } from 'node:fs/promises';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  isJidGroup,
  isLidUser,
  isPnUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type BaileysEventMap,
  type Contact,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import type { Logger } from 'pino';
import { chatKindOf, phoneFromJid, type Chat } from '../../domain/chat.js';
import { DomainError } from '../../domain/errors.js';
import { describeContent, type ChatMessage, type MessageChange } from '../../domain/message.js';
import type { InboundBatch, MessagingGateway, OutgoingMessage } from '../../domain/ports.js';
import { chatIdOf, mapMessage, type MappingContext } from './message-mapper.js';

export type ConnectionStatus = 'starting' | 'waiting_qr' | 'connecting' | 'open' | 'reconnecting';

export interface ConnectionState {
  readonly status: ConnectionStatus;
  /** Conteúdo do QR atual (vira imagem na página de setup). */
  readonly qr?: string;
  readonly pairingCode?: string;
  readonly phone?: string;
  readonly name?: string;
}

export interface ConnectionHandlers {
  onMessages(batch: InboundBatch): Promise<unknown>;
  onChats(chats: Chat[]): Promise<unknown>;
  /** Nomes de pessoas aprendidos (agenda, perfil). */
  onContacts(entries: Array<{ jid: string; name: string }>): Promise<unknown>;
  /** Conectou: JIDs do próprio usuário (telefone e LID). */
  onConnected(selfIds: string[]): void;
}

export interface ConnectionOptions {
  readonly authDir: string;
  /** Mensagens do histórico mais velhas que isso são descartadas. */
  readonly historyMaxAgeMs: number;
  readonly baileysLogLevel: string;
}

/**
 * Sessão de "aparelho conectado" (WhatsApp Web via Baileys) do número do usuário.
 * Mantém a conexão de pé, traduz os eventos para o domínio e envia mensagens.
 * Nunca marca mensagens como lidas nem aparece "online".
 */
export class BaileysConnection implements MessagingGateway {
  private sock?: WASocket;
  private state: ConnectionState = { status: 'starting' };
  private retries = 0;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly names = new Map<string, string>();
  private readonly lidToPhone = new Map<string, string>();

  constructor(
    private readonly options: ConnectionOptions,
    private readonly handlers: ConnectionHandlers,
    private readonly logger: Logger,
  ) {}

  get current(): ConnectionState {
    return this.state;
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.sock?.end(undefined);
    await this.queue;
  }

  /** Alternativa ao QR: código para digitar no celular em "Conectar com número de telefone". */
  async requestPairingCode(phone: string): Promise<string> {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) throw new DomainError('Informe o número com DDI e DDD, só dígitos.');
    if (!this.sock || this.state.status !== 'waiting_qr') throw new DomainError('Só dá para pedir código enquanto a conexão espera o pareamento.');
    const code = await this.sock.requestPairingCode(digits);
    const formatted = `${code.slice(0, 4)}-${code.slice(4)}`;
    this.state = { ...this.state, pairingCode: formatted };
    return formatted;
  }

  async send(message: OutgoingMessage): Promise<ChatMessage> {
    if (!this.sock || this.state.status !== 'open') throw new DomainError('O WhatsApp não está conectado agora.');
    const quoted = message.replyTo ? toQuotedMessage(message.replyTo) : undefined;
    const sent = await this.sock.sendMessage(message.chatId, { text: message.text }, quoted ? { quoted } : undefined);
    const mapped = sent ? mapMessage(sent, this.context()) : null;
    if (mapped?.type === 'message') return mapped.message;
    return {
      id: sent?.key.id ?? `local-${Date.now()}`,
      chatId: message.chatId,
      sender: this.context().self,
      fromMe: true,
      sentAt: Date.now(),
      kind: 'text',
      text: message.text,
    };
  }

  private async connect(): Promise<void> {
    const { state: auth, saveCreds } = await useMultiFileAuthState(this.options.authDir);
    // Versão atual do WhatsApp Web; a embutida no Baileys fica para trás e o WhatsApp
    // passa a recusar o pareamento. Reserva: a do Baileys.
    const web = await fetchLatestWaWebVersion().catch(() => undefined);
    const { version } = web?.isLatest ? web : await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys, this.logger) },
      logger: this.logger.child({ module: 'baileys' }, { level: this.options.baileysLogLevel }),
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });
    this.sock = sock;

    sock.ev.on('creds.update', () => void saveCreds());
    sock.ev.on('connection.update', (update) => void this.onConnectionUpdate(sock, update));
    sock.ev.on('messages.upsert', ({ messages }) => this.enqueue(() => this.dispatch(messages, false)));
    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings }) =>
      this.enqueue(async () => {
        for (const m of lidPnMappings ?? []) this.rememberLid(m.lid, m.pn);
        this.rememberContacts(contacts);
        await this.handlers.onChats(
          chats
            .filter((c) => c.id && !c.id.endsWith('@broadcast') && !c.id.endsWith('@newsletter'))
            .map((c) => this.toChat(c.id!, c.name ?? undefined, c.conversationTimestamp ? Number(c.conversationTimestamp.toString()) * 1000 : undefined)),
        );
        const cutoff = Date.now() - this.options.historyMaxAgeMs;
        await this.dispatch(messages.filter((m) => Number(m.messageTimestamp?.toString() ?? 0) * 1000 >= cutoff), true);
      }),
    );
    sock.ev.on('lid-mapping.update', ({ lid, pn }) => this.rememberLid(lid, pn));
    sock.ev.on('contacts.upsert', (contacts) => this.rememberContacts(contacts));
    sock.ev.on('contacts.update', (contacts) => this.rememberContacts(contacts as Contact[]));
    sock.ev.on('groups.update', (groups) =>
      this.enqueue(() => this.handlers.onChats(groups.filter((g) => g.id && g.subject).map((g) => this.toChat(g.id!, g.subject)))),
    );
    sock.ev.on('groups.upsert', (groups) => this.enqueue(() => this.handlers.onChats(groups.map((g) => this.toChat(g.id, g.subject)))));
  }

  private async onConnectionUpdate(sock: WASocket, update: BaileysEventMap['connection.update']): Promise<void> {
    if (this.sock !== sock) return;
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      this.state = { status: 'waiting_qr', qr, pairingCode: this.state.pairingCode };
      this.logger.info('aguardando pareamento: abra a página de setup e leia o QR');
    }
    if (connection === 'open') {
      this.retries = 0;
      const id = jidNormalizedUser(sock.user?.id);
      const name = sock.user?.name ?? sock.user?.notify ?? 'Eu';
      this.state = { status: 'open', phone: phoneFromJid(id), name };
      this.logger.info({ phone: this.state.phone }, 'WhatsApp conectado');
      this.handlers.onConnected([id, ...(sock.user?.lid ? [jidNormalizedUser(sock.user.lid)] : [])]);
      this.enqueue(() => this.loadGroups(sock));
    }
    if (connection === 'close') {
      this.sock = undefined;
      if (this.stopped) return;
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        this.logger.warn('aparelho desconectado no celular: apagando a sessão, será preciso parear de novo');
        await rm(this.options.authDir, { recursive: true, force: true });
        this.state = { status: 'starting' };
        this.scheduleReconnect(1_000);
        return;
      }
      const wasWaiting = this.state.status === 'waiting_qr';
      this.state = { ...this.state, status: 'reconnecting', qr: undefined };
      // QR expirado sem leitura: gera outro logo; queda de rede: espera crescente até 60 s.
      const delay = wasWaiting || code === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 2_000 * 2 ** this.retries++);
      this.logger.warn({ code, delay }, 'conexão fechada, reconectando');
      this.scheduleReconnect(delay);
    }
  }

  private scheduleReconnect(delay: number): void {
    setTimeout(() => {
      if (!this.stopped) this.connect().catch((err: unknown) => {
        this.logger.error({ err }, 'falha ao reconectar');
        this.scheduleReconnect(Math.min(60_000, 2_000 * 2 ** this.retries++));
      });
    }, delay);
  }

  private async loadGroups(sock: WASocket): Promise<void> {
    try {
      const groups = await sock.groupFetchAllParticipating();
      await this.handlers.onChats(Object.values(groups).map((g) => this.toChat(g.id, g.subject)));
    } catch (err) {
      this.logger.warn({ err }, 'não consegui listar os grupos');
    }
  }

  private async dispatch(raw: WAMessage[], fromHistory: boolean): Promise<void> {
    const ctx = this.context();
    const messages: ChatMessage[] = [];
    const changes: MessageChange[] = [];
    const chats = new Map<string, Chat>();
    const learned: Array<{ jid: string; name: string }> = [];
    for (const m of raw) {
      if (m.key.remoteJidAlt && m.key.remoteJid && isLidUser(m.key.remoteJid)) this.rememberLid(m.key.remoteJid, m.key.remoteJidAlt);
      if (m.key.participantAlt && m.key.participant && isLidUser(m.key.participant)) this.rememberLid(m.key.participant, m.key.participantAlt);
      let mapped;
      try {
        mapped = mapMessage(m, ctx);
      } catch (err) {
        this.logger.warn({ err, id: m.key.id }, 'mensagem ignorada: formato inesperado');
        continue;
      }
      if (!mapped) continue;
      if (mapped.type === 'change') {
        changes.push(mapped.change);
        continue;
      }
      const message = mapped.message;
      messages.push(message);
      const pushName = m.pushName?.trim();
      if (!message.fromMe && pushName && !this.names.has(message.sender.id)) {
        this.names.set(message.sender.id, pushName);
        learned.push({ jid: message.sender.id, name: pushName });
      }
      const chatName = isJidGroup(message.chatId) ? undefined : message.fromMe ? undefined : message.sender.name;
      chats.set(message.chatId, this.toChat(message.chatId, chatName, message.sentAt));
    }
    if (learned.length > 0) await this.handlers.onContacts(learned);
    if (chats.size > 0) await this.handlers.onChats([...chats.values()]);
    if (messages.length > 0 || changes.length > 0) await this.handlers.onMessages({ messages, changes, fromHistory });
  }

  private context(): MappingContext {
    const id = jidNormalizedUser(this.sock?.user?.id);
    return {
      self: { id, name: this.state.name ?? 'Eu' },
      nameOf: (jid) => this.names.get(jid),
      phoneJidOf: (lid) => this.lidToPhone.get(jidNormalizedUser(lid)),
    };
  }

  private toChat(id: string, name?: string, lastActivityAt?: number): Chat {
    const chatId = isLidUser(id) ? (this.lidToPhone.get(jidNormalizedUser(id)) ?? id) : id;
    const fallback = phoneFromJid(chatId) ? `+${phoneFromJid(chatId)}` : chatId.split('@')[0] ?? chatId;
    return { id: chatId, kind: chatKindOf(chatId), name: name?.trim() || this.names.get(chatId) || fallback, ...(lastActivityAt && { lastActivityAt }) };
  }

  private rememberLid(lid: string, pn: string): void {
    if (isLidUser(lid) && isPnUser(pn)) this.lidToPhone.set(jidNormalizedUser(lid), jidNormalizedUser(pn));
  }

  private rememberContacts(contacts: Array<Partial<Contact>>): void {
    const learned: Array<{ jid: string; name: string }> = [];
    for (const c of contacts) {
      if (c.lid && c.phoneNumber) this.rememberLid(c.lid, c.phoneNumber);
      // Nome salvo na agenda vale mais que o nome de perfil.
      const name = c.name ?? c.notify ?? c.verifiedName;
      if (!name) continue;
      for (const jid of [c.id, c.lid, c.phoneNumber]) {
        if (!jid) continue;
        const normalized = jidNormalizedUser(jid);
        this.names.set(normalized, name);
        if (isPnUser(normalized)) learned.push({ jid: normalized, name });
      }
    }
    if (learned.length > 0) this.enqueue(() => this.handlers.onContacts(learned));
  }

  /** Eventos processados um de cada vez: evita duas reescritas da mesma nota ao mesmo tempo. */
  private enqueue(task: () => Promise<unknown>): void {
    this.queue = this.queue.then(task).catch((err: unknown) => this.logger.error({ err }, 'falha ao processar evento do WhatsApp'));
  }
}

/** Monta a mensagem citada a partir do que está arquivado (sem precisar da mensagem original do Baileys). */
function toQuotedMessage(message: ChatMessage): WAMessage {
  return {
    key: {
      remoteJid: message.chatId,
      id: message.id,
      fromMe: message.fromMe,
      ...(isJidGroup(message.chatId) && { participant: message.sender.id }),
    },
    message: { conversation: describeContent(message) },
  };
}

export { chatIdOf };
