import React from "react";
import ReactDOM from "react-dom/client";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Outlet,
  Link,
} from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { AppProvider, useApp } from "./context";
import { Loader } from "./components/UI";
import Layout from "./components/Layout";
import Equipment from "./pages/Equipment";
import BulbOverview from "./pages/BulbOverview";
import Automation from "./pages/Automation";
import Alerts from "./pages/Alerts";
import SiteMap from "./pages/SiteMap";
import Auth from "./pages/Auth";
import Gateway from "./pages/Gateway";
import Dashboard from "./pages/Dashboard";
import { LocationPage, DivisionPage, BulbsPage } from "./pages/Explore";
import Analytics from "./pages/Analytics";
import Admin from "./pages/Admin";
import Inventory from "./pages/Inventory";
import Settings from "./pages/Settings";
import "./styles.css";
import "./platform.css";
function Protected({ admin = false, permission = "users.manage" }) {
  const { user, booting } = useApp();
  if (booting) return <Loader />;
  if (!user)
    return <Navigate to={admin ? "/moderator/login" : "/login"} replace />;
  if (admin && !user.permissions?.includes(permission))
    return (
      <div className="error-panel">
        <h1>Moderator access required</h1>
        <p>Your account can access the monitoring workspace.</p>
        <Link className="button primary" to="/">
          Return to overview
        </Link>
      </div>
    );
  return <Outlet />;
}
function App() {
  const { booting } = useApp();
  if (booting) return <Loader />;
  return (
    <>
      <Routes>
        <Route path="/login" element={<Auth />} />
        <Route path="/register" element={<Auth register />} />
        <Route path="/pending" element={<Auth pending />} />
        <Route path="/moderator/login" element={<Auth admin />} />
        <Route
          path="/admin/login"
          element={<Navigate to="/moderator/login" replace />}
        />
        <Route element={<Protected />}>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="locations" element={<Dashboard locationsOnly />} />
            <Route path="locations/:id" element={<LocationPage />} />
            <Route path="divisions/:id" element={<DivisionPage />} />
            <Route
              path="divisions/:id/bulbs/:wattage"
              element={<BulbsPage />}
            />
            <Route path="bulbs/:id/overview" element={<BulbOverview />} />
            <Route path="equipment" element={<Equipment />} />
            <Route path="controllers" element={<Equipment controllersOnly />} />
            <Route path="automation" element={<Automation />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="map" element={<SiteMap />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="gateways/LG001" element={<Gateway />} />
            <Route path="gateways/:device/:relay/:ct" element={<Gateway />} />
            <Route path="settings" element={<Settings />} />
            <Route element={<Protected admin />}>
              <Route path="admin" element={<Admin />} />
            </Route>
            <Route element={<Protected admin permission="inventory.add" />}>
              <Route path="inventory" element={<Inventory />} />
            </Route>
            <Route
              path="*"
              element={
                <div className="error-panel">
                  <h1>Page not found</h1>
                  <p>This view is not part of your workspace.</p>
                  <Link className="button primary" to="/">
                    Go to overview
                  </Link>
                </div>
              }
            />
          </Route>
        </Route>
      </Routes>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            fontSize: "14px",
            border: "1px solid #e5e9ef",
            boxShadow: "0 8px 28px #10244812",
          },
        }}
      />
    </>
  );
}
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
