import { errorMessage } from './errors.ts';

export type ChainReader = {
  call: (method: string, params: unknown[]) => Promise<unknown>;
  readonly url: string | null;
};

export class NodeClient implements ChainReader {
  url: string | null = null;
  private urls: string[];
  private chainId: string;
  private ws: WebSocket | null = null;
  private seq = 0;
  private connecting: Promise<void> | null = null;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  constructor(urls: string[], chainId: string) {
    this.urls = urls;
    this.chainId = chainId;
  }

  async connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.openFirst();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async ping(): Promise<number> {
    const started = performance.now();
    await this.call('get_chain_id', []);
    return Math.max(1, Math.round(performance.now() - started));
  }

  async call(method: string, params: unknown[]): Promise<unknown> {
    return this.callApi('database', method, params);
  }

  async callApi(api: string, method: string, params: unknown[]): Promise<unknown> {
    await this.connect();
    try {
      return await this.raw(api, method, params);
    } catch (error) {
      const message = errorMessage(error);
      if (!message.includes('断开') && !message.includes('超时')) throw error;
      this.closeSocket();
      await this.connect();
      return this.raw(api, method, params);
    }
  }

  close(): void {
    this.closeSocket();
  }

  private async openFirst(): Promise<void> {
    let last = '没有可用节点';
    for (const url of this.urls) {
      try {
        await this.open(url);
        const chainId = await this.raw('database', 'get_chain_id', []);
        if (chainId !== this.chainId) throw new Error(`chain id 不匹配（${String(chainId)}）`);
        this.url = url;
        return;
      } catch (error) {
        last = errorMessage(error);
        this.closeSocket();
      }
    }
    throw new Error(`公共节点都连接失败：${last}`);
  }

  private open(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = window.setTimeout(() => {
        ws.close();
        reject(new Error(`连接超时 ${url}`));
      }, 8000);
      ws.onopen = () => {
        window.clearTimeout(timer);
        this.ws = ws;
        resolve();
      };
      ws.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error(`连接失败 ${url}`));
      };
      ws.onclose = () => {
        for (const waiter of this.pending.values()) waiter.reject(new Error('节点连接已断开'));
        this.pending.clear();
        if (this.ws === ws) this.ws = null;
      };
      ws.onmessage = (event) => {
        let payload: { id?: number; result?: unknown; error?: { message?: string } };
        try {
          payload = JSON.parse(String(event.data)) as typeof payload;
        } catch {
          return;
        }
        if (payload.id === undefined) return;
        const waiter = this.pending.get(payload.id);
        if (!waiter) return;
        this.pending.delete(payload.id);
        if (payload.error) waiter.reject(new Error(payload.error.message || '节点返回错误'));
        else waiter.resolve(payload.result);
      };
    });
  }

  private raw(api: string, method: string, params: unknown[]): Promise<unknown> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('节点连接已断开'));
    }
    const id = this.seq + 1;
    this.seq = id;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`节点请求超时：${method}`));
      }, 20000);
      this.pending.set(id, {
        resolve: (value) => {
          window.clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          window.clearTimeout(timer);
          reject(error);
        },
      });
      ws.send(JSON.stringify({ id, method: 'call', params: [api, method, params] }));
    });
  }

  private closeSocket(): void {
    const ws = this.ws;
    this.ws = null;
    this.url = null;
    if (!ws) return;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }
}
