import { ChildProcess, spawn } from "child_process";
import path from "path";

export const handGames = [
  { id: "catch", name: "Hứng sao", control: "Rê ngón trỏ trái phải để hứng sao" },
  { id: "bricks", name: "Phá gạch", control: "Rê ngón trỏ để đỡ bóng" },
  { id: "dodge", name: "Né thiên thạch", control: "Rê ngón trỏ để lái phi thuyền" },
  { id: "bubbles", name: "Chạm bong bóng", control: "Trỏ vào bóng rồi chụm ngón cái và trỏ" },
  { id: "paint", name: "Vẽ trên không", control: "Chụm ngón để vẽ, thả để nhấc bút" },
  { id: "rps", name: "Oẳn tù tì", control: "Giữ búa, kéo hoặc bao trước camera" },
] as const;

const origin = "http://127.0.0.1:17890";
export class HandGamesService {
  private child: ChildProcess | null = null;
  private starting: Promise<unknown> | null = null;
  private selected = "";
  private generation = 0;

  isRunning(): boolean { return !!this.child && this.child.exitCode === null && this.child.signalCode === null; }

  async request(route: string, body?: unknown): Promise<any> {
    const response = await fetch(origin + route, {
      signal: AbortSignal.timeout(1500),
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`Game HTTP ${response.status}`);
    return response.json();
  }

  async status(): Promise<any> {
    if (!this.child || this.child.exitCode !== null || this.child.signalCode !== null) return { running: false };
    try { return { running: true, selected: this.selected, url: "/hand-games/", ...await this.request("/status") }; }
    catch { return { running: false }; }
  }

  private async launch(): Promise<void> {
    if (this.child) return;
    // Never commandeer a manually launched arcade at the same port.
    try { await this.request("/status"); throw new Error("Cổng game đang được phiên khác sử dụng; hãy thoát phiên game chạy tay trước."); }
    catch (error) { if (error instanceof Error && error.message.includes("phiên khác")) throw error; }
    const child = spawn(process.env.HAND_GAMES_PYTHON || "python3", [
      path.resolve(__dirname, "../../hand-games/app.py"), "--web-only", "--host", "127.0.0.1",
    ], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    this.child = child;
    let failure = "";
    child.stderr?.on("data", chunk => { failure = (failure + chunk.toString()).slice(-1500); });
    child.on("error", error => { failure = error.message; });
    child.once("exit", () => { if (this.child === child) this.child = null; });
    try {
      for (let i = 0; i < 60; i++) {
        if (child.exitCode !== null || child.signalCode !== null || !child.pid) throw new Error(failure || "Không khởi động được game");
        try { await this.request("/status"); return; } catch { /* Wait for our server. */ }
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      throw new Error(failure || "Game khởi động quá lâu");
    } catch (error) { await this.stop(); throw error; }
  }

  async start(game: string): Promise<unknown> {
    if (!handGames.some(item => item.id === game)) throw new Error("Trò chơi không hợp lệ");
    const generation = ++this.generation;
    if (!this.starting) this.starting = this.launch().finally(() => { this.starting = null; });
    await this.starting;
    if (generation !== this.generation) throw new Error("Yêu cầu game đã bị thay thế hoặc đóng.");
    await this.request("/action", { action: "home" });
    if (generation !== this.generation) throw new Error("Yêu cầu game đã bị thay thế hoặc đóng.");
    await this.request("/action", { action: "start", value: handGames.findIndex(item => item.id === game) });
    this.selected = game;
    return { running: true, game, url: "/hand-games/", control: handGames.find(item => item.id === game)!.control,
      message: "Game đã mở trên web chatbot. Dùng tay trước camera Pi để chơi; chatbot vẫn nhận tin nhắn." };
  }

  async stop(): Promise<void> {
    this.generation++;
    const child = this.child;
    if (!child) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      child.kill("SIGTERM");
    });
    if (this.child === child) this.child = null;
    this.selected = "";
  }
}
export const handGamesService = new HandGamesService();
process.once("exit", () => { void handGamesService.stop(); });
