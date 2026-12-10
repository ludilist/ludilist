import pino from 'pino';

/** JSON logs for the scripts (migrations, seed, import). Level set with LOG_LEVEL, `info` when unset or empty. */
export const log = pino({ level: process.env.LOG_LEVEL || 'info' });
