import { Link } from "react-router-dom";
import { useApp } from "../context";
function entries(userId) {
  try {
    return JSON.parse(localStorage.getItem("candela-recent-" + userId) || "[]");
  } catch {
    return [];
  }
}
export function remember(userId, kind, label, href) {
  if (!userId || !label) return;
  const items = entries(userId);
  try {
    localStorage.setItem(
      "candela-recent-" + userId,
      JSON.stringify(
        [{ kind, label, href }, ...items.filter((i) => i.href !== href)].slice(
          0,
          12,
        ),
      ),
    );
  } catch {}
}
export default function RecentEquipment() {
  const { user, t } = useApp();
  const items = entries(user.id);
  if (!Array.isArray(items) || !items.length) return null;
  return (
    <section className="panel fleet-pick">
      <h2>{t("Recently opened")}</h2>
      <div className="eq-actions">
        {items.map((i) => (
          <Link key={i.href} className="button secondary" to={i.href}>
            {i.label}
          </Link>
        ))}
      </div>
    </section>
  );
}
