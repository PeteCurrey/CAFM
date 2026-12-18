/**
 * Shared domain logic: the rules that must not be wrong.
 *
 * Pure TypeScript — no Prisma, no network, no ambient clock. Consumed by the web app and
 * by the Expo engineer app, which is why it cannot reach for a database or a request
 * context. Anything here can be tested exhaustively and cheaply, and it is.
 */
export * from './money';
export * from './coverage';
export * from './ppm';
export * from './costing';
export * from './permissions';
export * from './scanning';
export * from './geo';
export * from './handset';
export * from './handset-intent';
