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
  Clock3,
  Cpu,
  Lightbulb,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import WorkspaceBar from "./WorkspaceBar";
import { roleNames } from "../locale";
import { Brand, Modal, Button } from "./UI";
import { useApp } from "../context";
import { api, errorMessage } from "../api";
import toast from "react-hot-toast";
export default function Layout() {
  const { user, setUser, config, t } = useApp();
  const [mobile, setMobile] = useState(false),
    [help, setHelp] = useState(false),
    [profile, setProfile] = useState(false);
  const location = useLocation(),
    navigate = useNavigate();
  const admin = location.pathname.startsWith("/admin");
  const nav = [
    { path: "/", label: "Home", icon: LayoutDashboard, end: true },
    { path: "/equipment", label: "My Lights", icon: Lightbulb },
    { path: "/controllers", label: "Controllers", icon: Cpu },
    { path: "/automation", label: "Automation", icon: Clock3 },
    ...(config?.stage2_enabled
      ? [
          {
            path: "/gateways/LG001",
            label: "Calibration",
            icon: SlidersHorizontal,
          },
        ]
      : []),
    { path: "/analytics", label: "Reports", icon: ChartNoAxesCombined },
    { path: "/alerts", label: "Alerts", icon: Bell },
  ];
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
              {t(n.label)}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <NavLink
            to="/settings"
            className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
            onClick={() => setMobile(false)}
          >
            <Settings size={19} />
            {t("Settings")}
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
            <WorkspaceBar />
          </div>
          <div className="topbar-end">
            {config?.stage2_local_review ? (
              <span className="demo-tag">{t("Local simulation")}</span>
            ) : (
              config?.demo && <span className="demo-tag">Sample data</span>
            )}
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
                  <small>{roleNames[user.access_role] || user.role}</small>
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
                    {t("Sign out")}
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
            <h3>Find a light</h3>
            <p>
              Choose a location at the top, then type the light name or ID in
              Search. Open My Lights to browse a street or a high-mast group.
            </p>
            <h3>Check a circuit</h3>
            <p>
              Open Controllers and choose the group. Read the command,
              controller reply and current together. A shared sensor shows the
              whole group's load.
            </p>
            <h3>Check the sensor</h3>
            <p>
              Open Calibration. Follow three OFF and ON cycles. Enter the meter
              reading if you have one, then save the result. Advanced view in
              Settings shows the waveform.
            </p>
            <h3>Check costs or a fault</h3>
            <p>
              Open Reports to compare sites. Use Electrical history on the
              channel page to see current, covered time and estimated cost. Open
              the bell to review a fault and record a repair.
            </p>
            <h3>Plan a lighting time</h3>
            <p>
              Open Automation, choose a group and drag its ON and OFF times.
              Preview and sync the schedule, then check for a controller
              receipt.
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
