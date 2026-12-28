import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  ShieldCheck,
  Check,
  Lightbulb,
  Activity,
  Zap,
  Clock3,
} from "lucide-react";
import { Brand, Button } from "../components/UI";
import { useApp } from "../context";
import { api, errorMessage } from "../api";
import toast from "react-hot-toast";
function NetworkArt() {
  return (
    <div className="network-art" aria-hidden="true">
      <div className="orbit orbit-one" />
      <div className="orbit orbit-two" />
      <div className="orbit orbit-three" />
      <svg viewBox="0 0 500 300" className="network-lines">
        <path d="M90 80H180V145H255M410 90H345V145H255M140 250V205H255V145M385 245V205H255" />
        <path d="M90 80H180V145H255M410 90H345V145H255" className="lit-line" />
      </svg>
      <div className="network-center">
        <Zap size={42} fill="currentColor" />
      </div>
      <div className="network-node node-a">
        <Lightbulb size={24} />
        <i />
      </div>
      <div className="network-node node-b">
        <Lightbulb size={24} />
        <i />
      </div>
      <div className="network-node node-c">
        <Activity size={24} />
      </div>
      <div className="network-node node-d">
        <Lightbulb size={24} />
        <i />
      </div>
      <div className="network-caption">
        <span />
        Connected intelligence
      </div>
    </div>
  );
}
export default function Auth({
  register = false,
  admin = false,
  pending = false,
}) {
  const { user, setUser, config } = useApp();
  const localReview =
    config?.stage2_local_review === true &&
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from;
  const landing = typeof from === "string" && /^\/(?![\/\\])/.test(from) ? from : "/";
  const [showPassword, setShowPassword] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    password: "",
    confirm_password: "",
    designation: "",
    contact_number: "",
  });
  if (user) return <Navigate to={landing} replace />;
  const update = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (register) {
        await api.post("/auth/register", form);
        navigate("/pending");
      } else {
        const r = await api.post(
          admin ? "/auth/moderator-login" : "/auth/login",
          {
            email: form.email,
            password: form.password,
          },
        );
        setUser(r.data.user);
        navigate(landing, {replace: true});
        toast.success(`Welcome, ${r.data.user.full_name.split(" ")[0]}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth-page">
      <section className="auth-story">
        <Link to="/login">
          <Brand light />
        </Link>
        <div className="auth-story-content">
          <div className="auth-eyebrow">
            <span /> SMART INFRASTRUCTURE, SIMPLIFIED
          </div>
          <h1>
            A brighter view.
            <br />A smarter grid.
          </h1>
          <p>
            See every light. Understand every unit.
            <br />
            Bring your entire lighting network into focus.
          </p>
          <NetworkArt />
          <div className="auth-features">
            <span>
              <Check size={16} />
              Location-level insights
            </span>
            <span>
              <Check size={16} />
              Energy and cost analytics
            </span>
          </div>
        </div>
        <div className="auth-story-footer">
          <span>Built for connected campuses and cities.</span>
          <ShieldCheck size={18} />
        </div>
      </section>
      <section className="auth-form-side">
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <div className={`auth-form-box ${register ? "register-form" : ""}`}>
          {pending ? (
            <>
              <div className="auth-emblem">
                <Clock3 size={26} />
              </div>
              <h2>Request received.</h2>
              <p className="auth-subtitle">
                Your registration has been submitted successfully. A moderator
                will review your request before you can access the monitoring
                dashboard.
              </p>
              <div className="pending-note">
                <span className="status pending">
                  <i />
                  Pending approval
                </span>
                <p>
                  Once approved, sign in with the email and password you
                  registered with.
                </p>
              </div>
              <Link className="button primary full" to="/login">
                Back to sign in
              </Link>
            </>
          ) : (
            <>
              <div className="auth-emblem">
                {admin ? (
                  <ShieldCheck size={25} />
                ) : register ? (
                  <Lightbulb size={25} />
                ) : (
                  <Zap size={25} />
                )}
              </div>
              <div className="auth-form-heading">
                <span className="auth-kicker">
                  {admin
                    ? "MODERATOR PORTAL"
                    : register
                      ? "JOIN YOUR WORKSPACE"
                      : "WELCOME TO CANDELA TECHNOLOGIES"}
                </span>
                <h2>
                  {register
                    ? "Request admin access"
                    : admin
                      ? "Moderator sign in"
                      : "Admin sign in"}
                </h2>
                <p>
                  {register
                    ? "Request access to your lighting network."
                    : admin
                      ? "Manage access to your lighting workspace."
                      : "Sign in to your lighting monitoring workspace."}
                </p>
              </div>
              <form onSubmit={submit} className="auth-form">
                {register && (
                  <label>
                    Full name
                    <input
                      name="full_name"
                      autoComplete="name"
                      required
                      minLength={2}
                      maxLength={100}
                      value={form.full_name}
                      onChange={update}
                      placeholder="Your full name"
                    />
                  </label>
                )}
                <label>
                  Email address
                  <div className="input-icon">
                    <Mail size={17} />
                    <input
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      value={form.email}
                      onChange={update}
                      placeholder="you@organization.com"
                    />
                  </div>
                </label>
                <label>
                  Password
                  <div className="input-icon">
                    <LockKeyhole size={17} />
                    <input
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete={
                        register ? "new-password" : "current-password"
                      }
                      required
                      minLength={register ? 10 : 1}
                      maxLength={72}
                      value={form.password}
                      onChange={update}
                      placeholder={
                        register
                          ? "At least 10 characters"
                          : "Enter your password"
                      }
                    />
                    <button
                      type="button"
                      className="password-toggle"
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </label>
                {register && (
                  <>
                    <label>
                      Confirm password
                      <input
                        name="confirm_password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        value={form.confirm_password}
                        onChange={update}
                        placeholder="Re-enter your password"
                      />
                    </label>
                    <div className="field-grid">
                      <label>
                        Designation
                        <input
                          name="designation"
                          required
                          minLength={2}
                          maxLength={100}
                          value={form.designation}
                          onChange={update}
                          placeholder="e.g. Facilities Manager"
                        />
                      </label>
                      <label>
                        Contact number
                        <input
                          name="contact_number"
                          type="tel"
                          autoComplete="tel"
                          required
                          value={form.contact_number}
                          onChange={update}
                          placeholder="+91 98765 43210"
                        />
                      </label>
                    </div>
                  </>
                )}
                {error && (
                  <div className="form-error" role="alert">
                    {error}
                  </div>
                )}
                <Button className="full auth-submit" disabled={busy}>
                  {busy
                    ? "Please wait…"
                    : register
                      ? "Request access"
                      : "Sign in"}
                </Button>
              </form>
              <p className="auth-switch">
                {register
                  ? "Already have an account?"
                  : admin
                    ? "Looking for the monitoring workspace?"
                    : "New to Candela Technologies?"}{" "}
                <Link to={register || admin ? "/login" : "/register"}>
                  {register || admin ? "Sign in" : "Request access"}
                </Link>
              </p>
              {!register && (config?.demo || localReview) && (
                <div className="demo-login">
                  <span>
                    {localReview
                      ? "LOCAL GATEWAY SIMULATION"
                      : "EXPLORE THE DEMO"}
                  </span>
                  <p>
                    Try the {admin ? "moderator" : "monitoring"} experience with{" "}
                    {localReview
                      ? "simulated lighting controllers."
                      : "sample data."}
                  </p>
                  <Button
                    variant="secondary"
                    className="full"
                    type="button"
                    onClick={() => {
                      setForm({
                        ...form,
                        email: admin
                          ? "moderator@candela.example"
                          : "admin@candela.example",
                        password: localReview
                          ? "CandelaReview!2026"
                          : admin
                            ? "DemoAdmin!2026"
                            : "DemoUser!2026",
                      });
                      setError("");
                    }}
                  >
                    Use demo {admin ? "moderator" : "account"}
                  </Button>
                </div>
              )}
              <div className="auth-security">
                <ShieldCheck size={15} />
                {register
                  ? "Access is granted after moderator approval."
                  : "Secure access. Authorized personnel only."}
              </div>
            </>
          )}
        </div>
        <div className="auth-form-footer">
          <span>© {new Date().getFullYear()} Candela Technologies</span>
          <Link to={admin ? "/login" : "/moderator/login"} state={location.state}>
            {admin ? "Admin sign in" : "Moderator portal"}
          </Link>
        </div>
      </section>
    </div>
  );
}
