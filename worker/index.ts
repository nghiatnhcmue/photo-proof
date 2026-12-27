import { Hono } from "hono";
import { adminRoutes } from "./routes/admin";
import { galleryRoutes } from "./routes/gallery";

export { AlbumStateDO } from "./durable/AlbumStateDO";

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  console.error(
    JSON.stringify({
      message: "unhandled worker error",
      path: new URL(c.req.url).pathname,
      error: err instanceof Error ? err.message : String(err),
    })
  );
  return c.json({ error: "Đã xảy ra lỗi hệ thống. Vui lòng thử lại." }, 500);
});

app.get("/api/health", (c) => {
  return c.json({ ok: true, service: "photo-proof", timestamp: new Date().toISOString() });
});

app.route("/api/admin", adminRoutes);
app.route("/api/gallery", galleryRoutes);

app.notFound((c) => {
  return c.json({ error: "Không tìm thấy đường dẫn API." }, 404);
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
