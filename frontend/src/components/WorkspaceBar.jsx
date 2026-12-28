import { useEffect, useRef, useState } from "react";
import { Bell, MapPin, Search } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useApp, useQuery } from "../context";
export default function WorkspaceBar() {
  const { user, t, selectedLocation, setSelectedLocation } = useApp();
  const sites = useQuery("/workspace/locations"),
    alerts = useQuery(
      "/alerts",
      {
        status: "active",
        limit: 1,
        location_id: selectedLocation || undefined,
      },
      { poll: true },
    );
  const [q, setQ] = useState(""),
    [term, setTerm] = useState(""),
    [open, setOpen] = useState(false);
  const field = useRef(null),
    location = useLocation(),
    navigate = useNavigate();
  useEffect(() => {
    const timer = setTimeout(() => setTerm(q.trim()), 200);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    setQ("");
    setTerm("");
    setOpen(false);
  }, [location.key]);
  const query = useQuery(term && open ? "/workspace/search" : null, {
    q: term,
    location: selectedLocation || undefined,
  });
  return (
    <div className="workspace-tools">
      <label className="global-location">
        <MapPin size={17} />
        <select
          aria-label={t("Location")}
          value={selectedLocation}
          onChange={(e) => {
            const id = e.target.value;
            setSelectedLocation(id);
            if (location.pathname === "/reports") {
              const current = new URLSearchParams(location.search);
              [
                "organization_id",
                "division_id",
                "device_id",
                "group_id",
                "location_id",
              ].forEach((k) => current.delete(k));
              if (id) current.set("location_id", id);
              navigate(
                { pathname: "/reports", search: current.toString() },
                { replace: true },
              );
              return;
            }
            if (
              ![
                "/",
                "/locations",
                "/equipment",
                "/controllers",
                "/manage-bulbs",
                "/calibration",
                "/automation",
                "/analytics",
                "/alerts",
                "/maintenance",
                "/reports",
                "/map",
              ].includes(location.pathname)
            )
              navigate(id ? "/locations/" + id : "/");
          }}
        >
          {!user.access_location_id && (
            <option value="">{t("All locations")}</option>
          )}
          {sites.data?.locations.map((l) => (
            <option value={l.id} key={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <div
        className="global-search"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        <Search size={16} />
        <input
          ref={field}
          value={q}
          aria-label={t("Search lights and places")}
          placeholder={t("Search lights and places")}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (
              e.key === "Enter" &&
              !query.loading &&
              query.data?.results.length
            )
              navigate(query.data.results[0].href);
          }}
        />
        {open && q.trim() && (
          <div className="search-results">
            {query.loading || term !== q.trim() ? (
              <p>Searching…</p>
            ) : query.error ? (
              <p role="alert">{query.error}</p>
            ) : query.data?.results.length ? (
              query.data.results.map((r, i) => (
                <Link key={i} to={r.href}>
                  {r.name}
                  <small>{r.kind}</small>
                </Link>
              ))
            ) : (
              <p>{t("No matches")}</p>
            )}
          </div>
        )}
      </div>
      <Link
        className="bell-link"
        to="/alerts"
        aria-label={
          t("Alerts") + " · " + (alerts.data?.unread ?? "—") + " unacknowledged"
        }
      >
        <Bell size={18} />
        {alerts.data?.unread > 0 && <b>{alerts.data.unread}</b>}
      </Link>
    </div>
  );
}
