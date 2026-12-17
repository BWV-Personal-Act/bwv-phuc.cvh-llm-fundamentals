type Fields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: Fields): void;
  warn(event: string, fields?: Fields): void;
  error(event: string, fields?: Fields): void;
}

// One JSON object per line on stderr, so it never mixes with the chat output on stdout.
const log = (level: string, event: string, fields: Fields = {}) =>
  console.error(JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields }));

export const logger: Logger = {
  info: (event, fields) => log("info", event, fields),
  warn: (event, fields) => log("warn", event, fields),
  error: (event, fields) => log("error", event, fields),
};
