// Check before importing the application, which starts camera/audio workers.
require("dotenv").config();
const net = require("net");

if ((process.env.WHISPLAY_WEB_ENABLED || "").toLowerCase() === "true") {
  const port = Number(process.env.WHISPLAY_WEB_PORT || "17880");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("[Startup] WHISPLAY_WEB_PORT must be a number between 1 and 65535.");
    process.exitCode = 1;
  } else {
    const probe = net.createServer();
    probe.once("error", (error) => {
      if (error.code === "EADDRINUSE") {
        console.error(`[Startup] Port ${port} is already in use. Another chatbot may already be running.`);
        console.error(`[Startup] Open http://<Pi-IP>:${port}/ or stop the existing instance before starting again.`);
        console.error(`[Startup] Check the owner with: ss -ltnp 'sport = :${port}'`);
      } else {
        console.error(`[Startup] Cannot open web port ${port}: ${error.message}`);
      }
      process.exitCode = 1;
    });
    probe.listen(port, "0.0.0.0", () => probe.close());
  }
}
