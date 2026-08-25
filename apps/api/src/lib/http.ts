export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const asyncHandler =
  <T extends (...args: never[]) => Promise<unknown>>(fn: T) =>
  (...args: Parameters<T>) =>
    fn(...args);
