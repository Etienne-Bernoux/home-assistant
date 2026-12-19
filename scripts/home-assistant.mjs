export function connectHomeAssistant(url, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${url.replace(/^http/, "ws")}/api/websocket`);
    const pending = new Map();
    let id = 0;
    const call = (message) => new Promise((done, fail) => { pending.set(++id, { done, fail }); ws.send(JSON.stringify({ id, ...message })); });
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "auth_required") return ws.send(JSON.stringify({ type: "auth", access_token: token }));
      if (message.type === "auth_invalid") return reject(new Error("Home Assistant token rejected"));
      if (message.type === "auth_ok") return resolve({ call, close: () => ws.close() });
      const waiter = pending.get(message.id);
      if (waiter) message.success ? waiter.done(message.result) : waiter.fail(new Error(JSON.stringify(message.error)));
    };
    ws.onerror = () => reject(new Error("Home Assistant websocket error"));
  });
}
