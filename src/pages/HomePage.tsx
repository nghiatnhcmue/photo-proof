import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Camera, Heart, Sparkles, Lock, Download } from "lucide-react";

export function HomePage() {
  const navigate = useNavigate();
  const [albumInput, setAlbumInput] = useState("");

  function handleOpenAlbum(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = albumInput.trim();
    if (!trimmed) return;
    // Allow pasting full URL like https://.../g/abc-123 or just slug abc-123
    const match = trimmed.match(/\/g\/([^/?#]+)/);
    const slug = match ? match[1] : trimmed.replace(/^\/+|\/+$/g, "");
    if (slug) {
      navigate(`/g/${encodeURIComponent(slug)}`);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF9F7] text-[#18181B] flex flex-col">
      <header className="px-6 py-5 flex items-center justify-between max-w-6xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-zinc-900 text-white flex items-center justify-center">
            <Camera className="w-4 h-4" />
          </div>
          <span className="font-display text-2xl font-semibold tracking-tight">LumiProof</span>
        </div>
        <Link
          to="/admin"
          className="text-sm font-medium px-4 py-2 rounded-full border border-zinc-300 hover:border-zinc-900 hover:bg-zinc-900 hover:text-white transition"
        >
          Trang Nhiếp Ảnh Gia
        </Link>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-12 text-center max-w-4xl mx-auto">
        <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-stone-200/70 text-stone-700 text-xs font-medium tracking-wide mb-6">
          <Sparkles className="w-3.5 h-3.5 text-amber-700" />
          Kết nối trực tiếp từ Google Drive
        </span>

        <h1 className="font-display text-5xl sm:text-6xl md:text-7xl font-semibold leading-[1.06] tracking-tight text-zinc-900">
          Không gian xem &amp; chọn ảnh{" "}
          <span className="italic font-normal text-stone-600">riêng tư</span> cho khách hàng
        </h1>

        <p className="mt-6 text-base sm:text-lg text-stone-600 max-w-2xl leading-relaxed">
          Nhiếp ảnh gia chỉ cần dán link thư mục Google Drive — khách hàng mở link đẹp như tạp chí,
          thả tim ảnh muốn chỉnh sửa, ghi chú yêu cầu từng tấm và tải ảnh gốc tiện lợi.
        </p>

        <form
          onSubmit={handleOpenAlbum}
          className="mt-10 w-full max-w-lg flex flex-col sm:flex-row gap-2.5 bg-white p-2 rounded-2xl border border-stone-200 shadow-sm"
        >
          <input
            type="text"
            value={albumInput}
            onChange={(e) => setAlbumInput(e.target.value)}
            placeholder="Dán link hoặc mã album khách hàng..."
            className="flex-1 px-4 py-3 text-sm bg-transparent focus:outline-none placeholder:text-stone-400"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition shrink-0"
          >
            Mở album <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-16 grid grid-cols-1 sm:grid-cols-3 gap-5 w-full text-left">
          <div className="p-5 rounded-2xl bg-white border border-stone-200/80">
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
              <Heart className="w-4 h-4" />
            </div>
            <h3 className="font-semibold text-sm text-zinc-900">Thả tim &amp; ghi chú sửa</h3>
            <p className="text-xs text-stone-500 mt-1.5 leading-relaxed">
              Khách đánh dấu ảnh ưng ý, viết ghi chú retouch từng tấm và gửi danh sách 1 chạm cho Photo.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-white border border-stone-200/80">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mb-3">
              <Lock className="w-4 h-4" />
            </div>
            <h3 className="font-semibold text-sm text-zinc-900">Mã PIN &amp; giới hạn chọn</h3>
            <p className="text-xs text-stone-500 mt-1.5 leading-relaxed">
              Bảo vệ album riêng tư bằng PIN, giới hạn số ảnh tim theo gói chụp và khóa chọn sau khi chốt.
            </p>
          </div>
          <div className="p-5 rounded-2xl bg-white border border-stone-200/80">
            <div className="w-9 h-9 rounded-xl bg-stone-100 text-zinc-800 flex items-center justify-center mb-3">
              <Download className="w-4 h-4" />
            </div>
            <h3 className="font-semibold text-sm text-zinc-900">Tải ZIP &amp; lọc Lightroom</h3>
            <p className="text-xs text-stone-500 mt-1.5 leading-relaxed">
              Khách tải ảnh lẻ hoặc cả gói ZIP. Photo copy tên file chuẩn lọc Lightroom/RAW hoặc xuất CSV.
            </p>
          </div>
        </div>
      </main>

      <footer className="py-6 text-center text-xs text-stone-400">
        LumiProof • Nền tảng duyệt ảnh trên Cloudflare Workers &amp; D1
      </footer>
    </div>
  );
}
