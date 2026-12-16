import { DomainError } from './errors.js';

export interface SendPolicyOptions {
  /** Intervalo mínimo entre dois envios. */
  readonly minIntervalMs: number;
  /** Teto de envios numa janela de uma hora. */
  readonly maxPerHour: number;
  /** Tamanho máximo do texto. */
  readonly maxLength: number;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Limita o ritmo de envio. O número é o principal do usuário, conectado por uma
 * biblioteca não oficial: volume baixo reduz o risco de bloqueio pelo WhatsApp.
 */
export class SendPolicy {
  private sentAt: number[] = [];

  constructor(private readonly options: SendPolicyOptions) {}

  /** Lança `DomainError` se o envio não pode acontecer agora. */
  assertCanSend(text: string, now: number): void {
    const trimmed = text.trim();
    if (!trimmed) throw new DomainError('A mensagem está vazia.');
    if (trimmed.length > this.options.maxLength) {
      throw new DomainError(`A mensagem tem ${trimmed.length} caracteres; o limite é ${this.options.maxLength}.`);
    }
    this.sentAt = this.sentAt.filter((t) => now - t < HOUR_MS);
    const last = this.sentAt.at(-1);
    if (last !== undefined && now - last < this.options.minIntervalMs) {
      const wait = Math.ceil((this.options.minIntervalMs - (now - last)) / 1000);
      throw new DomainError(`Envio muito próximo do anterior: espere ${wait} s.`);
    }
    if (this.sentAt.length >= this.options.maxPerHour) {
      throw new DomainError(`Limite de ${this.options.maxPerHour} envios por hora atingido.`);
    }
  }

  recordSent(now: number): void {
    this.sentAt.push(now);
  }
}
