import { SimWorkerClient } from '../sim/simClient';

let client: SimWorkerClient | null = null;

/** Single simulation client for the page lifetime (workers are expensive to spin up). */
export function getSimClient(): SimWorkerClient {
  client ??= new SimWorkerClient();
  return client;
}
