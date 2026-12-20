import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import { Dashboard, App, SystemPrompts, ViewChat, Settings, Chats } from "@/pages";
import { DashboardLayout } from "@/layouts";

export default function AppRoutes() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<App />} />
        <Route element={<DashboardLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/chats" element={<Chats />} />
          <Route path="/system-prompts" element={<SystemPrompts />} />
          <Route path="/chats/view/:conversationId" element={<ViewChat />} />
          <Route path="/settings" element={<Settings />} />
          {/* old routes kept as redirects */}
          <Route path="/responses" element={<Navigate to="/settings?tab=responses" replace />} />
          <Route path="/screenshot" element={<Navigate to="/settings?tab=capture" replace />} />
          <Route path="/audio" element={<Navigate to="/settings?tab=capture" replace />} />
          <Route path="/shortcuts" element={<Navigate to="/settings?tab=shortcuts" replace />} />
          <Route path="/dev-space" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    </Router>
  );
}
