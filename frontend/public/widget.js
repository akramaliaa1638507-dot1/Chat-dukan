/*
 * ChatDukan website chat widget (phase 21). A merchant pastes ONE line on their website:
 *   <script src="https://<chatdukan web address>/widget.js" data-shop="<shop slug>" defer></script>
 * It adds a round chat button. The chat itself runs in an iframe from the ChatDukan address, so the merchant's page and the chat
 * cannot read each other (nothing of the visitor's chat, and no token, ever reaches the merchant's page). The script is plain
 * JavaScript with no dependencies and sends no data anywhere: the iframe talks to the ChatDukan API.
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || window.__chatdukanWidget) return;
  var slug = script.getAttribute("data-shop") || "";
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) return;
  var origin;
  try {
    origin = new URL(script.src, window.location.href).origin;
  } catch (_e) {
    return;
  }
  window.__chatdukanWidget = true;

  var open = false;
  var frame = null;

  var button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", "Chat");
  button.setAttribute("aria-expanded", "false");
  button.textContent = "\uD83D\uDCAC";
  button.style.cssText =
    "position:fixed;bottom:20px;right:20px;z-index:2147483000;width:56px;height:56px;border-radius:50%;border:0;" +
    "background:#0f172a;color:#fff;font-size:26px;line-height:56px;text-align:center;cursor:pointer;" +
    "box-shadow:0 4px 14px rgba(0,0,0,.3);padding:0";

  function makeFrame() {
    var f = document.createElement("iframe");
    f.src = origin + "/widget/" + encodeURIComponent(slug);
    f.title = "Chat";
    f.setAttribute("allow", "");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.style.cssText =
      "position:fixed;bottom:88px;right:20px;z-index:2147483000;width:min(380px,calc(100vw - 24px));" +
      "height:min(560px,calc(100vh - 110px));border:0;border-radius:12px;background:#fff;" +
      "box-shadow:0 8px 30px rgba(0,0,0,.3);display:none";
    return f;
  }

  function setOpen(next) {
    open = next;
    if (open && !frame) {
      frame = makeFrame();
      document.body.appendChild(frame);
    }
    if (frame) frame.style.display = open ? "block" : "none";
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  button.addEventListener("click", function () {
    setOpen(!open);
  });

  // The chat window can ask to be closed. Only the iframe we made, from the ChatDukan address, is believed.
  window.addEventListener("message", function (event) {
    if (!frame || event.source !== frame.contentWindow || event.origin !== origin) return;
    if (event.data && event.data.type === "chatdukan:close") setOpen(false);
  });

  function mount() {
    document.body.appendChild(button);
  }
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();
