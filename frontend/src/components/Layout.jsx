import { Component, Suspense, useState } from "react";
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
  Zap, Wrench, FileText,
} from "lucide-react";
import PortalGuide from "./PortalGuide";
import WorkspaceBar from "./WorkspaceBar";
import { roleNames } from "../locale";
import { Brand, Modal, Button, Loader } from "./UI";
import { useApp } from "../context";
import { api, errorMessage } from "../api";
import toast from "react-hot-toast";
class PageBoundary extends Component {
  state = {failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(this.state.failed) return <div className="error-panel" role="alert"><p>{this.props.t("This page could not be loaded.")}</p><button className="button primary" onClick={()=>window.location.reload()}>{this.props.t("Retry")}</button></div>;
    return this.props.children;
  }
}
export default function Layout() {
  const { user, setUser, config, t, advanced } = useApp();
  const [mobile, setMobile] = useState(false),
    [profile, setProfile] = useState(false);
  const location = useLocation(),
    navigate = useNavigate();
  const admin = location.pathname.startsWith("/admin");
  const nav = [
    { path: "/", label: "Home", icon: LayoutDashboard, end: true },
    { path: "/manage-bulbs", label: "My Lights", icon: Lightbulb },
    { path: "/controllers", label: "Controllers", icon: Cpu },
    { path: "/calibration", label: "Calibration", icon: SlidersHorizontal },
    { path: "/automation", label: "Automation", icon: Clock3 },
    { path: "/analytics", label: "Electricity Usage", icon: ChartNoAxesCombined },
    { path: "/alerts", label: "Alerts", icon: Bell },
    { path: "/maintenance", label: "Maintenance", icon: Wrench },
    { path: "/reports", label: "Reports", icon: FileText },
    { path: "/settings", label: "Settings", icon: Settings },
    { path: "/help", label: "Help", icon: CircleHelp },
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
            <strong>{t("Lighting operations")}</strong>
            <small>
              {t(config?.stage2_local_review ? "Local simulation" : config?.demo ? "Demo workspace" : "Monitoring workspace")}
            </small>
          </div>
        </div>
        <div className="nav-label">{t("Workspace")}</div>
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
                  <small>{t(roleNames[user.access_role] || user.role)}</small>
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
          <PageBoundary key={location.pathname} t={t}><Suspense fallback={<Loader/>}><Outlet /></Suspense></PageBoundary>
          <PortalGuide />
        </main>
        <footer className="page-footer">
          <span>© {new Date().getFullYear()} Candela Technologies</span>
          <span>Smart infrastructure. Measurable impact.</span>
        </footer>
      </div>

    </div>
  );
}
