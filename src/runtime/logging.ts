import pino, { type DestinationStream } from 'pino';
import { loadConfig } from './config';

export function createLogger(destination?: DestinationStream) {
  return pino({
    level: loadConfig().LOG_LEVEL,
    base: null,
    redact: {
      paths: ['password', 'passwordHash', 'currentPassword', 'sessionToken', 'bootstrapToken', 'csrfToken', 'token', 'secret', 'authorization', 'cookie', 'mongodbUri', 'uri',
        '*.password', '*.passwordHash', '*.currentPassword', '*.sessionToken', '*.bootstrapToken', '*.csrfToken', '*.token', '*.secret', '*.authorization', '*.cookie', '*.mongodbUri', '*.uri',
        'req.headers.authorization', 'req.headers.cookie'],
      censor: '[REDACTED]',
    },
  }, destination);
}

let shared: ReturnType<typeof createLogger> | undefined;
export function logger() { return shared ??= createLogger(); }
