export class AppError extends Error {
  code: string;
  details?: unknown;

  constructor(code: string, message: string = code, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}
