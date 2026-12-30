/** The page Claude shows in the chat for each image (MCP Apps protocol, 2026-01-26). */
export const VIEWER_HTML = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>ChatGPT image</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font: 14px/1.4 system-ui, sans-serif; color: light-dark(#222, #eee); }
  img { display: block; max-width: 100%; max-height: 560px; border-radius: 10px; }
  p { margin: 0; padding: 12px 0; }
  button { margin: 10px 0 2px; padding: 7px 14px; font: inherit; color: inherit; cursor: pointer;
    background: transparent; border: 1px solid light-dark(#bbb, #666); border-radius: 8px; }
  [hidden] { display: none; }
</style>
<main>
  <p id="status" role="status">Creating image…</p>
  <img id="image" alt="" hidden>
  <button id="open" type="button" hidden>Open full size</button>
</main>
<script>
  const $ = (id) => document.getElementById(id);
  const send = (message) => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const setTheme = (context) => {
    if (context?.theme) document.documentElement.style.colorScheme = context.theme;
  };

  function show(result) {
    const image = result.content?.find((part) => part.type === "image");
    const { url, prompt } = result.structuredContent ?? {};
    if (image) {
      $("image").src = "data:" + image.mimeType + ";base64," + image.data;
      $("image").alt = prompt ?? "Generated image";
    }
    $("image").hidden = !image;
    $("status").hidden = Boolean(image);
    $("status").textContent = result.isError
      ? result.content?.find((part) => part.type === "text")?.text ?? "The image could not be created."
      : "The image is ready, but it has no preview.";
    $("open").hidden = !url;
    $("open").onclick = () => send({ id: 2, method: "ui/open-link", params: { url } });
  }

  addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.jsonrpc !== "2.0") return;
    if (data.id === 1 && data.result) {
      setTheme(data.result.hostContext);
      send({ method: "ui/notifications/initialized" });
      new ResizeObserver(() => send({
        method: "ui/notifications/size-changed",
        params: { width: document.documentElement.scrollWidth, height: Math.ceil(document.querySelector("main").getBoundingClientRect().height) },
      })).observe(document.querySelector("main"));
    } else if (data.method === "ui/notifications/tool-result") show(data.params);
    else if (data.method === "ui/notifications/tool-cancelled") $("status").textContent = "Cancelled.";
    else if (data.method === "ui/notifications/host-context-changed") setTheme(data.params);
    else if (data.method && data.id !== undefined) send({ id: data.id, result: {} });
  });

  send({ id: 1, method: "ui/initialize", params: {
    protocolVersion: "2026-01-26",
    appInfo: { name: "chatgpt-images-viewer", version: "1.0.0" },
    appCapabilities: {},
  } });
</script>
</html>`;
