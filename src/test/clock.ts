import { client } from "@/api/client.gen";

// every answer from here on names the server's time, however far the device clock is from it
export function serveServerTime(serverTime: string) {
  const { fetch = globalThis.fetch } = client.getConfig();
  client.setConfig({
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(input, init);
      response.headers.set("Date", new Date(serverTime).toUTCString());
      return response;
    },
  });
}
