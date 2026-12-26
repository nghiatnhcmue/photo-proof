import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { ToastProvider } from "./components/Toast";
import { HomePage } from "./pages/HomePage";
import { GalleryPage } from "./pages/GalleryPage";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminAlbumDetailPage } from "./pages/AdminAlbumDetailPage";
import { AdminSettingsPage } from "./pages/AdminSettingsPage";

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/g/:slug" element={<GalleryPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="/admin/albums/:id" element={<AdminAlbumDetailPage />} />
          <Route path="/admin/settings" element={<AdminSettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;
