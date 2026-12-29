const SENSITIVE_KEY =
  /password|passwd|secret|token|hash|credential|authorization|cookie|api_?key|private_?key/i;

/**
 * A JSON copy of `value` without the sensitive keys at any depth, or null when
 * there is nothing to keep. Throws on what JSON cannot hold.
 */
export function snapshot(value: unknown): unknown {
  const json = JSON.stringify(value, (key, item: unknown) =>
    SENSITIVE_KEY.test(key) ? undefined : item,
  );

  return json === undefined ? null : JSON.parse(json);
}
