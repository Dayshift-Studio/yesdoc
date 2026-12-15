/** A step that can't go ahead, with a code an agent can act on and a
 * sentence a person can read. */
export class YesdocError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "YesdocError";
    this.code = code;
    this.details = details;
  }
}
