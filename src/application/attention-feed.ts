import { attentionReasons, type AttentionProfile, type AttentionReason } from '../domain/attention.js';
import type { ChatMessage } from '../domain/message.js';

export interface FeedEntry {
  /** Sequência crescente, para o consumidor pedir "depois de N". */
  readonly seq: number;
  readonly message: ChatMessage;
  readonly reasons: AttentionReason[];
}

/**
 * Mensagens novas (em tempo real) das conversas lidas, com os motivos de atenção pelas
 * regras. Só em memória e com tamanho limitado: é um feed para notificações, não um
 * histórico (o histórico está no repositório de mensagens).
 */
export class AttentionFeed {
  private entries: FeedEntry[] = [];
  private seq = 0;
  private profile: AttentionProfile;

  constructor(
    profile: AttentionProfile,
    private readonly capacity = 1_000,
  ) {
    this.profile = profile;
  }

  /** Atualiza quem é "eu" (o JID só é conhecido depois de conectar). */
  setSelfIds(selfIds: string[]): void {
    this.profile = { ...this.profile, selfIds };
  }

  push(message: ChatMessage): void {
    if (message.fromMe) return;
    this.entries.push({ seq: ++this.seq, message, reasons: attentionReasons(message, this.profile) });
    if (this.entries.length > this.capacity) this.entries = this.entries.slice(-this.capacity);
  }

  /** Entradas depois de `afterSeq` (sem `afterSeq`: só o cursor atual, nenhuma entrada). */
  after(afterSeq?: number): { cursor: number; entries: FeedEntry[] } {
    if (afterSeq === undefined) return { cursor: this.seq, entries: [] };
    return { cursor: this.seq, entries: this.entries.filter((e) => e.seq > afterSeq) };
  }
}
