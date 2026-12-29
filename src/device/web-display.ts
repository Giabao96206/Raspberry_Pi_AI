import { setHttpStream } from "./http-stream";
import { cameraStream } from "./camera-stream";
import { onSpeechVisual, speechVisualSnapshot } from "./speech-visual";
import { onArchiveChanged } from "../memory/archive";
import { registerMemoryRoutes } from "../memory/routes";
import fs from "fs";
import path from "path";
import http from "http";
import { Socket } from "net";
import Koa from "koa";
import Router from "@koa/router";
import serve from "koa-static";
import bodyParser from "koa-bodyparser";
import { WebSocketServer, WebSocket, RawData } from "ws";
import {
  dataDir,
  cameraFeedDir,
  robotKeyframesDir,
} from "../utils/dir";
import { getImageMimeType } from "../utils/image";
import { robotNavigationService } from "./robot-navigation";
import {
  webAudioBridge,
  FRAME_AUDIO_CHUNK,
  FRAME_LIVE_CAMERA,
  FRAME_CAMERA_CAPTURE,
  type WebAudioBridgeServer,
} from "./web-audio-bridge";
import type { Status } from "./display";
import { environmentWebReader } from "./web-environment";
import { featureStore } from "../features/store";
import { createWebAuth, webDisplayIsPrivate } from "./web-auth";
import { registerDocumentRoutes } from "../documents/routes";
import { registerHandGamesRoutes } from "./hand-games-routes";
import { registerTravelRoutes } from "../maps/routes";
import { onTravelMap } from "../maps/travel";
import { registerSimulationRoutes } from "../simulations/routes";
import { onSimulation } from "../simulations/service";
import { registerGmailNotificationRoutes } from "./gmail-notification-routes";

type ButtonHandler = () => void;

type TextInputHandler = (text: string) => void;

interface WebDisplayOptions {
  host: string;
  port: number;
  onButtonPress: ButtonHandler;
  onButtonRelease: ButtonHandler;
  onTextInput?: TextInputHandler;
}

export class WebDisplayServer implements WebAudioBridgeServer {
  private app: Koa;
  private router: Router;
  private currentStatus: Status | null = null;
  private imageRevision = 0;
  private cameraFramePath: string | null = null;
  private host: string;
  private port: number;
  private onButtonPress: ButtonHandler;
  private onButtonRelease: ButtonHandler;
  private onTextInput: TextInputHandler;
  private server: http.Server | null = null;
  private wsServer: WebSocketServer | null = null;
  private wsClients = new Set<WebSocket>();
  private unsubscribeChat?: () => void;
  private unsubscribeSpeech?: () => void;
  private unsubscribeTravel?: () => void;
  private unsubscribeSimulation?: () => void;

  constructor(options: WebDisplayOptions) {
    this.host = options.host;
    this.port = options.port;
    this.onButtonPress = options.onButtonPress;
    this.onButtonRelease = options.onButtonRelease;
    this.onTextInput = options.onTextInput || (() => {});
    this.app = new Koa();
    this.app.use(async (ctx, next) => {
      await next();
      if (ctx.path === "/" || ctx.path === "/index.html" || ctx.path === "/hand-games-panel.js") {
        ctx.set("Cache-Control", "no-store, max-age=0");
      }
    });
    const password = process.env.WHISPLAY_WEB_PASSWORD;
    const auth = password ? createWebAuth(password) : undefined;
    if (auth) this.app.use(auth.middleware);
    this.router = new Router();
    this.cameraFramePath = this.resolveCameraFramePath();

    const staticRoot = this.resolveWebRoot();
    this.registerRoutes(staticRoot);
    const parseDefaultBody = bodyParser({jsonLimit:"128kb"}) as unknown as Koa.Middleware;
    const parseMemoryBody = bodyParser({jsonLimit:"2mb"}) as unknown as Koa.Middleware;
    this.app.use((ctx, next) => (ctx.path.startsWith("/api/memory/turns/") ? parseMemoryBody : parseDefaultBody)(ctx, next));
    this.app.use(this.router.routes());
    this.app.use(this.router.allowedMethods());
    this.app.use(serve(staticRoot));

    this.server = http.createServer(this.app.callback());
    this.wsServer = new WebSocketServer({
      server: this.server,
      path: "/ws",
      ...(auth ? { verifyClient: ({ req }: { req: http.IncomingMessage }) => auth.canUpgrade(req) } : {}),
    });
    this.wsServer.on("connection", (socket) => {
      this.wsClients.add(socket);
      if (webDisplayIsPrivate()) socket.send(JSON.stringify(speechVisualSnapshot()));
      if (this.currentStatus) {
        socket.send(JSON.stringify({ type: "state", payload: this.buildStatePayload() }));
      }
      socket.on("message", (message, isBinary) =>
        this.handleWsMessage(socket, message, isBinary),
      );
      socket.on("close", () => this.wsClients.delete(socket));
      socket.on("error", () => this.wsClients.delete(socket));
    });

    this.unsubscribeSpeech = onSpeechVisual(event => {
      if (webDisplayIsPrivate()) this.broadcastToWebClients(JSON.stringify(event));
    });
    this.unsubscribeTravel = onTravelMap(url => {
      if (webDisplayIsPrivate()) this.broadcastToWebClients(JSON.stringify({ type: "travel_map", url }));
    });
    this.unsubscribeSimulation = onSimulation(event => {if(webDisplayIsPrivate())this.broadcastToWebClients(JSON.stringify({type:"simulation",event}));});
    this.unsubscribeChat = onArchiveChanged(action => {
      if (webDisplayIsPrivate()) this.broadcastToWebClients(JSON.stringify({type:"chat_changed", reset:action !== "save", transient:action === "private"}));
    });

    // Register this server with the web-audio bridge so it can send commands
    // to connected browser clients.
    webAudioBridge.setServer(this);

    this.server.listen(this.port, this.host, () => {
      console.log(
        `[WebDisplay] Simulator running at http://${this.host}:${this.port}`,
      );
    });
  }

  updateStatus(status: Status): void {
    const prevCameraMode = this.currentStatus?.camera_mode || false;
    const nextImage = status.image || "";
    const prevImage = this.currentStatus?.image || "";
    if (nextImage !== prevImage) {
      this.imageRevision += 1;
    }
    this.currentStatus = { ...status };
    this.cameraFramePath = this.resolveCameraFramePath(
      this.currentStatus.camera_frame_path,
    );
    const nextCameraMode = this.currentStatus.camera_mode;
    if (!prevCameraMode && nextCameraMode) {
      if (webAudioBridge.isCameraEnabled()) {
        // Use browser camera: tell the web client to start streaming frames.
        webAudioBridge.notifyCameraStreamState(true);
      } else {
        this.sendCameraDaemonCommand("start_stream");
      }
    } else if (prevCameraMode && !nextCameraMode) {
      if (webAudioBridge.isCameraEnabled()) {
        webAudioBridge.notifyCameraStreamState(false);
      } else {
        this.sendCameraDaemonCommand("stop_stream");
      }
    }
    this.broadcastState();
  }

  close(): void {
    this.unsubscribeChat?.();
    this.unsubscribeSpeech?.();
    this.unsubscribeTravel?.();
    this.unsubscribeSimulation?.();
    webAudioBridge.setServer(null);
    this.wsServer?.close();
    this.wsServer = null;
    this.wsClients.clear();
    this.server?.close();
    this.server?.closeAllConnections(); // End MJPEG clients and abort their upstreams.
    this.server = null;
  }

  /** Broadcast a text or binary message to every connected browser client. */
  broadcastToWebClients(message: string | Buffer): void {
    for (const client of this.wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  }

  /** Return the number of currently connected browser clients. */
  getWebClientCount(): number {
    return this.wsClients.size;
  }

  private resolveWebRoot(): string {
    return path.resolve(__dirname, "../..", "web", "whisplay-display");
  }

  private registerRoutes(staticRoot: string): void {
    registerDocumentRoutes(this.router);
    registerHandGamesRoutes(this.router);
    registerTravelRoutes(this.router);
    registerSimulationRoutes(this.router);
    registerGmailNotificationRoutes(this.router);
    registerMemoryRoutes(this.router);
    this.router.get("/api/features/:feature/files/:file", async ctx => {
      if (!webDisplayIsPrivate()) { ctx.status = 403; return; }
      try {
        const body = await featureStore.readArtifact(ctx.params.feature, ctx.params.file);
        ctx.set("Cache-Control", "no-store");
        ctx.set("Content-Security-Policy", "sandbox; default-src 'none'");
        ctx.set("X-Content-Type-Options", "nosniff");
        ctx.attachment(ctx.params.file); ctx.type = "application/octet-stream";
        ctx.body = Buffer.from(body, "utf8");
      } catch { ctx.status = 404; }
    });
    this.router.get("/", (ctx) => {
      ctx.set("Cache-Control", "no-store");
      ctx.type = "text/html";
      ctx.body = fs.createReadStream(path.join(staticRoot, "index.html"));
    });

    this.router.get("/api/environment", async (ctx) => {
      ctx.set("Cache-Control", "no-store");
      const state = await environmentWebReader.snapshot();
      if (!state.ok) { ctx.status = state.disabled ? 200 : 503; ctx.body = state; return; }
      ctx.body = { ok: true, ...state.reading, measuredAt: new Date(state.reading.at).toISOString(),
        age_ms: Math.max(0, Date.now() - state.reading.at), update_interval_ms: 5000 };
    });

    this.router.get("/image", (ctx) => {
      ctx.set("Cache-Control", "no-store");
      if (!this.currentStatus?.image) {
        ctx.status = 404;
        ctx.body = "No image";
        return;
      }

      const safePath = this.resolveSafeImagePath(this.currentStatus.image);
      if (!safePath || !fs.existsSync(safePath)) {
        ctx.status = 404;
        ctx.body = "Image not found";
        return;
      }

      ctx.type = getImageMimeType(safePath);
      ctx.body = fs.createReadStream(safePath);
    });

    let cameraStreams = 0;
    this.router.get("/camera-stream", ctx => {
      if (!this.currentStatus?.camera_mode || !this.cameraFramePath) { ctx.status = 404; return; }
      if (cameraStreams >= 8) { ctx.status = 503; return; }
      cameraStreams++;
      const body = cameraStream(() => this.cameraFramePath, () => !!this.currentStatus?.camera_mode);
      body.once("close", () => { cameraStreams--; });
      ctx.set("Content-Type", "multipart/x-mixed-replace; boundary=vira-frame");
      ctx.set("Cache-Control", "no-store");
      ctx.set("X-Accel-Buffering", "no");
      ctx.set("X-Content-Type-Options", "nosniff");
      setHttpStream(ctx, body);
    });

    this.router.get("/camera", (ctx) => {
      ctx.set("Cache-Control", "no-store");
      if (!this.cameraFramePath) {
        ctx.status = 404;
        ctx.body = "Camera frame not configured";
        return;
      }
      if (!fs.existsSync(this.cameraFramePath)) {
        ctx.status = 404;
        ctx.body = "Camera frame not found";
        return;
      }
      ctx.type = getImageMimeType(this.cameraFramePath);
      ctx.body = fs.createReadStream(this.cameraFramePath);
    });

    this.router.get("/api/robot/live-camera-stream", ctx => {
      if (cameraStreams >= 8) { ctx.status = 503; return; }
      cameraStreams++;
      const body = cameraStream(() => path.join(cameraFeedDir, "web_live.jpg"), () => true);
      body.once("close", () => { cameraStreams--; });
      ctx.set("Content-Type", "multipart/x-mixed-replace; boundary=vira-frame");
      ctx.set("Cache-Control", "no-store");
      ctx.set("X-Accel-Buffering", "no");
      ctx.set("X-Content-Type-Options", "nosniff");
      setHttpStream(ctx, body);
    });

    this.router.get("/api/robot/live-camera", async (ctx) => {
      ctx.set("Cache-Control", "no-store");
      const framePath = path.join(cameraFeedDir, "web_live.jpg");
      try {
        const frame = await fs.promises.stat(framePath);
        if (!frame.isFile() || frame.size === 0 || Date.now() - frame.mtimeMs > 2500) {
          ctx.status = 503;
          return;
        }
        ctx.type = "image/jpeg";
        ctx.body = await fs.promises.readFile(framePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        ctx.status = 503;
      }
    });

    this.router.get("/api/robot/state", async (ctx) => {
      ctx.set("Cache-Control", "no-store");
      try {
        const [status, map] = await Promise.all([
          robotNavigationService.getStatus(),
          robotNavigationService.getMap(),
        ]);
        ctx.body = { ok: true, status, map };
      } catch (error: any) {
        ctx.status = 503;
        ctx.body = { ok: false, error: error?.message || String(error) };
      }
    });

    this.router.post("/api/robot/command", async (ctx) => {
      ctx.set("Cache-Control", "no-store");
      const body = (ctx.request as any).body || {};
      const command = String(body.command || "");
      try {
        let result: any;
        switch (command) {
          case "start_mapping":
            result = await robotNavigationService.startMapping(
              body.reset === true,
              body.autonomous !== false,
            );
            break;
          case "stop":
            result = await robotNavigationService.stop();
            break;
          case "save_location":
            result = await robotNavigationService.saveLocation(
              String(body.name || ""),
            );
            break;
          case "go_to":
            result = await robotNavigationService.goTo(
              String(body.destination || ""),
            );
            break;
          case "clear_map":
            result = await robotNavigationService.clearMap();
            break;
          default:
            ctx.status = 400;
            ctx.body = { ok: false, error: "Unknown robot command" };
            return;
        }
        ctx.body = { ok: true, result };
      } catch (error: any) {
        ctx.status = 400;
        ctx.body = { ok: false, error: error?.message || String(error) };
      }
    });

    this.router.get("/api/robot/keyframes/:filename", (ctx) => {
      const filename = path.basename(String(ctx.params.filename || ""));
      if (!/^[A-Za-z0-9_-]+\.jpe?g$/i.test(filename)) {
        ctx.status = 400;
        ctx.body = "Invalid keyframe name";
        return;
      }
      const filePath = path.join(robotKeyframesDir, filename);
      if (!fs.existsSync(filePath)) {
        ctx.status = 404;
        ctx.body = "Keyframe not found";
        return;
      }
      ctx.set("Cache-Control", "no-store");
      ctx.type = "image/jpeg";
      ctx.body = fs.createReadStream(filePath);
    });

  }

  private buildStatePayload(): any {
    if (!this.currentStatus) {
      return { ready: false };
    }

    return {
      ready: true,
      document_artifact: this.currentStatus.document_artifact,
      status: this.currentStatus.status,
      emoji: this.currentStatus.emoji,
      text: this.currentStatus.text,
      terminal_text: this.currentStatus.terminal_text,
      tool_placeholders: this.currentStatus.tool_placeholders,
      text_input_enabled: this.currentStatus.text_input_enabled,
      scroll_speed: this.currentStatus.scroll_speed,
      scroll_sync: this.currentStatus.scroll_sync,
      brightness: this.currentStatus.brightness,
      RGB: this.currentStatus.RGB,
      battery_color: this.currentStatus.battery_color,
      battery_level: this.currentStatus.battery_level,
      image: this.currentStatus.image,
      camera_mode: this.currentStatus.camera_mode,
      capture_image_path: this.currentStatus.capture_image_path,
      wifi_signal_level: this.currentStatus.wifi_signal_level,
      vpn_connected: this.currentStatus.vpn_connected,
      rag_icon_visible: this.currentStatus.rag_icon_visible,
      image_icon_visible: this.currentStatus.image_icon_visible,
      image_revision: this.imageRevision,
      music_progress: this.currentStatus.music_progress,
      music_duration_ms: this.currentStatus.music_duration_ms,
      approval_mode: this.currentStatus.approval_mode,
    };
  }

  private broadcastState(): void {
    if (!this.currentStatus || this.wsClients.size === 0) {
      return;
    }
    const payload = JSON.stringify({ type: "state", payload: this.buildStatePayload() });
    for (const client of this.wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  private handleWsMessage(
    socket: WebSocket,
    message: RawData,
    isBinary: boolean,
  ): void {
    // ── Binary frames: audio / camera data from browser ─────────────────────
    if (isBinary) {
      const buf = Buffer.isBuffer(message)
        ? message
        : Buffer.from(message as ArrayBuffer);
      if (buf.length < 2) return;
      const frameType = buf[0];
      const payload = buf.slice(1);
      if (frameType === FRAME_AUDIO_CHUNK) {
        webAudioBridge.handleAudioChunk(payload);
      } else if (frameType === FRAME_LIVE_CAMERA) {
        webAudioBridge.handleLiveCameraFrame(payload);
      } else if (frameType === FRAME_CAMERA_CAPTURE) {
        webAudioBridge.handleCameraCaptureResult(payload);
      }
      return;
    }

    // ── Text / JSON frames ────────────────────────────────────────────────────
    let data: any;
    try {
      data = JSON.parse(message.toString());
    } catch {
      return;
    }

    if (data?.type === "button") {
      const action = String(data.action || "");
      if (action === "press") {
        this.onButtonPress();
      } else if (action === "release") {
        this.onButtonRelease();
      }
      return;
    }
    if (data?.type === "record_complete") {
      webAudioBridge.handleRecordComplete();
      return;
    }
    if (data?.type === "play_complete") {
      webAudioBridge.handlePlayComplete(data.playId);
      return;
    }
    if (data?.type === "text_input") {
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (text) {
        this.onTextInput(text);
      }
      return;
    }
    if (data?.type === "ping") {
      socket.send(JSON.stringify({ type: "pong" }));
    }
  }

  private resolveCameraFramePath(requestedPath?: string): string | null {
    const candidate = requestedPath
      ? path.resolve(requestedPath)
      : path.resolve(cameraFeedDir, "web_live.jpg");
    // Camera frames are produced by the Python camera module (camera.py/CameraThread)
    // and consumed here by web-display. This avoids direct camera device ownership in web-display.
    const safe = this.resolveSafeImagePath(candidate);
    return safe || null;
  }

  private sendCameraDaemonCommand(cmd: string): void {
    const port = parseInt(process.env.WHISPLAY_CAMERA_DAEMON_PORT || "18765", 10);
    const socket = new Socket();
    socket.setTimeout(600);
    socket.connect(port, "127.0.0.1", () => {
      socket.write(`${JSON.stringify({ cmd })}\n`);
      socket.end();
    });
    socket.on("error", () => {
      socket.destroy();
    });
    socket.on("timeout", () => {
      socket.destroy();
    });
  }

    private resolveSafeImagePath(imagePath: string): string | null {
    const resolved = path.resolve(imagePath);
    const base = path.resolve(dataDir);
    if (resolved.startsWith(base + path.sep) || resolved === base) {
      return resolved;
    }
    const tmpBase = path.resolve("/tmp");
    if (resolved.startsWith(tmpBase + path.sep) || resolved === tmpBase) {
      return resolved;
    }
    return null;
  }
}
