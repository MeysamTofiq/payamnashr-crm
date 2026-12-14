declare module '*mongo-host.mjs' {
  import type { MongoClient } from 'mongodb';
  export function withTestMongo<T>(action: (client: MongoClient) => Promise<T>): Promise<T>;
}
declare module '*excel-poc.mjs' {
  export function fixtureWorkbook(formula?: string): Promise<Buffer>;
}
