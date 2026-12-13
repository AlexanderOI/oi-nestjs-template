// Promise.race keeps a handler on `promise`, so a rejection after the timeout
// is not an unhandled rejection.
export async function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  timeoutError: Error | string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          typeof timeoutError === 'string'
            ? new Error(timeoutError)
            : timeoutError,
        ),
      ms,
    );
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
