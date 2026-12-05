import pino from "pino";

export interface AppLogger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export function createLogger(options?: {
  level?: string;
  destination?: "stderr" | "silent" | string;
}): AppLogger {
  const level = options?.level ?? process.env.ALHACKER_LOG_LEVEL ?? "info";
  const dest = options?.destination ?? "stderr";

  if (dest === "silent") {
    return {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    };
  }

  const stream = dest === "stderr" ? pino.destination(2) : pino.destination({ dest, sync: false });

  const logger = pino(
    {
      level,
      redact: {
        paths: [
          "apiKey",
          "*.apiKey",
          "token",
          "*.token",
          "secret",
          "*.secret",
          "password",
          "*.password",
          "headers.authorization",
          "headers.Authorization",
        ],
        censor: "[REDACTED]",
      },
    },
    stream,
  );

  return {
    debug: (msg, meta) => (meta ? logger.debug(meta, msg) : logger.debug(msg)),
    info: (msg, meta) => (meta ? logger.info(meta, msg) : logger.info(msg)),
    warn: (msg, meta) => (meta ? logger.warn(meta, msg) : logger.warn(msg)),
    error: (msg, meta) => (meta ? logger.error(meta, msg) : logger.error(msg)),
  };
}
