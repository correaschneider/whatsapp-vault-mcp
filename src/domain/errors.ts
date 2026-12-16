/** Erro de regra de negócio: a mensagem é mostrada como está para quem pediu a operação. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}
