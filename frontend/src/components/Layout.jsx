import { useState } from "react";
import {
  NavLink,
  Outlet,
  useLocation,
  Link,
  useNavigate,
} from "react-router-dom";
import {
  LayoutDashboard,
  MapPin,
  ChartNoAxesCombined,
  ShieldCheck,
  Settings,
  CircleHelp,
  LogOut,
  Menu,
  X,
  ChevronDown,
  Activity,
  ExternalLink,
  Bell,
  Zap,
} from "lucide-react";
import { Brand, Modal, Button } from "./UI";
import { useApp } from "../context";
import { api, errorMessage } from "../api";
import toast from "react-hot-toast";
export default function Layout() {
  const { user, setUser, config } = useApp();
  const [mobile, setMobile] = useState(false),
    [help, setHelp] = useState(false),
    [profile, setProfile] = useState(false);
  const location = useLocation(),
    navigate = useNavigate();
  const admin = location.pathname.startsWith("/admin");
  const nav = [
    { path: "/", label: "Overview", icon: LayoutDashboard, end: true },
    { path: "/locations", label: "Locations", icon: MapPin },
    {
      path: "/analytics",
      label: "Energy analytics",
      icon: ChartNoAxesCombined,
    },
  ];
  if (config?.stage2_enabled) nav.push({ path: "/gateways/LG001", label: "Gateway & CT", icon: Activity });
  const logout = async () => {
    try {
      await api.post("/auth/logout");
      setUser(null);
      navigate("/login");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="app-shell">
      {mobile && (
        <div className="sidebar-scrim" onClick={() => setMobile(false)} />
      )}
      <aside className={`sidebar ${mobile ? "open" : ""}`}>
        <Link to="/" className="brand-link" onClick={() => setMobile(false)}>
          <Brand />
        </Link>
        <button
          className="mobile-close icon-button"
          onClick={() => setMobile(false)}
          aria-label="Close navigation"
        >
          <X />
        </button>
        <div className="workspace-pill">
          <span className="workspace-avatar">
            <Zap size={18} />
          </span>
          <div>
            <strong>Lighting operations</strong>
            <small>
              {config?.demo ? "Demo workspace" : "Monitoring workspace"}
            </small>
          </div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {nav.map((n) => (
            <NavLink
              key={n.path}
              to={n.path}
              end={n.end}
              onClick={() => setMobile(false)}
              className={({ isActive }) =>
                `nav-item ${isActive ? "active" : ""}`
              }
            >
              <n.icon size={19} />
              {n.label}
            </NavLink>
          ))}
          {user.role === "MODERATOR" && (
            <>
              <div className="nav-label administration-label">MANAGEMENT</div>
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `nav-item ${isActive ? "active" : ""}`
                }
                onClick={() => setMobile(false)}
              >
                <ShieldCheck size={19} />
                Admin requests
              </NavLink>
              <NavLink to="/inventory" className="nav-item" onClick={() => setMobile(false)}>
                <MapPin size={19} /> Manage inventory
              </NavLink>
            </>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <span className="tip-icon">
              <Activity size={20} />
            </span>
            <strong>Every light, in sight.</strong>
            <p>One workspace for a more efficient lighting network.</p>
            <span className="tip-line" />
          </div>
          <NavLink
            to="/settings"
            className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
            onClick={() => setMobile(false)}
          >
            <Settings size={19} />
            Settings
          </NavLink>
          <button className="nav-item" onClick={() => setHelp(true)}>
            <CircleHelp size={19} />
            Help & information
          </button>
          <div className="sidebar-footer">
            <span className="small-logo">C</span>
            <span>
              Candela Technologies <small>v1.0</small>
            </span>
          </div>
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <div className="topbar-start">
            <button
              className="mobile-menu icon-button"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={21} />
            </button>
            <span className="topbar-title">
              {admin ? "Administration" : "Workspace"}
            </span>
            <span className="topbar-slash">/</span>
            <span className="topbar-page">
              {admin
                ? "Admin requests"
                : location.pathname === "/inventory" ? "Manage inventory"
                : location.pathname.startsWith("/gateways/") ? "Gateway & CT"
                : location.pathname.includes("analytics")
                  ? "Energy analytics"
                  : location.pathname.includes("settings")
                    ? "Settings"
                    : location.pathname.includes("locations") ||
                        location.pathname.includes("divisions")
                      ? "Locations"
                      : "Overview"}
            </span>
          </div>
          <div className="topbar-end">
            {config?.stage2_local_review ? <span className="demo-tag">Local simulation</span> : config?.demo && <span className="demo-tag">Sample data</span>}
            <div className="profile-container">
              <button
                className="profile-button"
                aria-expanded={profile}
                onClick={() => setProfile(!profile)}
              >
                <span className="avatar">
                  {user.full_name
                    .split(" ")
                    .map((n) => n[0])
                    .slice(0, 2)
                    .join("")}
                </span>
                <span className="profile-text">
                  <strong>{user.full_name}</strong>
                  <small>
                    {user.role === "MODERATOR" ? "Moderator" : "Admin"}
                  </small>
                </span>
                <ChevronDown size={15} />
              </button>
              {profile && (
                <div className="profile-menu">
                  <p>{user.email}</p>
                  <Link to="/settings" onClick={() => setProfile(false)}>
                    <Settings size={16} />
                    Account settings
                  </Link>
                  <button onClick={logout}>
                    <LogOut size={16} />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
        <footer className="page-footer">
          <span>© {new Date().getFullYear()} Candela Technologies</span>
          <span>Smart infrastructure. Measurable impact.</span>
        </footer>
      </div>
      {help && (
        <Modal title="Your lighting workspace" onClose={() => setHelp(false)}>
          <div className="help-content">
            <p>
              Browse a location, choose a division, then select a wattage to
              inspect individual bulbs.
            </p>
            <h3>Consumption and cost</h3>
            <p>
              Device history shows meter readings when supplied. For bulbs that
              report ON/OFF periods, the workspace estimates kWh from rated
              watts and observed ON time. Overview and Energy analytics apply
              the current tariff to consumption within your selected dates.
            </p>
            {config?.stage2_enabled && <p>For LG001, calibrated CT captures supply the estimate from the first classified, timestamped capture onward. Earlier device history remains available in the bulb details.</p>}
            <h3>Controller updates</h3>
            <p>
              Overview, Energy analytics and the location pages refresh every
              30 seconds while visible. Check the reported time beside a bulb
              to see the age of its last reading.
            </p>
            {config?.stage2_enabled && <p>Open Gateway &amp; CT for LG001 connectivity, waveforms and calibration. Gateway status refreshes every three seconds while visible. Assigned moderators can run TEST relay commands and collect calibration waveforms. Admins have read-only access.</p>}
            <h3>Account access</h3>
            <p>
              New registrations require moderator approval. Only
              moderators can review requests and change the tariff.
            </p>
            {config?.demo && (
              <div className="notice">
                This workspace currently contains seeded sample readings.
                Hardware is not connected.
              </div>
            )}
          </div>
          <div className="modal-actions">
            <Button onClick={() => setHelp(false)}>Got it</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
